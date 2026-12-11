import { createHash } from 'node:crypto';

import { describe, expect, it } from '@effect/vitest';

import { describeMediaStoreContract } from '../../test/media-store-contract.ts';
import { publicImageBytes, publicImageHash, streamOf } from '../../test/media.ts';
import { type R2MediaBucketLike, r2MediaStore } from './media-store.r2.ts';

const makeMediaBucket = () => {
  const objects = new Map<string, Uint8Array>();
  const bucket: R2MediaBucketLike = {
    head: async (key) => (objects.has(key) ? { key } : null),
    get: async (key, options = {}) => {
      const bytes = objects.get(key);
      if (bytes === undefined) return null;
      const range = options.range;
      const slice =
        range === undefined ? bytes : bytes.slice(range.offset, range.offset + range.length);
      return { body: streamOf(slice), size: bytes.byteLength };
    },
    put: async (key, value, { sha256 }) => {
      const bytes = new Uint8Array(await new Response(value).arrayBuffer());
      if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
        throw new Error('put: The SHA-256 checksum you specified did not match what we received.');
      }
      objects.set(key, bytes);
    },
  };
  return { bucket, objects };
};

describeMediaStoreContract('r2MediaStore', () => r2MediaStore(makeMediaBucket().bucket));

describe('r2MediaStore', () => {
  it('keeps files under their hash, below the prefix', async () => {
    const { bucket, objects } = makeMediaBucket();
    await r2MediaStore(bucket, { prefix: 'kb/media/' }).put(
      publicImageHash,
      streamOf(publicImageBytes),
      {
        size: publicImageBytes.byteLength,
      },
    );
    expect([...objects.keys()]).toEqual([`kb/media/sha256/${publicImageHash}`]);
  });
});
