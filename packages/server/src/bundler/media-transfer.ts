import { createHash } from 'node:crypto';

import { Effect, FileSystem, Path, Schema } from 'effect';
import type { PlatformError } from 'effect/PlatformError';

import { loadConfig, type ConfigLoadError } from './bundler.ts';
import type { InvalidConfigError } from './config.ts';
import { setFrontmatterKeys, splitFrontmatter } from './frontmatter.ts';
import { describedMediaPathOf } from './media-type.ts';
import { makeSourcePathMatcher } from './path-match.ts';
import { readSourceTree, type SourceTree } from './source-tree.ts';

/**
 * Error for a media transfer the server refused, or a server that couldn't be reached.
 */
export class MediaTransferError extends Schema.TaggedError<
  MediaTransferError,
  { readonly brand: unique symbol }
>()('MediaTransferError', { reason: Schema.String }) {
  override get message(): string {
    return `media transfer failed: ${this.reason}`;
  }
}

/**
 * What happened to one media file in a push or a pull.
 */
export interface MediaTransferEntry {
  readonly path: string;
  readonly outcome: 'uploaded' | 'stored' | 'downloaded' | 'present' | 'skipped';
  /** Whether the push wrote the file's `sha256` and `size` into its description. */
  readonly isDescriptionUpdated?: boolean;
  readonly reason?: string;
}

/**
 * Server a push or pull talks to, and the media token it sends.
 */
export interface MediaServer {
  readonly url: string;
  readonly token: string;
  readonly fetch?: typeof fetch;
}

const SHA256 = /^[0-9a-f]{64}$/u;
const UPLOAD_CONCURRENCY = 4;
const MISSING_QUERY_SIZE = 1000;

interface DescribedMedia {
  readonly mediaPath: string;
  readonly descriptionPath: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly frontmatterProblem: string | undefined;
}

/**
 * Uploads the media files the server doesn't have yet, then records each file's `sha256` and `size` in its
 * description.
 *
 * Descriptions change only after their bytes are stored, so a description never names bytes the server lacks.
 */
export const pushMedia = (options: {
  readonly configPath: string;
  readonly server: MediaServer;
}): Effect.Effect<
  readonly MediaTransferEntry[],
  ConfigLoadError | InvalidConfigError | PlatformError | MediaTransferError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { root, tree, described } = yield* readDescribedMedia(options.configPath);
    const pushable = described.flatMap((media) => {
      const local = tree.media.get(media.mediaPath);
      if (local === undefined || media.frontmatterProblem !== undefined) return [];
      return [{ ...media, ...local }];
    });
    const skipped = described
      .filter((media) => !tree.media.has(media.mediaPath) || media.frontmatterProblem !== undefined)
      .map((media): MediaTransferEntry => ({
        path: media.mediaPath,
        outcome: 'skipped',
        reason:
          media.frontmatterProblem === undefined
            ? 'not present locally'
            : `${media.descriptionPath}: ${media.frontmatterProblem}`,
      }));
    const missing = new Set(
      yield* findMissing([...new Set(pushable.map((media) => media.sha256))], options.server),
    );
    const uploads = pushable.filter(
      (media, index) =>
        missing.has(media.sha256) &&
        pushable.findIndex((other) => other.sha256 === media.sha256) === index,
    );
    yield* Effect.forEach(
      uploads,
      (media) =>
        Effect.gen(function* () {
          const bytes = yield* fileSystem.readFile(path.join(root, media.mediaPath));
          if (sha256Of(bytes) !== media.sha256) {
            return yield* new MediaTransferError({
              reason: `${media.mediaPath} changed while pushing`,
            });
          }
          return yield* upload(media.sha256, bytes, options.server);
        }),
      { concurrency: UPLOAD_CONCURRENCY, discard: true },
    );
    const entries = yield* Effect.forEach(pushable, (media) =>
      Effect.gen(function* () {
        const isDescriptionUpdated =
          media.frontmatter['sha256'] !== media.sha256 || media.frontmatter['size'] !== media.size;
        if (isDescriptionUpdated) {
          const text = tree.markdown.get(media.descriptionPath) ?? '';
          yield* fileSystem.writeFileString(
            path.join(root, media.descriptionPath),
            setFrontmatterKeys(text, { sha256: media.sha256, size: media.size }),
          );
        }
        return {
          path: media.mediaPath,
          outcome: missing.has(media.sha256) ? 'uploaded' : 'stored',
          isDescriptionUpdated,
        } satisfies MediaTransferEntry;
      }),
    );
    return [...entries, ...skipped];
  });

/**
 * Downloads the media files missing locally whose descriptions record a `sha256`, checking each against it.
 *
 * A file present locally is left as is, even when it differs from its recorded hash.
 */
export const pullMedia = (options: {
  readonly configPath: string;
  readonly server: MediaServer;
}): Effect.Effect<
  readonly MediaTransferEntry[],
  ConfigLoadError | InvalidConfigError | PlatformError | MediaTransferError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { root, tree, described } = yield* readDescribedMedia(options.configPath);
    return yield* Effect.forEach(
      described,
      (media) =>
        Effect.gen(function* () {
          if (tree.files.has(media.mediaPath)) {
            return { path: media.mediaPath, outcome: 'present' } satisfies MediaTransferEntry;
          }
          const sha256 = media.frontmatter['sha256'];
          if (typeof sha256 !== 'string' || !SHA256.test(sha256)) {
            return {
              path: media.mediaPath,
              outcome: 'skipped',
              reason: `${media.descriptionPath} records no sha256`,
            } satisfies MediaTransferEntry;
          }
          const bytes = yield* download(sha256, options.server);
          if (sha256Of(bytes) !== sha256) {
            return yield* new MediaTransferError({
              reason: `the server sent bytes for ${media.mediaPath} that don't match its sha256`,
            });
          }
          const target = path.join(root, media.mediaPath);
          const partial = `${target}.kemian-partial`;
          yield* fileSystem.makeDirectory(path.dirname(target), { recursive: true });
          yield* fileSystem.writeFile(partial, bytes);
          yield* fileSystem.rename(partial, target);
          return { path: media.mediaPath, outcome: 'downloaded' } satisfies MediaTransferEntry;
        }),
      { concurrency: UPLOAD_CONCURRENCY },
    );
  });

/**
 * Formats a push's or pull's entries for a terminal.
 */
export const formatMediaTransferReport = (entries: readonly MediaTransferEntry[]): string => {
  if (entries.length === 0) return 'No media files.';
  const lines = entries
    .toSorted((a, b) => a.path.localeCompare(b.path))
    .map((entry) => {
      const updated = entry.isDescriptionUpdated === true ? ', description updated' : '';
      const reason = entry.reason === undefined ? '' : `: ${entry.reason}`;
      return `  ${entry.outcome.padEnd(10)}  ${entry.path}${updated}${reason}`;
    });
  return lines.join('\n');
};

/**
 * Returns the base URL of a server's media store endpoints, given the server's URL.
 */
export const mediaStoreEndpointOf = (url: string): string =>
  `${url.replace(/\/+$/u, '')}/media-store/`;

const readDescribedMedia = (configPath: string) =>
  Effect.gen(function* () {
    const { config, root } = yield* loadConfig(configPath);
    const tree: SourceTree = yield* readSourceTree(root);
    const matcher = makeSourcePathMatcher(config);
    const described = [...tree.markdown.keys()]
      .filter((path) => matcher.isIncluded(path))
      .toSorted()
      .flatMap((descriptionPath): DescribedMedia[] => {
        const mediaPath = describedMediaPathOf(descriptionPath, config.media.types);
        if (mediaPath === undefined) return [];
        const split = splitFrontmatter(tree.markdown.get(descriptionPath) ?? '');
        return [
          {
            mediaPath,
            descriptionPath,
            frontmatter: split.frontmatter,
            frontmatterProblem: split.problem,
          },
        ];
      });
    return { root, tree, described };
  });

const findMissing = (hashes: readonly string[], server: MediaServer) =>
  Effect.gen(function* () {
    const missing: string[] = [];
    for (let start = 0; start < hashes.length; start += MISSING_QUERY_SIZE) {
      const response = yield* send(server, 'missing', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sha256: hashes.slice(start, start + MISSING_QUERY_SIZE) }),
      });
      const body: unknown = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: () =>
          new MediaTransferError({ reason: 'the server answered with something other than JSON' }),
      });
      const list: unknown =
        typeof body === 'object' && body !== null ? Reflect.get(body, 'missing') : undefined;
      if (!Array.isArray(list) || !list.every((hash) => typeof hash === 'string')) {
        return yield* new MediaTransferError({
          reason: "the server's list of missing media is malformed",
        });
      }
      missing.push(...list);
    }
    return missing;
  });

const upload = (sha256: string, bytes: Uint8Array, server: MediaServer) =>
  send(server, sha256, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(bytes.byteLength),
    },
    body: bytes,
  });

const download = (sha256: string, server: MediaServer) =>
  Effect.gen(function* () {
    const response = yield* send(server, sha256, { method: 'GET' });
    return new Uint8Array(
      yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (error) =>
          new MediaTransferError({ reason: `downloading ${sha256} failed: ${String(error)}` }),
      }),
    );
  });

const send = (server: MediaServer, path: string, init: RequestInit) =>
  Effect.gen(function* () {
    const endpoint = `${mediaStoreEndpointOf(server.url)}${path}`;
    const fetchEndpoint = server.fetch ?? fetch;
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${server.token}`);
    const response = yield* Effect.tryPromise({
      try: () => fetchEndpoint(endpoint, { ...init, headers }),
      catch: (error) =>
        new MediaTransferError({ reason: `can't reach ${endpoint}: ${String(error)}` }),
    });
    if (response.ok) return response;
    const message = yield* Effect.tryPromise(() => response.json()).pipe(
      Effect.map((body: unknown) =>
        typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : undefined,
      ),
      Effect.orElseSucceed(() => undefined),
    );
    return yield* new MediaTransferError({
      reason: `${endpoint} answered ${response.status}: ${typeof message === 'string' ? message : response.statusText}`,
    });
  });

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
