import type { MediaStore } from '../core/index.ts';

/**
 * Subset of a Cloudflare R2 bucket binding that the media store uses.
 */
export interface R2MediaBucketLike {
  head(key: string): Promise<unknown>;
  get(
    key: string,
    options?: { readonly range?: { readonly offset: number; readonly length: number } },
  ): Promise<{ readonly body: ReadableStream<Uint8Array>; readonly size: number } | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array>,
    options: { readonly sha256: string },
  ): Promise<unknown>;
}

const HEAD_CONCURRENCY = 16;

/**
 * Creates a {@link MediaStore} on an R2 bucket, keeping each file at `media/sha256/<hash>` by default.
 *
 * R2 checks each upload against its hash and refuses bytes that don't match. Files are never deleted, since any
 * build, current or not, may list them.
 */
export const r2MediaStore = (
  bucket: R2MediaBucketLike,
  options: { readonly prefix?: string } = {},
): MediaStore => {
  const prefix = options.prefix ?? 'media/';
  const keyOf = (sha256: string) => `${prefix}sha256/${sha256}`;
  return {
    missing: async (hashes) => {
      const missing: string[] = [];
      for (let start = 0; start < hashes.length; start += HEAD_CONCURRENCY) {
        const batch = hashes.slice(start, start + HEAD_CONCURRENCY);
        const heads = await Promise.all(batch.map((hash) => bucket.head(keyOf(hash))));
        missing.push(...batch.filter((_hash, index) => heads[index] === null));
      }
      return missing;
    },
    get: async (sha256, getOptions = {}) => {
      const object = await bucket.get(
        keyOf(sha256),
        getOptions.range === undefined ? {} : { range: getOptions.range },
      );
      return object === null ? undefined : { body: object.body, size: object.size };
    },
    put: async (sha256, body) => {
      await bucket.put(keyOf(sha256), body, { sha256 });
    },
  };
};
