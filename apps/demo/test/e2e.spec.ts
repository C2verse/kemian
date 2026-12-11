import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

const demo = fileURLToPath(new URL('..', import.meta.url));
const fixture = fileURLToPath(new URL('../../../fixtures/knowledge-base/', import.meta.url));
const cli = fileURLToPath(new URL('../../../packages/server/src/bundler/cli.ts', import.meta.url));
const token = 'e2e-publish-token';
const mediaToken = 'e2e-media-token';
const publicImageHash = '4be5aba7f196fc8df78827d8a6f398ac2c24a56115d6fb8e03ea5c53234ca01a';
const privateImageHash = 'ec6564776bf8acc3c284eca380a68d89c2c9baddfe484e92dc2ce05ed639955b';

const harness = createTestHarness({
  root: demo,
  workers: [
    {
      configPath: 'wrangler.jsonc',
      secrets: { KEMIAN_PUBLISH_TOKEN: token, KEMIAN_MEDIA_TOKEN: mediaToken },
    },
  ],
});
let baseUrl: URL;

const runCli = (args: readonly string[], env: Readonly<Record<string, string>>) =>
  new Promise<{ readonly code: number; readonly output: string }>((resolve) => {
    execFile(
      'node',
      [cli, ...args, '--url', baseUrl.href],
      { cwd: fixture, env: { ...process.env, ...env } },
      (error, stdout, stderr) => {
        const code = typeof error?.code === 'number' ? error.code : error === null ? 0 : -1;
        resolve({ code, output: stdout + stderr });
      },
    );
  });

const publishFixture = (options: { readonly token: string }) =>
  runCli(['publish', '--source', 'e2e'], { KEMIAN_PUBLISH_TOKEN: options.token });

const connect = async () => {
  const client = new Client({ name: 'e2e', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL('mcp', baseUrl)));
  return client;
};

const callTool = async (client: Client, name: string, args: Record<string, unknown>) => {
  const result = await client.callTool({ name, arguments: args });
  return result.content
    .map((part) => (typeof part === 'object' && part !== null ? Reflect.get(part, 'text') : ''))
    .join('');
};

beforeAll(async () => {
  ({ url: baseUrl } = await harness.listen());
});

afterAll(async () => {
  await harness.close();
});

describe('demo Worker', () => {
  it('serves the fallback outside MCP and publishing', async () => {
    const response = await fetch(baseUrl);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Connect an MCP client to /mcp.');
  });

  it('rejects publishing with a wrong token', async () => {
    const { code, output } = await publishFixture({ token: 'wrong' });
    expect(output).toContain('answered 401: Invalid publish token.');
    expect(code).toBe(1);
  });

  it('refuses to publish before the media is pushed', async () => {
    const { code, output } = await publishFixture({ token });
    expect(output).toContain("Media isn't stored yet, so nothing was published");
    expect(output).toContain('projects/media/atlas-service-map.png');
    expect(code).toBe(1);
  });

  it('pushes the media with the CLI, and refuses the wrong token', async () => {
    const refused = await runCli(['media', 'push'], { KEMIAN_MEDIA_TOKEN: token });
    expect(refused.output).toContain('answered 401: Invalid media token.');
    const { code, output } = await runCli(['media', 'push'], { KEMIAN_MEDIA_TOKEN: mediaToken });
    expect(output).toContain('uploaded    projects/media/atlas-service-map.png');
    expect(output).toContain('uploaded    projects/media/lantern-completion.png');
    expect(output).not.toContain('description updated');
    expect(code).toBe(0);
  });

  it('refuses an upload whose bytes do not match its hash', async () => {
    const response = await fetch(new URL(`media-store/${privateImageHash}`, baseUrl), {
      method: 'PUT',
      headers: { authorization: `Bearer ${mediaToken}` },
      body: 'not the image',
    });
    expect(response.ok).toBe(false);
  });

  it('publishes the fixture knowledge base with the CLI', async () => {
    const { code, output } = await publishFixture({ token });
    expect(output).toContain('public: 7 file(s)');
    expect(output).toContain('private: 17 file(s)');
    expect(code).toBe(0);
  });

  it('serves public media anonymously, with ranges', async () => {
    const response = await fetch(new URL(`media/${publicImageHash}`, baseUrl));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.byteLength).toBe(77);
    const partial = await fetch(new URL(`media/${publicImageHash}`, baseUrl), {
      headers: { range: 'bytes=1-3' },
    });
    expect(partial.status).toBe(206);
    expect(new TextDecoder().decode(await partial.arrayBuffer())).toBe('PNG');
  });

  it('answers private media exactly like unknown media to anonymous callers', async () => {
    const hidden = await fetch(new URL(`media/${privateImageHash}`, baseUrl));
    const unknown = await fetch(new URL(`media/${'f'.repeat(64)}`, baseUrl));
    expect([hidden.status, unknown.status]).toEqual([404, 404]);
    expect(await hidden.text()).toBe(await unknown.text());
  });

  it('pulls media missing locally with the CLI', async () => {
    const { code, output } = await runCli(['media', 'pull'], { KEMIAN_MEDIA_TOKEN: mediaToken });
    expect(output).toContain('present     projects/media/lantern-completion.png');
    expect(code).toBe(0);
  });

  it('serves the public level to anonymous MCP clients', async () => {
    const client = await connect();
    expect(client.getInstructions()).toContain('"public" access level');
    expect(client.getInstructions()).toContain("public part of Robin Example's knowledge base");

    const root = await callTool(client, 'list', {});
    expect(root).toContain('- about/: Who Robin is and how to reach them.');
    expect(root).not.toContain('journal/README.md');

    const profile = await callTool(client, 'read', {
      paths: ['about/profile.md', 'about/contact.md'],
    });
    expect(profile).toContain('a mid-sized developer tools company');
    expect(profile).not.toContain('Quillwork');
    expect(profile).not.toContain('95,000');
    expect(profile).toContain('# about/contact.md\n\nNot found.');

    expect(await callTool(client, 'search', { query: 'language server' })).toContain(
      'projects/lantern.md',
    );
    expect(await callTool(client, 'search', { query: 'Atlas' })).toBe('No matches for "Atlas".');
    expect(await callTool(client, 'search', { query: 'Brightwater' })).toBe(
      'No matches for "Brightwater".',
    );

    const lantern = await callTool(client, 'read', { paths: ['projects/lantern.md'] });
    expect(lantern).toContain(`](${new URL(`media/${publicImageHash}`, baseUrl).href})`);
    const media = await callTool(client, 'list', { path: 'projects/media' });
    expect(media).toContain('- projects/media/lantern-completion.png: Lantern suggesting keys');
    expect(media).not.toContain('atlas');
    const viewed = await client.callTool({
      name: 'view_media',
      arguments: { path: 'projects/media/lantern-completion.png' },
    });
    expect(viewed.content.some((part) => Reflect.get(part, 'type') === 'image')).toBe(true);
    expect(
      await callTool(client, 'view_media', { path: 'projects/media/atlas-service-map.png' }),
    ).toBe('# projects/media/atlas-service-map.png\n\nNot found.');
    await client.close();
  });

  it('serves 2025-era clients over plain HTTP', async () => {
    const response = await fetch(new URL('mcp', baseUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept': 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'legacy', version: '1' },
        },
      }),
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('"protocolVersion":"2025-06-18"');
    expect(text).toContain('serverInfo');
  });

  it('serves a republished build', async () => {
    expect((await publishFixture({ token })).code).toBe(0);
    const client = await connect();
    expect(await callTool(client, 'read', { paths: ['projects/lantern.md'] })).toContain(
      '# Lantern',
    );
    await client.close();
  });

  it('answers CORS preflight requests for browser clients', async () => {
    const response = await fetch(new URL('mcp', baseUrl), { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });
});
