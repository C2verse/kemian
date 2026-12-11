import { Effect, Schema } from 'effect';

/**
 * Path prefix of the media a level may see, served by hash, as in `/media/<sha256>`.
 */
export const MEDIA_PATH_PREFIX = '/media/';

/**
 * Path prefix of the endpoints `kemian media push` and `pull` use, as in `/media-store/missing`.
 */
export const MEDIA_STORE_PATH_PREFIX = '/media-store/';

/**
 * Byte range of a stored media file, `length` bytes from `offset`.
 */
export interface MediaRange {
  readonly offset: number;
  readonly length: number;
}

/**
 * Bytes of a stored media file, or of a range of it.
 */
export interface MediaObject {
  readonly body: ReadableStream<Uint8Array>;
  /** Size of the whole file, not only of the range. */
  readonly size: number;
}

/**
 * Storage of media files by the SHA-256 of their bytes, shared by every level and build.
 *
 * Bytes stored under a hash never change, so a file is uploaded once and kept for any build that lists it.
 */
export interface MediaStore {
  /** Returns the hashes among the given ones that aren't stored. */
  readonly missing: (hashes: readonly string[]) => Promise<readonly string[]>;
  /** Returns a stored file's bytes, or only the range asked for, or `undefined` when it isn't stored. */
  readonly get: (
    sha256: string,
    options?: { readonly range?: MediaRange },
  ) => Promise<MediaObject | undefined>;
  /** Stores bytes under their hash, rejecting bytes that don't hash to it. */
  readonly put: (
    sha256: string,
    body: ReadableStream<Uint8Array>,
    options: { readonly size: number },
  ) => Promise<void>;
}

/**
 * Options that let a server serve media files, and let `kemian media push` and `pull` transfer them.
 */
export interface MediaOptions {
  /** Where media bytes are kept, e.g. `r2MediaStore(env.BUNDLES)`. */
  readonly store: MediaStore;
  /** Bearer token `kemian media push` and `pull` must send; transferring is disabled without one. */
  readonly token?: string;
}

/**
 * Error for a media store that failed to read or write.
 */
export class MediaStoreError extends Schema.TaggedError<
  MediaStoreError,
  { readonly brand: unique symbol }
>()('MediaStoreError', { reason: Schema.String }) {
  override get message(): string {
    return `media store failed: ${this.reason}`;
  }
}

/**
 * Runs a media store operation, turning its rejection into a {@link MediaStoreError}.
 */
export const fromMediaStore = <A>(operation: () => Promise<A>): Effect.Effect<A, MediaStoreError> =>
  Effect.tryPromise({
    try: operation,
    catch: (error) => new MediaStoreError({ reason: String(error) }),
  });
