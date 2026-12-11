import {
  type Bundle,
  type BundleFile,
  type BundleMedia,
  mediaDescriptionPathOf,
} from '../protocol/index.ts';
import { loadSearchIndex, type SearchIndex } from '../search/index.ts';

/**
 * Entry of a folder listing.
 */
export type FolderEntry =
  | { readonly kind: 'folder'; readonly path: string; readonly summary?: string }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly title?: string;
      readonly summary?: string;
    }
  | { readonly kind: 'media'; readonly path: string; readonly media: BundleMedia };

/**
 * Search result with a snippet of the matching content.
 */
export interface SearchHit {
  readonly file: BundleFile;
  readonly score: number;
  readonly snippet: string;
}

const SNIPPET_RADIUS = 100;

/**
 * Read-only view of one bundle: listing folders, reading files, and searching.
 */
export class BundleReader {
  readonly #filesByPath: ReadonlyMap<string, BundleFile>;
  readonly #folderSummaries: ReadonlyMap<string, string | undefined>;
  readonly #mediaByPath: ReadonlyMap<string, BundleMedia>;
  readonly #mediaByDescriptionPath: ReadonlyMap<string, BundleMedia>;
  readonly #mediaByHash: ReadonlyMap<string, BundleMedia>;
  #index: SearchIndex | undefined;

  readonly bundle: Bundle;

  constructor(bundle: Bundle) {
    this.bundle = bundle;
    this.#filesByPath = new Map(bundle.files.map((file) => [file.path, file]));
    const folders = new Map<string, string | undefined>([['', undefined]]);
    for (const file of bundle.files) {
      for (const folder of ancestorsOf(file.path)) folders.set(folder, undefined);
    }
    for (const folder of bundle.folders) folders.set(folder.path, folder.summary);
    this.#folderSummaries = folders;
    const media = bundle.media ?? [];
    this.#mediaByPath = new Map(media.map((entry) => [entry.path, entry]));
    this.#mediaByDescriptionPath = new Map(
      media.map((entry) => [mediaDescriptionPathOf(entry.path), entry]),
    );
    this.#mediaByHash = new Map(media.toReversed().map((entry) => [entry.sha256, entry]));
  }

  /**
   * Returns the entries directly inside a folder, folders first, then files, then media, or `undefined` when the
   * folder doesn't exist.
   *
   * Media is listed by its own path; the files describing it aren't listed as files.
   */
  list(folderPath: string): FolderEntry[] | undefined {
    const folder = normalizePath(folderPath);
    if (!this.#folderSummaries.has(folder)) return undefined;
    const folders = [...this.#folderSummaries]
      .filter(([path]) => path !== '' && parentOf(path) === folder)
      .map(([path, summary]): FolderEntry => ({
        kind: 'folder',
        path,
        ...(summary === undefined ? {} : { summary }),
      }));
    const files = this.bundle.files
      .filter(
        (file) => parentOf(file.path) === folder && !this.#mediaByDescriptionPath.has(file.path),
      )
      .map((file): FolderEntry => ({
        kind: 'file',
        path: file.path,
        ...(file.title === undefined ? {} : { title: file.title }),
        ...(file.summary === undefined ? {} : { summary: file.summary }),
      }));
    const media = (this.bundle.media ?? [])
      .filter((entry) => parentOf(entry.path) === folder)
      .map((entry): FolderEntry => ({ kind: 'media', path: entry.path, media: entry }));
    return [...folders.toSorted(byPath), ...files.toSorted(byPath), ...media.toSorted(byPath)];
  }

  /**
   * Returns the summary of a folder, if it has one.
   */
  folderSummary(folderPath: string): string | undefined {
    return this.#folderSummaries.get(normalizePath(folderPath));
  }

  /**
   * Returns whether a path names a file in the bundle.
   */
  isFile(path: string): boolean {
    const normalized = normalizePath(path);
    return this.#filesByPath.has(normalized) || this.#mediaByPath.has(normalized);
  }

  /**
   * Returns a file by path, or `undefined` when the bundle doesn't contain it.
   *
   * A media file's path reads as the file describing it.
   */
  read(path: string): BundleFile | undefined {
    const normalized = normalizePath(path);
    const media = this.#mediaByPath.get(normalized);
    return this.#filesByPath.get(
      media === undefined ? normalized : mediaDescriptionPathOf(media.path),
    );
  }

  /**
   * Returns a media file by its path or its description's path, or `undefined` when the bundle doesn't list it.
   */
  media(path: string): BundleMedia | undefined {
    const normalized = normalizePath(path);
    return this.#mediaByPath.get(normalized) ?? this.#mediaByDescriptionPath.get(normalized);
  }

  /**
   * Returns a media file by its hash, or `undefined` when the bundle doesn't list it.
   */
  mediaByHash(sha256: string): BundleMedia | undefined {
    return this.#mediaByHash.get(sha256);
  }

  /**
   * Searches titles, summaries, paths, and content by keyword, best matches first.
   *
   * The first search loads the bundle's prebuilt index, or builds one when the bundle has none.
   */
  search(query: string, options: { readonly limit: number }): SearchHit[] {
    this.#index ??= loadSearchIndex(this.bundle);
    return this.#index
      .search(query)
      .slice(0, options.limit)
      .flatMap((match) => {
        const file = this.#filesByPath.get(match.path);
        return file === undefined
          ? []
          : [{ file, score: match.score, snippet: snippetOf(file.content, match.terms) }];
      });
  }
}

/**
 * Returns a path without leading or trailing slashes, where `''`, `.`, and `/` name the root.
 */
export const normalizePath = (path: string): string => {
  const trimmed = path
    .trim()
    .replace(/^\.?\/+/u, '')
    .replace(/\/+$/u, '');
  return trimmed === '.' ? '' : trimmed;
};

const parentOf = (path: string): string => {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
};

const ancestorsOf = (path: string): string[] => {
  const ancestors: string[] = [];
  for (let folder = parentOf(path); folder !== ''; folder = parentOf(folder))
    ancestors.push(folder);
  return ancestors;
};

const byPath = (a: FolderEntry, b: FolderEntry): number => a.path.localeCompare(b.path);

const snippetOf = (content: string, terms: readonly string[]): string => {
  const lowered = content.toLowerCase();
  const positions = terms
    .map((term) => lowered.indexOf(term.toLowerCase()))
    .filter((index) => index >= 0);
  const position = positions.length === 0 ? 0 : Math.min(...positions);
  const start = Math.max(0, position - SNIPPET_RADIUS);
  const end = Math.min(content.length, position + SNIPPET_RADIUS);
  const text = content.slice(start, end).replace(/\s+/gu, ' ').trim();
  return `${start > 0 ? '…' : ''}${text}${end < content.length ? '…' : ''}`;
};
