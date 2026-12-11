import { describe, expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import { bundleOf } from './bundle-fixtures.spec-helper.ts';
import { Bundle } from './index.ts';

const withPath = (path: string) => bundleOf('public', { files: [{ path, content: '' }] });

describe('Bundle', () => {
  const isBundle = Schema.is(Bundle);

  it.each(['a.md', 'projects/a.md', '.hidden/a.md', 'a/..b.md', 'a/.../b.md'])(
    'accepts the file path %s',
    (path) => {
      expect(isBundle(withPath(path))).toBe(true);
    },
  );

  it.each(['', '/a.md', '../a.md', 'a/../b.md', 'a/./b.md', 'a//b.md', 'a\\b.md', 'a/'])(
    'rejects the file path %j',
    (path) => {
      expect(isBundle(withPath(path))).toBe(false);
    },
  );

  it.each(['Public', 'my level', '1st', ''])('rejects the level %j', (level) => {
    expect(isBundle(bundleOf(level))).toBe(false);
  });
});

describe('Bundle media', () => {
  const isBundle = Schema.is(Bundle);
  const sha256 = 'a'.repeat(64);
  const image = { path: 'media/shot.png', sha256, type: 'image/png', size: 12, alt: 'A shot' };
  const description = { path: 'media/shot.png.md', summary: 'A shot', content: 'A shot.' };
  const withMedia = (media: readonly unknown[], files: readonly unknown[] = [description]) =>
    bundleOf('public', { files, media });

  it('accepts media whose description file is in the bundle', () => {
    expect(isBundle(withMedia([image]))).toBe(true);
  });

  it('rejects media without its description file', () => {
    expect(isBundle(withMedia([image], []))).toBe(false);
  });

  it('rejects media listed twice', () => {
    expect(isBundle(withMedia([image, image]))).toBe(false);
  });

  it.each([
    ['an uppercase hash', { sha256: 'A'.repeat(64) }],
    ['a short hash', { sha256: 'a'.repeat(63) }],
    ['a type with parameters', { type: 'text/plain; charset=utf-8' }],
    ['a type with a line break', { type: 'image/png\nx-evil: 1' }],
    ['a negative size', { size: -1 }],
  ])('rejects %s', (_name, override) => {
    expect(isBundle(withMedia([{ ...image, ...override }]))).toBe(false);
  });
});
