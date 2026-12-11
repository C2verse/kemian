import { createHash } from 'node:crypto';

import { Effect, FileSystem, Path } from 'effect';
import type { PlatformError } from 'effect/PlatformError';
import ignore, { type Ignore } from 'ignore';

/**
 * Files and folders of a knowledge base, by POSIX path relative to its root.
 */
export interface SourceTree {
  /** Text of every Markdown file. */
  readonly markdown: ReadonlyMap<string, string>;
  /** Every file, Markdown or not. */
  readonly files: ReadonlySet<string>;
  /** Every folder, with `''` for the root. */
  readonly folders: ReadonlySet<string>;
  /** Hash and size of every non-Markdown file with a Markdown file named after it beside it, e.g. `a.png` for `a.png.md`. */
  readonly media: ReadonlyMap<string, MediaFileInfo>;
}

/**
 * Content hash and byte size of a media file on disk.
 */
export interface MediaFileInfo {
  readonly sha256: string;
  readonly size: number;
}

/**
 * Builds a source tree from file contents by path.
 */
export const makeSourceTree = (
  files: Readonly<Record<string, string | Uint8Array>>,
): SourceTree => {
  const paths = Object.keys(files);
  const folders = new Set(['']);
  for (const path of paths) {
    const segments = path.split('/');
    for (let index = 1; index < segments.length; index++) {
      folders.add(segments.slice(0, index).join('/'));
    }
  }
  return {
    markdown: new Map(
      Object.entries(files)
        .filter(([path]) => isMarkdown(path))
        .map(([path, content]) => [path, normalizeLineEndings(textOf(content))]),
    ),
    files: new Set(paths),
    folders,
    media: new Map(
      Object.entries(files)
        .filter(([path]) => isDescribedMedia(path, (candidate) => candidate in files))
        .map(([path, content]) => [path, mediaFileInfoOf(bytesOf(content))]),
    ),
  };
};

/**
 * Returns the hash and size of a media file's bytes.
 */
export const mediaFileInfoOf = (bytes: Uint8Array): MediaFileInfo => ({
  sha256: createHash('sha256').update(bytes).digest('hex'),
  size: bytes.byteLength,
});

/**
 * Reads a knowledge base from disk, skipping dot files, dot folders, `node_modules`, and whatever its `.gitignore` files ignore.
 *
 * Only `.gitignore` files inside the root are read, not those of parent folders or Git's global excludes. A media file
 * is read even when ignored, as long as the Markdown file describing it isn't, since ignoring keeps its bytes out of Git.
 */
export const readSourceTree = (
  root: string,
): Effect.Effect<SourceTree, PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const markdown = new Map<string, string>();
    const files = new Set<string>();
    const folders = new Set<string>();
    const media = new Map<string, MediaFileInfo>();

    const readGitignore = (folder: string): Effect.Effect<GitignoreScope, PlatformError> =>
      Effect.gen(function* () {
        const text = yield* fileSystem.readFileString(path.join(root, folder, '.gitignore'));
        return { folder, rules: ignore({ ignorecase: false }).add(text) };
      });

    const walk = (
      folder: string,
      scopesInherited: readonly GitignoreScope[],
    ): Effect.Effect<void, PlatformError> =>
      Effect.gen(function* () {
        folders.add(folder);
        const names = yield* fileSystem.readDirectory(path.join(root, folder));
        const scopes = names.includes('.gitignore')
          ? [...scopesInherited, yield* readGitignore(folder)]
          : scopesInherited;
        const pathOf = (name: string) => (folder === '' ? name : `${folder}/${name}`);
        const isListed = (name: string) =>
          names.includes(name) && !isGitignored(pathOf(name), { isFolder: false, scopes });
        for (const name of names.toSorted()) {
          if (name.startsWith('.') || name === 'node_modules') continue;
          const relative = pathOf(name);
          const info = yield* fileSystem.stat(path.join(root, relative));
          const isFolder = info.type === 'Directory';
          const isMedia = info.type === 'File' && isDescribedMedia(name, isListed);
          if (!isMedia && isGitignored(relative, { isFolder, scopes })) continue;
          if (isFolder) {
            yield* walk(relative, scopes);
          } else if (info.type === 'File') {
            files.add(relative);
            if (isMarkdown(relative)) {
              const text = yield* fileSystem.readFileString(path.join(root, relative));
              markdown.set(relative, normalizeLineEndings(text));
            } else if (isMedia) {
              const bytes = yield* fileSystem.readFile(path.join(root, relative));
              media.set(relative, mediaFileInfoOf(bytes));
            }
          }
        }
      });

    yield* walk('', []);
    return { markdown, files, folders, media };
  });

interface GitignoreScope {
  readonly folder: string;
  readonly rules: Ignore;
}

const isGitignored = (
  path: string,
  options: { readonly isFolder: boolean; readonly scopes: readonly GitignoreScope[] },
): boolean => {
  let isIgnored = false;
  // Like Git, the deepest `.gitignore` with a matching rule decides, so a nested `!pattern` can re-include a path.
  for (const scope of options.scopes) {
    const relative = scope.folder === '' ? path : path.slice(scope.folder.length + 1);
    const result = scope.rules.test(options.isFolder ? `${relative}/` : relative);
    if (result.ignored) isIgnored = true;
    else if (result.unignored) isIgnored = false;
  }
  return isIgnored;
};

const isMarkdown = (path: string): boolean => path.toLowerCase().endsWith('.md');

const isDescribedMedia = (path: string, exists: (path: string) => boolean): boolean =>
  !isMarkdown(path) && exists(`${path}.md`);

const textOf = (content: string | Uint8Array): string =>
  typeof content === 'string' ? content : new TextDecoder().decode(content);

const bytesOf = (content: string | Uint8Array): Uint8Array =>
  typeof content === 'string' ? new TextEncoder().encode(content) : content;

const normalizeLineEndings = (text: string): string => text.replaceAll('\r\n', '\n');
