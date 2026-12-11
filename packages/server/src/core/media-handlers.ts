import { Effect, Option, Schema } from 'effect';

import { Sha256 } from '../protocol/index.ts';
import type { LevelMedia } from './level-media.ts';
import {
  fromMediaStore,
  MEDIA_STORE_PATH_PREFIX,
  type MediaOptions,
  type MediaRange,
  type MediaStoreError,
} from './media-store.ts';

const MEDIA_HASH_IN_PATH = /^\/(?:media|media-store)\/([0-9a-f]{64})$/u;
const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/u;
const MAX_HASHES_PER_QUERY = 10_000;
const CACHE_PUBLIC = 'public, max-age=31536000, immutable';
const CACHE_PRIVATE = 'private, max-age=31536000, immutable';
// Media can be SVG or HTML-like; a sandbox keeps any script in it from running on the server's origin.
const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
  'x-content-type-options': 'nosniff',
};

const MissingQuery = Schema.Struct({
  sha256: Schema.Array(Sha256).check(Schema.isMaxLength(MAX_HASHES_PER_QUERY)),
});

/**
 * Returns the hash a media request's path names, or `undefined` for any other path.
 */
export const mediaHashOfPath = (pathname: string): string | undefined =>
  MEDIA_HASH_IN_PATH.exec(pathname)?.[1];

/**
 * Answers a request for a media file the caller's level may see, with ranges, revalidation, and caching.
 *
 * A hash the level's bundle doesn't list answers 404, exactly like one nobody stored.
 */
export const respondWithMedia = (
  request: Request,
  options: { readonly media: LevelMedia; readonly sha256: string; readonly isAnonymous: boolean },
): Effect.Effect<Response, MediaStoreError> =>
  Effect.gen(function* () {
    const entry = options.media.entryOf(options.sha256);
    if (entry === undefined) return notFound();
    const etag = `"${entry.sha256}"`;
    const headers: Record<string, string> = {
      ...SECURITY_HEADERS,
      'accept-ranges': 'bytes',
      'cache-control': options.isAnonymous ? CACHE_PUBLIC : CACHE_PRIVATE,
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(baseNameOf(entry.path))}`,
      'content-type': entry.type,
      'etag': etag,
    };
    if (isMatchingEtag(request.headers.get('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers });
    }
    const range = parseRange(request.headers.get('range'), entry.size);
    if (range === 'unsatisfiable') {
      return new Response(null, {
        status: 416,
        headers: { ...headers, 'content-range': `bytes */${entry.size}` },
      });
    }
    const rangeHeaders =
      range === undefined
        ? { 'content-length': String(entry.size) }
        : {
            'content-length': String(range.length),
            'content-range': `bytes ${range.offset}-${range.offset + range.length - 1}/${entry.size}`,
          };
    const status = range === undefined ? 200 : 206;
    if (request.method === 'HEAD') {
      return new Response(null, { status, headers: { ...headers, ...rangeHeaders } });
    }
    const object = yield* fromMediaStore(() =>
      options.media.open(entry, range === undefined ? {} : { range }),
    );
    if (object === undefined) return notFound();
    return new Response(object.body, { status, headers: { ...headers, ...rangeHeaders } });
  });

/**
 * Serves the endpoints `kemian media push` and `pull` use: listing missing hashes, uploading, and downloading.
 *
 * Every request needs the media token. Uploads are stored only if their bytes hash to the path's hash.
 */
export const respondToMediaStore = (
  request: Request,
  options: {
    readonly media: MediaOptions | undefined;
    readonly isBearer: (request: Request, expected: string) => Promise<boolean>;
  },
): Effect.Effect<Response, MediaStoreError> =>
  Effect.gen(function* () {
    const media = options.media;
    const token = media?.token ?? '';
    if (media === undefined || token === '') {
      return jsonError(403, 'Transferring media is disabled: no media token is configured.');
    }
    if (!(yield* Effect.promise(() => options.isBearer(request, token)))) {
      return jsonError(401, 'Invalid media token.');
    }
    const { pathname } = new URL(request.url);
    if (pathname === `${MEDIA_STORE_PATH_PREFIX}missing`) {
      if (request.method !== 'POST') return jsonError(405, 'Use POST to find missing media.');
      const body = yield* Effect.tryPromise(() => request.json()).pipe(Effect.option);
      const query = Option.getOrUndefined(
        Option.flatMap(body, Schema.decodeUnknownOption(MissingQuery)),
      );
      if (query === undefined) {
        return jsonError(
          400,
          `The body must be { "sha256": [...] } with up to ${MAX_HASHES_PER_QUERY} hashes.`,
        );
      }
      const missing = yield* fromMediaStore(() => media.store.missing(query.sha256));
      return Response.json({ missing });
    }
    const sha256 = mediaHashOfPath(pathname);
    if (sha256 === undefined) return notFound();
    if (request.method === 'PUT') return yield* storeUpload(request, { sha256, media });
    if (request.method !== 'GET') return jsonError(405, 'Use GET to download or PUT to upload.');
    const object = yield* fromMediaStore(() => media.store.get(sha256));
    if (object === undefined) return notFound();
    return new Response(object.body, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(object.size),
      },
    });
  });

const storeUpload = (
  request: Request,
  options: { readonly sha256: string; readonly media: MediaOptions },
): Effect.Effect<Response, MediaStoreError> =>
  Effect.gen(function* () {
    const size = Number(request.headers.get('content-length') ?? Number.NaN);
    if (!Number.isSafeInteger(size) || size < 0) {
      return jsonError(411, 'Uploads need a Content-Length.');
    }
    const body = request.body ?? new Response(new Uint8Array()).body;
    if (body === null) return jsonError(400, 'The upload has no body.');
    yield* fromMediaStore(() => options.media.store.put(options.sha256, body, { size }));
    return Response.json({ stored: options.sha256, size });
  });

const parseRange = (
  header: string | null,
  size: number,
): MediaRange | 'unsatisfiable' | undefined => {
  if (header === null) return undefined;
  const match = SINGLE_RANGE.exec(header.trim());
  if (match === null) return undefined;
  const [, first = '', last = ''] = match;
  if (first === '' && last === '') return undefined;
  if (first === '') {
    const suffix = Math.min(Number(last), size);
    return suffix === 0 ? 'unsatisfiable' : { offset: size - suffix, length: suffix };
  }
  const offset = Number(first);
  if (offset >= size) return 'unsatisfiable';
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  if (end < offset) return undefined;
  return { offset, length: end - offset + 1 };
};

const isMatchingEtag = (header: string | null, etag: string): boolean =>
  header !== null &&
  header.split(',').some((candidate) => {
    const trimmed = candidate.trim();
    return trimmed === '*' || trimmed === etag || trimmed === `W/${etag}`;
  });

const baseNameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

const notFound = (): Response => jsonError(404, 'Not found.');

const jsonError = (status: number, message: string): Response =>
  Response.json({ error: message }, { status });
