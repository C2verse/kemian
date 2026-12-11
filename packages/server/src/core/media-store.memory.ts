import type { MediaStore } from './media-store.ts';

/**
 * Creates a {@link MediaStore} that keeps files in memory, for tests and local development.
 */
export const memoryMediaStore = (): MediaStore => {
  const files = new Map<string, Uint8Array>();
  return {
    missing: async (hashes) => hashes.filter((hash) => !files.has(hash)),
    get: async (sha256, options = {}) => {
      const bytes = files.get(sha256);
      if (bytes === undefined) return undefined;
      const range = options.range;
      const slice =
        range === undefined ? bytes : bytes.slice(range.offset, range.offset + range.length);
      return { body: new Response(slice).body ?? new ReadableStream(), size: bytes.byteLength };
    },
    put: async (sha256, body, options) => {
      const bytes = new Uint8Array(await new Response(body).arrayBuffer());
      if (bytes.byteLength !== options.size) {
        throw new Error(`expected ${options.size} bytes, got ${bytes.byteLength}`);
      }
      if ((await sha256Of(bytes)) !== sha256) throw new Error(`bytes don't hash to ${sha256}`);
      files.set(sha256, bytes);
    },
  };
};

const sha256Of = async (bytes: Uint8Array): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
