const FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})/u;
const FENCE_CLOSE = /^\s{0,3}(`{3,}|~{3,})\s*$/u;
const INLINE_CODE = /(`+)[^`].*?\1/gu;
const LINK_TARGET_PATTERNS = [
  /(!?\[[^\]]*\]\(\s*)(<[^>]*>|[^)\s]+)/gu,
  /^(\s{0,3}\[[^\]]+\]:\s*)(<[^>]*>|\S+)/gu,
  /(\b(?:href|src)\s*=\s*")([^"]*)/giu,
];
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

interface Replacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Rewrites the relative links in a file's Markdown that point to media, outside code, to the URLs `urlOf` returns.
 *
 * Links to anything `urlOf` returns no URL for stay as written.
 */
export const rewriteMediaLinks = (
  content: string,
  options: {
    readonly path: string;
    readonly urlOf: (mediaPath: string) => string | undefined;
  },
): string => {
  let fence: string | undefined;
  return content
    .split('\n')
    .map((line) => {
      if (fence !== undefined) {
        const close = FENCE_CLOSE.exec(line)?.[1];
        if (close !== undefined && close[0] === fence[0] && close.length >= fence.length) {
          fence = undefined;
        }
        return line;
      }
      const open = FENCE_OPEN.exec(line)?.[1];
      if (open !== undefined) {
        fence = open;
        return line;
      }
      return rewriteLine(line, options);
    })
    .join('\n');
};

const rewriteLine = (
  line: string,
  options: { readonly path: string; readonly urlOf: (mediaPath: string) => string | undefined },
): string => {
  const masked = line.replace(INLINE_CODE, (code) => ' '.repeat(code.length));
  const replacements: Replacement[] = [];
  for (const pattern of LINK_TARGET_PATTERNS) {
    for (const match of masked.matchAll(pattern)) {
      const [, prefix = '', target = ''] = match;
      const start = match.index + prefix.length;
      const url = urlOfTarget(target, options);
      if (url !== undefined) replacements.push({ start, end: start + target.length, text: url });
    }
  }
  return replacements
    .toSorted((a, b) => b.start - a.start)
    .reduce(
      (text, { start, end, text: url }) => text.slice(0, start) + url + text.slice(end),
      line,
    );
};

const urlOfTarget = (
  target: string,
  options: { readonly path: string; readonly urlOf: (mediaPath: string) => string | undefined },
): string | undefined => {
  const isWrapped = target.startsWith('<') && target.endsWith('>');
  const unwrapped = isWrapped ? target.slice(1, -1) : target;
  const suffixStart = unwrapped.search(/[?#]/u);
  const pathPart = suffixStart === -1 ? unwrapped : unwrapped.slice(0, suffixStart);
  const suffix = suffixStart === -1 ? '' : unwrapped.slice(suffixStart);
  if (pathPart === '' || URL_SCHEME.test(pathPart)) return undefined;
  const resolved = resolveRelativePath(options.path, decodeOrKeep(pathPart));
  const url = resolved === undefined ? undefined : options.urlOf(resolved);
  if (url === undefined) return undefined;
  return isWrapped ? `<${url}${suffix}>` : `${url}${suffix}`;
};

const resolveRelativePath = (from: string, target: string): string | undefined => {
  const base = target.startsWith('/') ? [] : from.split('/').slice(0, -1);
  const segments: string[] = [...base];
  for (const segment of target.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (segments.length === 0) return undefined;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join('/');
};

const decodeOrKeep = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
