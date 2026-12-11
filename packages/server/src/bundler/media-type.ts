import { posix } from 'node:path';

/**
 * MIME types of the media extensions Kemian knows without configuration, keyed by lowercase extension.
 */
export const BUILT_IN_MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  ['avif', 'image/avif'],
  ['gif', 'image/gif'],
  ['jpeg', 'image/jpeg'],
  ['jpg', 'image/jpeg'],
  ['png', 'image/png'],
  ['svg', 'image/svg+xml'],
  ['webp', 'image/webp'],
  ['m4a', 'audio/mp4'],
  ['mp3', 'audio/mpeg'],
  ['ogg', 'audio/ogg'],
  ['wav', 'audio/wav'],
  ['mov', 'video/quicktime'],
  ['mp4', 'video/mp4'],
  ['webm', 'video/webm'],
  ['pdf', 'application/pdf'],
]);

/**
 * Returns the MIME type of a media file by its extension, or `undefined` when the extension isn't a media type.
 */
export const mediaTypeOf = (
  path: string,
  types: ReadonlyMap<string, string>,
): string | undefined => {
  const extension = posix.extname(path).slice(1).toLowerCase();
  return extension === '' ? undefined : types.get(extension);
};

/**
 * Returns the media path a description file describes, e.g. `a.png` for `a.png.md`, or `undefined` for any other
 * Markdown file.
 */
export const describedMediaPathOf = (
  path: string,
  types: ReadonlyMap<string, string>,
): string | undefined => {
  if (!path.endsWith('.md')) return undefined;
  const mediaPath = path.slice(0, -'.md'.length);
  return mediaTypeOf(mediaPath, types) === undefined ? undefined : mediaPath;
};
