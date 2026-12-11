import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from '@effect/vitest';

import { createKemian, memoryBundleStore, memoryMediaStore } from '../src/core/index.ts';
import { serveOverHttp } from './http-serving.ts';

const cli = fileURLToPath(new URL('../src/bundler/cli.ts', import.meta.url));
const screenshot = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7, 7, 7]);
const description =
  '---\nsummary: The checkout page\ncreated: 2026-10-01 # day of the release\n---\n\nThe checkout.\n';

const runCli = (
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
) =>
  new Promise<{ readonly code: number; readonly output: string }>((resolve) => {
    execFile('node', [cli, ...args], { cwd, env }, (error, stdout, stderr) => {
      const code = typeof error?.code === 'number' ? error.code : error === null ? 0 : -1;
      resolve({ code, output: stdout + stderr });
    });
  });

const makeMediaKnowledgeBase = async () => {
  const root = await mkdtemp(join(tmpdir(), 'kemian-media-'));
  await writeFile(
    join(root, 'kemian.config.ts'),
    "export default { levels: ['public', 'private'] };\n",
  );
  await writeFile(
    join(root, 'README.md'),
    '---\nvisibility: public\n---\n\n![The checkout](shots/checkout.png)\n',
  );
  await writeFile(join(root, '.gitignore'), '*.png\n');
  await mkdir(join(root, 'shots'));
  await writeFile(join(root, 'shots/checkout.png'), screenshot);
  await writeFile(join(root, 'shots/checkout.png.md'), description);
  return root;
};

const serveKemian = () => {
  const media = memoryMediaStore();
  const kemian = createKemian({
    store: memoryBundleStore(),
    publishToken: 'publish-token',
    media: { store: media, token: 'media-token' },
  });
  return serveOverHttp((request) => {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/media-store/')) return kemian.handleMediaStore(request);
    if (pathname.startsWith('/media/')) return kemian.handleMedia(request, { identity: undefined });
    return kemian.handlePublish(request);
  });
};

describe('kemian media', () => {
  it('refuses to publish media that is not pushed, pushes it, publishes, and pulls it into a fresh copy', async () => {
    const root = await makeMediaKnowledgeBase();
    const server = await serveKemian();
    const env = {
      ...process.env,
      KEMIAN_URL: server.url,
      KEMIAN_PUBLISH_TOKEN: 'publish-token',
      KEMIAN_MEDIA_TOKEN: 'media-token',
    };
    try {
      const refused = await runCli(['publish'], root, env);
      expect(refused.output).toContain(
        "Media isn't stored yet, so nothing was published: shots/checkout.png",
      );
      expect(refused.code).toBe(1);

      const pushed = await runCli(['media', 'push'], root, env);
      expect(pushed.output).toContain('uploaded    shots/checkout.png, description updated');
      expect(pushed.code).toBe(0);
      const text = await readFile(join(root, 'shots/checkout.png.md'), 'utf8');
      const hash = createHash('sha256').update(screenshot).digest('hex');
      expect(text).toBe(
        `---\nsummary: The checkout page\ncreated: 2026-10-01 # day of the release\nsha256: ${hash}\nsize: 7\n---\n\nThe checkout.\n`,
      );
      expect((await runCli(['media', 'push'], root, env)).output).toContain(
        'stored      shots/checkout.png',
      );

      const published = await runCli(['publish'], root, env);
      expect(published.output).toContain('0 error(s), 0 warning(s)');
      expect(published.code).toBe(0);
      const served = await fetch(`${server.url}/media/${hash}`);
      expect(new Uint8Array(await served.arrayBuffer())).toEqual(screenshot);

      const clone = await mkdtemp(join(tmpdir(), 'kemian-clone-'));
      await cp(root, clone, { recursive: true });
      await rm(join(clone, 'shots/checkout.png'));
      const pulled = await runCli(['media', 'pull'], clone, env);
      expect(pulled.output).toContain('downloaded  shots/checkout.png');
      expect(new Uint8Array(await readFile(join(clone, 'shots/checkout.png')))).toEqual(screenshot);
    } finally {
      await server.close();
    }
  });

  it('fails without a media token', async () => {
    const root = await makeMediaKnowledgeBase();
    const { code, output } = await runCli(['media', 'push'], root, {
      ...process.env,
      KEMIAN_URL: 'http://127.0.0.1:9',
      KEMIAN_MEDIA_TOKEN: '',
    });
    expect(output).toContain('set KEMIAN_MEDIA_TOKEN');
    expect(code).toBe(1);
  });
});
