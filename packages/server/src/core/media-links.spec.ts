import { describe, expect, it } from '@effect/vitest';

import { rewriteMediaLinks } from './media-links.ts';

const urls: Readonly<Record<string, string>> = {
  'projects/media/shot.png': 'https://kb.test/media/aaa',
  'media/root.png': 'https://kb.test/media/bbb',
};
const rewrite = (content: string, path = 'projects/lantern.md') =>
  rewriteMediaLinks(content, { path, urlOf: (mediaPath) => urls[mediaPath] });

describe('rewriteMediaLinks', () => {
  it.each([
    ['an image', '![Shot](media/shot.png)', '![Shot](https://kb.test/media/aaa)'],
    [
      'a link',
      '[the shot](./media/shot.png "Title")',
      '[the shot](https://kb.test/media/aaa "Title")',
    ],
    [
      'an angle-bracketed target',
      '![Shot](<media/shot.png>)',
      '![Shot](<https://kb.test/media/aaa>)',
    ],
    ['a reference definition', '[shot]: media/shot.png', '[shot]: https://kb.test/media/aaa'],
    [
      'an HTML source',
      '<img src="media/shot.png" alt="Shot">',
      '<img src="https://kb.test/media/aaa" alt="Shot">',
    ],
    ['a parent folder', '![Root](../media/root.png)', '![Root](https://kb.test/media/bbb)'],
    ['a root-relative path', '![Root](/media/root.png)', '![Root](https://kb.test/media/bbb)'],
    ['a fragment', '[at 10s](media/shot.png#t=10)', '[at 10s](https://kb.test/media/aaa#t=10)'],
    ['an encoded path', '![Shot](media/sh%6Ft.png)', '![Shot](https://kb.test/media/aaa)'],
  ])('rewrites %s', (_name, content, expected) => {
    expect(rewrite(content)).toBe(expected);
  });

  it.each([
    ['a link to a document', '[Lantern](lantern.md)'],
    ['media the level can not see', '![Hidden](media/hidden.png)'],
    ['an external URL', '![Shot](https://example.com/media/shot.png)'],
    ['inline code', '`![Shot](media/shot.png)`'],
    ['a fenced code block', '```md\n![Shot](media/shot.png)\n```'],
    ['a path above the root', '![Shot](../../../media/shot.png)'],
  ])('keeps %s as written', (_name, content) => {
    expect(rewrite(content)).toBe(content);
  });

  it('rewrites every link on a line', () => {
    expect(rewrite('![a](media/shot.png) and ![b](../media/root.png)')).toBe(
      '![a](https://kb.test/media/aaa) and ![b](https://kb.test/media/bbb)',
    );
  });
});
