import type { BundleMedia } from '../protocol/index.ts';
import type { BundleReader } from './bundle-reader.ts';
import type { MediaObject, MediaRange, MediaStore } from './media-store.ts';

/**
 * Media one level may see: the files its bundle lists, read from the shared store by hash.
 *
 * A hash the bundle doesn't list reads exactly like one the store doesn't have.
 */
export class LevelMedia {
  readonly #reader: BundleReader;
  readonly #store: MediaStore;

  constructor(reader: BundleReader, store: MediaStore) {
    this.#reader = reader;
    this.#store = store;
  }

  /**
   * Returns the bundle's entry for a hash, or `undefined` when the bundle doesn't list it.
   */
  entryOf(sha256: string): BundleMedia | undefined {
    return this.#reader.mediaByHash(sha256);
  }

  /**
   * Returns the bytes of a listed file, or of a range of it, or `undefined` when the bundle doesn't list it or the
   * store doesn't have it.
   */
  async open(
    entry: BundleMedia,
    options: { readonly range?: MediaRange } = {},
  ): Promise<MediaObject | undefined> {
    if (this.#reader.mediaByHash(entry.sha256) === undefined) return undefined;
    return this.#store.get(entry.sha256, options);
  }
}
