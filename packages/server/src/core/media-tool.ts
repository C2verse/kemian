import type { McpServer } from '@modelcontextprotocol/server';
import { Schema } from 'effect';

import type { BundleMedia } from '../protocol/index.ts';
import { type BundleReader, normalizePath } from './bundle-reader.ts';
import type { LevelMedia } from './level-media.ts';
import { errorResult, textResult, toToolSchema } from './mcp-tool.ts';
import { rewriteMediaLinks } from './media-links.ts';

const VIEWABLE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);
// Clients such as Claude refuse images over 5 MB once base64-encoded, which is 3.75 MB of bytes.
const MAX_VIEW_BYTES = (5 * 1024 * 1024 * 3) / 4;
const BASE64_CHUNK = 0x8000;

const ViewMediaInput = Schema.Struct({
  path: Schema.NonEmptyString.annotate({
    description:
      'Path of the media file, e.g. `projects/media/checkout.png`, or of its description.',
  }),
});

/**
 * Registers `view_media`, which shows an image the caller's level may see, or describes any other media.
 */
export const registerMediaTool = (
  server: McpServer,
  options: {
    readonly reader: BundleReader;
    readonly media: LevelMedia;
    readonly urlOfMediaPath: (path: string) => string | undefined;
  },
): void => {
  const { reader, media, urlOfMediaPath } = options;
  server.registerTool(
    'view_media',
    {
      title: 'View media',
      description:
        'Shows an image from the knowledge base, with its description and metadata. For video, audio, and other files, returns the description and metadata only.',
      inputSchema: toToolSchema(ViewMediaInput),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ path }) => {
      const entry = reader.media(path);
      if (entry === undefined) return textResult(`# ${normalizePath(path)}\n\nNot found.`);
      const description = reader.read(entry.path);
      const text = [
        `# ${entry.path}`,
        formatMediaMetadata(entry, urlOfMediaPath(entry.path)),
        description === undefined
          ? ''
          : rewriteMediaLinks(description.content, {
              path: description.path,
              urlOf: urlOfMediaPath,
            }),
      ]
        .filter((part) => part !== '')
        .join('\n\n');
      if (!VIEWABLE_IMAGE_TYPES.has(entry.type)) {
        return textResult(
          `${text}\n\n(${entry.type} can't be shown here; this is its description.)`,
        );
      }
      if (entry.size > MAX_VIEW_BYTES) {
        return textResult(
          `${text}\n\n(The image is ${formatSize(entry.size)}, over the ${formatSize(MAX_VIEW_BYTES)} that can be shown here.)`,
        );
      }
      const object = await media.open(entry);
      if (object === undefined) return errorResult(`${entry.path} isn't available right now.`);
      const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
      return {
        content: [
          { type: 'text', text },
          { type: 'image', data: base64Of(bytes), mimeType: entry.type },
        ],
      };
    },
  );
};

/**
 * Formats a media file's metadata as `Key: value` lines.
 */
export const formatMediaMetadata = (media: BundleMedia, url: string | undefined): string =>
  [
    ['Media', media.path],
    ['Type', media.type],
    ['Size', formatSize(media.size)],
    ['Alt text', media.alt === '' ? undefined : media.alt],
    ['Created', media.created],
    ['Credit', media.credit],
    ['License', media.license],
    ['Media URL', url],
  ]
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([key, value]) => `${key}: ${value.replaceAll(/[\n\r]+/gu, ' ')}`)
    .join('\n');

/**
 * Formats a byte count for people, e.g. `1.5 MB`.
 */
export const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const base64Of = (bytes: Uint8Array): string => {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + BASE64_CHUNK));
  }
  return btoa(binary);
};
