import { describe, expect, it } from '@effect/vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { bundleSetOf } from '../../test/bundles.ts';
import {
  mediaBundleSetOf,
  privateImageBytes,
  privateImageHash,
  publicImageBytes,
  publicImageHash,
  streamOf,
  videoBytes,
  videoHash,
} from '../../test/media.ts';
import type { Identity } from './access.ts';
import { memoryBundleStore } from './bundle-store.memory.ts';
import { createKemian, type Kemian } from './kemian.ts';
import { memoryMediaStore } from './media-store.memory.ts';
import type { MediaStore } from './media-store.ts';

const robin: Identity = { provider: 'github', id: '12345', name: 'robin' };
const publishToken = 'publish-token';
const mediaToken = 'media-token';
const origin = 'https://kemian.test';

const fillStore = async (store: MediaStore) => {
  for (const [hash, bytes] of [
    [publicImageHash, publicImageBytes],
    [privateImageHash, privateImageBytes],
    [videoHash, videoBytes],
  ] as const) {
    await store.put(hash, streamOf(bytes), { size: bytes.byteLength });
  }
};

const makeKemian = async (options: { readonly isStoreFilled?: boolean } = {}) => {
  const store = memoryBundleStore();
  const media = memoryMediaStore();
  if (options.isStoreFilled !== false) await fillStore(media);
  await store.replace(mediaBundleSetOf());
  return createKemian({
    store,
    levels: { private: ['github:12345'] },
    publishToken,
    media: { store: media, token: mediaToken },
  });
};

const getMedia = (
  kemian: Kemian,
  hash: string,
  options: {
    readonly identity?: Identity;
    readonly headers?: Record<string, string>;
    readonly method?: string;
  } = {},
) =>
  kemian.handleMedia(
    new Request(`${origin}/media/${hash}`, {
      method: options.method ?? 'GET',
      headers: options.headers ?? {},
    }),
    { identity: options.identity },
  );

const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

const connect = async (kemian: Kemian, identity?: Identity) => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      fetch: (input, init) => kemian.handleMcp(new Request(input, init), { identity }),
    }),
  );
  return client;
};

const textOf = (content: readonly unknown[]): string =>
  content
    .map((part) => (typeof part === 'object' && part !== null ? Reflect.get(part, 'text') : ''))
    .join('');

const callTool = async (client: Client, name: string, args: Record<string, unknown>) =>
  textOf((await client.callTool({ name, arguments: args })).content);

describe('serving media', () => {
  it('serves public media to anonymous callers, cacheable as immutable', async () => {
    const response = await getMedia(await makeKemian(), publicImageHash);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(response.headers.get('etag')).toBe(`"${publicImageHash}"`);
    expect(response.headers.get('content-security-policy')).toContain('sandbox');
    expect(response.headers.get('content-disposition')).toBe(
      "inline; filename*=UTF-8''lantern.png",
    );
    expect(await bytesOf(response)).toEqual(publicImageBytes);
  });

  it('answers a private hash exactly like an unknown one below its level', async () => {
    const kemian = await makeKemian();
    const hidden = await getMedia(kemian, privateImageHash);
    const unknown = await getMedia(kemian, 'f'.repeat(64));
    expect([hidden.status, unknown.status]).toEqual([404, 404]);
    expect(await hidden.text()).toBe(await unknown.text());
    expect([...hidden.headers]).toEqual([...unknown.headers]);
  });

  it('serves private media to its level, privately cacheable', async () => {
    const response = await getMedia(await makeKemian(), privateImageHash, { identity: robin });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(await bytesOf(response)).toEqual(privateImageBytes);
  });

  it('refuses an identity without a level', async () => {
    const stranger = { provider: 'github', id: '999' };
    expect(
      (await getMedia(await makeKemian(), publicImageHash, { identity: stranger })).status,
    ).toBe(403);
  });

  it('serves byte ranges for video', async () => {
    const kemian = await makeKemian();
    const partial = await getMedia(kemian, videoHash, { headers: { range: 'bytes=4-9' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(`bytes 4-9/${videoBytes.byteLength}`);
    expect(await bytesOf(partial)).toEqual(videoBytes.slice(4, 10));
    const suffix = await getMedia(kemian, videoHash, { headers: { range: 'bytes=-3' } });
    expect(await bytesOf(suffix)).toEqual(videoBytes.slice(-3));
    const beyond = await getMedia(kemian, videoHash, { headers: { range: 'bytes=9999-' } });
    expect(beyond.status).toBe(416);
  });

  it('revalidates with the hash as the ETag, and answers HEAD without a body', async () => {
    const kemian = await makeKemian();
    const revalidated = await getMedia(kemian, publicImageHash, {
      headers: { 'if-none-match': `"${publicImageHash}"` },
    });
    expect(revalidated.status).toBe(304);
    const head = await getMedia(kemian, publicImageHash, { method: 'HEAD' });
    expect(head.headers.get('content-length')).toBe(String(publicImageBytes.byteLength));
    expect(await head.text()).toBe('');
  });

  it('answers 404 for paths that are not a hash', async () => {
    const kemian = await makeKemian();
    const response = await kemian.handleMedia(new Request(`${origin}/media/lantern.png`), {
      identity: undefined,
    });
    expect(response.status).toBe(404);
  });
});

const publish = (kemian: Kemian, body: unknown) =>
  kemian.handlePublish(
    new Request(`${origin}/publish`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${publishToken}` },
      body: JSON.stringify(body),
    }),
  );

const storeRequest = (
  path: string,
  init: {
    readonly method?: string;
    readonly body?: string | Uint8Array;
    readonly token?: string;
    readonly size?: number;
  } = {},
) =>
  new Request(`${origin}/media-store/${path}`, {
    method: init.method ?? 'GET',
    ...(init.body === undefined ? {} : { body: init.body }),
    headers: {
      authorization: `Bearer ${init.token ?? mediaToken}`,
      ...(init.size === undefined ? {} : { 'content-length': String(init.size) }),
    },
  });

describe('publishing media', () => {
  it('refuses a bundle set whose media is not stored, and keeps the current build', async () => {
    const kemian = await makeKemian({ isStoreFilled: false });
    const response = await publish(kemian, mediaBundleSetOf('build-2'));
    expect(response.status).toBe(409);
    const error = await response.text();
    expect(error).toContain(
      'projects/media/atlas-map.png, projects/media/lantern.mp4, projects/media/lantern.png',
    );
    expect(error).toContain('kemian media push');
  });

  it('publishes a bundle set whose media is stored', async () => {
    expect((await publish(await makeKemian(), mediaBundleSetOf('build-2'))).status).toBe(200);
  });

  it('refuses a bundle set with media when no media store is configured', async () => {
    const store = memoryBundleStore();
    const kemian = createKemian({ store, publishToken });
    expect((await publish(kemian, mediaBundleSetOf())).status).toBe(400);
    expect((await publish(kemian, bundleSetOf())).status).toBe(200);
  });
});

describe('transferring media', () => {
  it('needs the media token, and not the publish token', async () => {
    const kemian = await makeKemian();
    const response = await kemian.handleMediaStore(
      storeRequest(publicImageHash, { token: publishToken }),
    );
    expect(response.status).toBe(401);
  });

  it('lists missing hashes, uploads, and downloads', async () => {
    const kemian = await makeKemian({ isStoreFilled: false });
    const missing = await kemian.handleMediaStore(
      storeRequest('missing', {
        method: 'POST',
        body: JSON.stringify({ sha256: [publicImageHash] }),
      }),
    );
    expect(await missing.json()).toEqual({ missing: [publicImageHash] });
    const upload = await kemian.handleMediaStore(
      storeRequest(publicImageHash, {
        method: 'PUT',
        body: publicImageBytes,
        size: publicImageBytes.byteLength,
      }),
    );
    expect(upload.status).toBe(200);
    const download = await kemian.handleMediaStore(storeRequest(publicImageHash));
    expect(await bytesOf(download)).toEqual(publicImageBytes);
  });

  it('refuses an upload whose bytes do not match the hash', async () => {
    const kemian = await makeKemian({ isStoreFilled: false });
    const upload = await kemian.handleMediaStore(
      storeRequest(privateImageHash, {
        method: 'PUT',
        body: publicImageBytes,
        size: publicImageBytes.byteLength,
      }),
    );
    expect(upload.status).toBe(500);
  });

  it('is disabled without a media token', async () => {
    const kemian = createKemian({
      store: memoryBundleStore(),
      media: { store: memoryMediaStore() },
    });
    expect((await kemian.handleMediaStore(storeRequest(publicImageHash))).status).toBe(403);
  });
});

describe('media over MCP', () => {
  it('lists media under its folder instead of its description files', async () => {
    const client = await connect(await makeKemian());
    const listing = await callTool(client, 'list', { path: 'projects/media' });
    expect(listing).toContain(
      '- projects/media/lantern.png: Lantern completing a YAML key (image/png, 12 B)',
    );
    expect(listing).not.toContain('lantern.png.md');
    expect(listing).not.toContain('atlas');
  });

  it('rewrites media links to the URLs the level is served', async () => {
    const client = await connect(await makeKemian());
    const lantern = await callTool(client, 'read', { paths: ['projects/lantern.md'] });
    expect(lantern).toContain(`![Lantern completing a key](${origin}/media/${publicImageHash})`);
    const video = await callTool(client, 'read', { paths: ['projects/media/lantern.mp4'] });
    expect(video).toContain('Media: projects/media/lantern.mp4');
    expect(video).toContain(`Media URL: ${origin}/media/${videoHash}`);
    expect(video).toContain(`![Lantern](${origin}/media/${publicImageHash})`);
  });

  it('shows an image with view_media', async () => {
    const client = await connect(await makeKemian());
    const result = await client.callTool({
      name: 'view_media',
      arguments: { path: 'projects/media/lantern.png' },
    });
    const image = result.content.find((part) => Reflect.get(part, 'type') === 'image');
    expect(image).toEqual({
      type: 'image',
      data: Buffer.from(publicImageBytes).toString('base64'),
      mimeType: 'image/png',
    });
    expect(textOf(result.content)).toContain('The completion menu');
  });

  it('describes a video with view_media instead of showing it', async () => {
    const client = await connect(await makeKemian());
    const text = await callTool(client, 'view_media', { path: 'projects/media/lantern.mp4' });
    expect(text).toContain("video/mp4 can't be shown here");
  });

  it('reads private media as not found below its level', async () => {
    const client = await connect(await makeKemian());
    expect(await callTool(client, 'view_media', { path: 'projects/media/atlas-map.png' })).toBe(
      '# projects/media/atlas-map.png\n\nNot found.',
    );
    expect(await callTool(client, 'view_media', { path: 'projects/media/missing.png' })).toBe(
      '# projects/media/missing.png\n\nNot found.',
    );
  });

  it('shows private media to its level', async () => {
    const client = await connect(await makeKemian(), robin);
    const result = await client.callTool({
      name: 'view_media',
      arguments: { path: 'projects/media/atlas-map.png' },
    });
    expect(result.content.some((part) => Reflect.get(part, 'type') === 'image')).toBe(true);
  });

  it('offers view_media only when the bundle has media', async () => {
    const store = memoryBundleStore();
    await store.replace(bundleSetOf());
    const kemian = createKemian({ store, media: { store: memoryMediaStore() } });
    const { tools } = await (await connect(kemian)).listTools();
    expect(tools.map((tool) => tool.name)).toEqual(['list', 'read', 'search']);
  });
});
