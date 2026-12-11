import { parseDocument, stringify } from 'yaml';

/**
 * Markdown document split into its YAML frontmatter and body.
 */
export interface FrontmatterSplit {
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly body: string;
  /** 1-based line number of the body's first line in the original document. */
  readonly bodyFirstLine: number;
  readonly problem: string | undefined;
}

const DELIMITER = '---';

/**
 * Splits a Markdown document into its YAML frontmatter and body.
 *
 * A document without frontmatter has an empty one. Malformed frontmatter is reported as a problem.
 */
export const splitFrontmatter = (markdown: string): FrontmatterSplit => {
  const lines = markdown.split('\n');
  if (lines[0]?.trimEnd() !== DELIMITER) {
    return { frontmatter: {}, body: markdown, bodyFirstLine: 1, problem: undefined };
  }

  const end = lines.findIndex(
    (line, index) => index > 0 && (line.trimEnd() === DELIMITER || line.trimEnd() === '...'),
  );
  if (end === -1) {
    return {
      frontmatter: {},
      body: markdown,
      bodyFirstLine: 1,
      problem: 'frontmatter is never closed',
    };
  }

  const body = lines.slice(end + 1).join('\n');
  const bodyFirstLine = end + 2;
  const document = parseDocument(lines.slice(1, end).join('\n'));
  const [error] = document.errors;
  if (error !== undefined) {
    return {
      frontmatter: {},
      body,
      bodyFirstLine,
      problem: `invalid frontmatter: ${error.message}`,
    };
  }

  const value: unknown = document.toJS();
  if (value === null || value === undefined) {
    return { frontmatter: {}, body, bodyFirstLine, problem: undefined };
  }
  if (!isRecord(value)) {
    return { frontmatter: {}, body, bodyFirstLine, problem: 'frontmatter must be a mapping' };
  }
  return { frontmatter: value, body, bodyFirstLine, problem: undefined };
};

/**
 * Returns the text with frontmatter keys set, keeping the rest of the frontmatter and the body as written.
 *
 * Expects frontmatter that {@link splitFrontmatter} reads without problems; a document without frontmatter gets one.
 */
export const setFrontmatterKeys = (
  text: string,
  entries: Readonly<Record<string, string | number>>,
): string => {
  const split = splitFrontmatter(text);
  if (split.bodyFirstLine === 1) return `---\n${stringify(entries)}---\n${text}`;
  const lines = text.split('\n');
  const document = parseDocument(lines.slice(1, split.bodyFirstLine - 2).join('\n'));
  for (const [key, value] of Object.entries(entries)) document.set(key, value);
  return `---\n${document.toString()}---\n${split.body}`;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
