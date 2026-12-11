import type { Level } from '../protocol/index.ts';
import type { FrontmatterSplit } from './frontmatter.ts';
import type { ProblemCollector } from './problem.ts';
import type { MediaFileInfo } from './source-tree.ts';
import { parentFolderOf } from './visibility.ts';

/**
 * Frontmatter key of a folder `README.md` that holds defaults for the description files in the folder.
 */
export const MEDIA_DEFAULTS_KEY = 'media';

const KEYS_NOT_SHARED = ['summary', 'title', 'sha256', 'size'];
const SHA256 = /^[0-9a-f]{64}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

interface FolderMediaDefaults {
  readonly values: Readonly<Record<string, unknown>>;
  readonly isInDoubt: boolean;
}

/**
 * Resolver of the defaults that folder `README.md` files set for the description files below them.
 *
 * Each key comes from the nearest folder that sets it. Defaults under an unreadable `README.md` are in doubt, which
 * makes the default visibility the highest level.
 */
export class MediaDefaultsResolver {
  readonly #folders = new Map<string, FolderMediaDefaults>();
  readonly #levels: readonly Level[];
  readonly #visibilityKey: string;
  readonly #hasMarkdown: (path: string) => boolean;
  readonly #frontmatterOf: (path: string) => FrontmatterSplit;
  readonly #problems: ProblemCollector;

  constructor(options: {
    readonly levels: readonly Level[];
    readonly visibilityKey: string;
    readonly hasMarkdown: (path: string) => boolean;
    readonly frontmatterOf: (path: string) => FrontmatterSplit;
    readonly problems: ProblemCollector;
  }) {
    this.#levels = options.levels;
    this.#visibilityKey = options.visibilityKey;
    this.#hasMarkdown = options.hasMarkdown;
    this.#frontmatterOf = options.frontmatterOf;
    this.#problems = options.problems;
  }

  /**
   * Returns a description file's frontmatter with its folders' defaults filled in.
   */
  frontmatterOf(path: string): Readonly<Record<string, unknown>> {
    return {
      ...this.#defaultsOf(parentFolderOf(path)).values,
      ...this.#frontmatterOf(path).frontmatter,
    };
  }

  /**
   * Returns the level a description file's folders give it by default, if any.
   */
  visibilityOf(path: string): Level | undefined {
    const defaults = this.#defaultsOf(parentFolderOf(path));
    if (defaults.isInDoubt) return this.#levels.at(-1);
    const value = defaults.values[this.#visibilityKey];
    return this.#levels.find(
      (level) => typeof value === 'string' && level === value.trim().toLowerCase(),
    );
  }

  #defaultsOf(folder: string): FolderMediaDefaults {
    const cached = this.#folders.get(folder);
    if (cached !== undefined) return cached;
    const inherited =
      folder === '' ? { values: {}, isInDoubt: false } : this.#defaultsOf(parentFolderOf(folder));
    const own = this.#ownDefaultsOf(folder === '' ? 'README.md' : `${folder}/README.md`);
    const defaults = {
      values: { ...inherited.values, ...own.values },
      isInDoubt: inherited.isInDoubt || own.isInDoubt,
    };
    this.#folders.set(folder, defaults);
    return defaults;
  }

  #ownDefaultsOf(readme: string): FolderMediaDefaults {
    if (!this.#hasMarkdown(readme)) return { values: {}, isInDoubt: false };
    const split = this.#frontmatterOf(readme);
    if (split.problem !== undefined) return { values: {}, isInDoubt: true };
    const value = split.frontmatter[MEDIA_DEFAULTS_KEY];
    if (value === undefined) return { values: {}, isInDoubt: false };
    if (!isRecord(value)) {
      this.#problems.add({
        path: readme,
        line: 1,
        severity: 'error',
        message: `${MEDIA_DEFAULTS_KEY} must be a mapping of defaults for media descriptions`,
      });
      return { values: {}, isInDoubt: true };
    }
    const entries = Object.entries(value).filter(([key]) => {
      if (!KEYS_NOT_SHARED.includes(key)) return true;
      this.#problems.add({
        path: readme,
        line: 1,
        severity: 'warning',
        message: `${MEDIA_DEFAULTS_KEY}.${key} is per file, so it's ignored as a default`,
      });
      return false;
    });
    const visibility = value[this.#visibilityKey];
    const isVisibilityValid =
      visibility === undefined ||
      this.#levels.some(
        (level) => typeof visibility === 'string' && level === visibility.trim().toLowerCase(),
      );
    if (!isVisibilityValid) {
      this.#problems.add({
        path: readme,
        line: 1,
        severity: 'error',
        message: `invalid ${MEDIA_DEFAULTS_KEY}.${this.#visibilityKey} ${JSON.stringify(visibility)} (use ${this.#levels.join(', ')})`,
      });
    }
    return { values: Object.fromEntries(entries), isInDoubt: !isVisibilityValid };
  }
}

/**
 * Media fields of a description file, checked against the media file when it's present.
 *
 * `sha256` and `size` are set only when the hash isn't in doubt.
 */
export interface MediaFields {
  readonly mediaPath: string;
  readonly type: string;
  readonly sha256: string | undefined;
  readonly size: number | undefined;
  readonly created: string | undefined;
}

/**
 * Checks a description file's media fields, reporting every problem on the description file.
 */
export const checkMediaFields = (options: {
  readonly path: string;
  readonly mediaPath: string;
  readonly type: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly keys: { readonly summary: string; readonly created: string };
  readonly local: MediaFileInfo | undefined;
  readonly maxSize: number;
  readonly problems: ProblemCollector;
}): MediaFields => {
  const { path, mediaPath, frontmatter, keys, local, problems } = options;
  const report = (severity: 'error' | 'warning', message: string) =>
    problems.add({ path, line: 1, severity, message });

  if (frontmatter[keys.summary] === undefined) {
    report(
      'error',
      `${keys.summary} is required: one line describing ${mediaPath}, used as its alt text`,
    );
  }
  const created = dateOf(frontmatter[keys.created]);
  if (created === undefined) {
    report(
      'error',
      `${keys.created} is required: the YYYY-MM-DD date ${mediaPath} was captured or made`,
    );
  }

  const declaredHash = frontmatter['sha256'];
  const declaredSize = frontmatter['size'];
  const isHashValid =
    declaredHash === undefined || (typeof declaredHash === 'string' && SHA256.test(declaredHash));
  const isSizeValid =
    declaredSize === undefined ||
    (typeof declaredSize === 'number' && Number.isSafeInteger(declaredSize) && declaredSize >= 0);
  if (!isHashValid) report('error', 'sha256 must be a lowercase hexadecimal SHA-256 digest');
  if (!isSizeValid) report('error', 'size must be a whole number of bytes');
  const sha256 = isHashValid && typeof declaredHash === 'string' ? declaredHash : undefined;
  const size = isSizeValid && typeof declaredSize === 'number' ? declaredSize : undefined;
  const fields = { mediaPath, type: options.type, created };

  if (!isHashValid || !isSizeValid) return { ...fields, sha256: undefined, size: undefined };
  if (local === undefined) {
    if (sha256 === undefined) {
      report(
        'error',
        `${mediaPath} is missing and there's no sha256 to serve it by; add the file and run \`kemian media push\``,
      );
      return { ...fields, sha256: undefined, size: undefined };
    }
    if (size === undefined) {
      report('error', `size is missing; run \`kemian media push\` where ${mediaPath} is present`);
      return { ...fields, sha256: undefined, size: undefined };
    }
    reportSize(size, options);
    return { ...fields, sha256, size };
  }
  if (sha256 !== undefined && sha256 !== local.sha256) {
    report(
      'error',
      `${mediaPath} doesn't match its sha256; run \`kemian media push\` if it was replaced`,
    );
    return { ...fields, sha256: undefined, size: undefined };
  }
  if (size !== undefined && size !== local.size) {
    report('error', `${mediaPath} doesn't match its size; run \`kemian media push\``);
    return { ...fields, sha256: undefined, size: undefined };
  }
  if (sha256 === undefined) {
    report(
      'warning',
      `${mediaPath} isn't pushed yet: run \`kemian media push\` to upload it and record its sha256`,
    );
  }
  reportSize(local.size, options);
  return { ...fields, sha256: local.sha256, size: local.size };
};

const reportSize = (
  size: number,
  options: {
    readonly path: string;
    readonly mediaPath: string;
    readonly maxSize: number;
    readonly problems: ProblemCollector;
  },
): void => {
  if (size <= options.maxSize) return;
  options.problems.add({
    path: options.path,
    line: 1,
    severity: 'warning',
    message: `${options.mediaPath} is ${formatBytes(size)}, over the ${formatBytes(options.maxSize)} limit`,
  });
};

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const dateOf = (value: unknown): string | undefined => {
  if (typeof value === 'string' && DATE.test(value)) return value;
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return value.toISOString().slice(0, 10);
  return undefined;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
