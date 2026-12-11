import picomatch from 'picomatch';

import type { ResolvedConfig } from './config.ts';
import { describedMediaPathOf } from './media-type.ts';

/**
 * Matchers of the paths the configuration includes in bundles and excludes from them.
 */
export interface SourcePathMatcher {
  /** Returns whether a Markdown file is bundled: included, not excluded, and, for a description, its media not excluded. */
  readonly isIncluded: (path: string) => boolean;
  /** Returns whether a path matches the exclusions, after any `!glob` that brings it back. */
  readonly isExcluded: (path: string) => boolean;
}

/**
 * Makes the matchers of the paths a configuration includes and excludes.
 */
export const makeSourcePathMatcher = (config: ResolvedConfig): SourcePathMatcher => {
  const isIncludedByGlobs = picomatch([...config.include], { dot: true });
  const exclusions = config.exclude.map((pattern) => {
    const isNegated = pattern.startsWith('!');
    return { isNegated, matches: picomatch(isNegated ? pattern.slice(1) : pattern, { dot: true }) };
  });
  const isExcluded = (path: string): boolean => {
    let isExcludedSoFar = false;
    for (const exclusion of exclusions) {
      if (exclusion.matches(path)) isExcludedSoFar = !exclusion.isNegated;
    }
    return isExcludedSoFar;
  };
  return {
    isExcluded,
    isIncluded: (path) => {
      if (!isIncludedByGlobs(path) || isExcluded(path)) return false;
      const mediaPath = describedMediaPathOf(path, config.media.types);
      return mediaPath === undefined || !isExcluded(mediaPath);
    },
  };
};
