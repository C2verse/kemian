import { describe, expect, it } from '@effect/vitest';

import type { MediaStore } from '../src/core/index.ts';
import { publicImageBytes, publicImageHash, privateImageHash, streamOf } from './media.ts';

/**
 * Runs the tests every {@link MediaStore} must pass.
 */
export const describeMediaStoreContract = (name: string, makeStore: () => MediaStore): void => {
  describe(`${name} (MediaStore contract)`, () => {
    it('reports what it is missing, and stores bytes under their hash', async () => {
      const store = makeStore();
      expect(await store.missing([publicImageHash, privateImageHash])).toEqual([
        publicImageHash,
        privateImageHash,
      ]);
      await store.put(publicImageHash, streamOf(publicImageBytes), {
        size: publicImageBytes.byteLength,
      });
      expect(await store.missing([publicImageHash, privateImageHash])).toEqual([privateImageHash]);
      const object = await store.get(publicImageHash);
      expect(object?.size).toBe(publicImageBytes.byteLength);
      expect(new Uint8Array(await new Response(object?.body).arrayBuffer())).toEqual(
        publicImageBytes,
      );
    });

    it('serves a range of a file', async () => {
      const store = makeStore();
      await store.put(publicImageHash, streamOf(publicImageBytes), {
        size: publicImageBytes.byteLength,
      });
      const object = await store.get(publicImageHash, { range: { offset: 2, length: 3 } });
      expect(object?.size).toBe(publicImageBytes.byteLength);
      expect(new Uint8Array(await new Response(object?.body).arrayBuffer())).toEqual(
        publicImageBytes.slice(2, 5),
      );
    });

    it('returns undefined for a file it does not have', async () => {
      expect(await makeStore().get(privateImageHash)).toBeUndefined();
    });

    it('refuses bytes that do not hash to the hash', async () => {
      const store = makeStore();
      await expect(
        store.put(privateImageHash, streamOf(publicImageBytes), {
          size: publicImageBytes.byteLength,
        }),
      ).rejects.toBeInstanceOf(Error);
      expect(await store.missing([privateImageHash])).toEqual([privateImageHash]);
    });
  });
};
