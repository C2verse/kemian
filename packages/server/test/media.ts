import { createHash } from 'node:crypto';

import type { BundleSet } from '../src/protocol/index.ts';
import { bundleSetOf } from './bundles.ts';

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export const publicImageBytes = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
]);
export const privateImageBytes = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9,
]);
export const videoBytes = new TextEncoder().encode('not really a video, but bytes all the same');
export const publicImageHash = sha256Of(publicImageBytes);
export const privateImageHash = sha256Of(privateImageBytes);
export const videoHash = sha256Of(videoBytes);

const publicMedia = [
  {
    path: 'projects/media/lantern.png',
    sha256: publicImageHash,
    type: 'image/png',
    size: publicImageBytes.byteLength,
    alt: 'Lantern completing a YAML key',
    created: '2026-10-01',
  },
  {
    path: 'projects/media/lantern.mp4',
    sha256: videoHash,
    type: 'video/mp4',
    size: videoBytes.byteLength,
    alt: 'A demo of Lantern',
    created: '2026-10-02',
  },
];
const publicDescriptions = [
  {
    path: 'projects/media/lantern.png.md',
    summary: 'Lantern completing a YAML key',
    content: 'The completion menu, open on a `deploy.yaml` key.',
  },
  {
    path: 'projects/media/lantern.mp4.md',
    summary: 'A demo of Lantern',
    content: 'A short demo. The poster is ![Lantern](lantern.png).',
  },
];

const withLink = (content: string) =>
  `${content}\n\n![Lantern completing a key](media/lantern.png)`;

export const mediaBundleSetOf = (buildId = 'build-1'): BundleSet => {
  const base = bundleSetOf(buildId);
  const [publicBundle, privateBundle] = base.bundles;
  if (publicBundle === undefined || privateBundle === undefined)
    throw new Error('unexpected bundles');
  const linkLantern = (file: (typeof publicBundle.files)[number]) =>
    file.path === 'projects/lantern.md' ? { ...file, content: withLink(file.content) } : file;
  return {
    ...base,
    bundles: [
      {
        ...publicBundle,
        files: [...publicBundle.files.map(linkLantern), ...publicDescriptions],
        media: publicMedia,
      },
      {
        ...privateBundle,
        files: [
          ...privateBundle.files.map(linkLantern),
          ...publicDescriptions,
          {
            path: 'projects/media/atlas-map.png.md',
            visibility: 'private',
            summary: 'The Atlas service map',
            content: 'Every internal service of a test company, drawn by Atlas.',
          },
        ],
        media: [
          ...publicMedia,
          {
            path: 'projects/media/atlas-map.png',
            sha256: privateImageHash,
            type: 'image/png',
            size: privateImageBytes.byteLength,
            alt: 'The Atlas service map',
          },
        ],
      },
    ],
  };
};

export const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new Response(bytes).body ?? new ReadableStream();
