# Media

How to add screenshots, videos, and other files to a knowledge base, store them on the Worker, and serve them only to the levels allowed to see them. What the markup means is in the [spec](../../../docs/privacy-markup.md#media); this guide is the setup.

## 1. Describe Each File

Give each media file a Markdown file named after it, beside it: `projects/media/checkout.png.md` describes `projects/media/checkout.png`.

```markdown
---
summary: The checkout page with a coupon applied
created: 2026-10-01
visibility: public
credit: Jane Doe
license: CC-BY-4.0
---

What the screenshot shows, for agents and search.
```

| Key              | Required | Meaning                                                 |
| ---------------- | -------- | ------------------------------------------------------- |
| `summary`        | yes      | One line; each level's rendering of it is the alt text  |
| `created`        | yes      | When the file was captured or made                      |
| `visibility`     | no       | The lowest level that may see the file, as for any file |
| `credit`         | no       | Who made it, for media made by someone else             |
| `license`        | no       | e.g. `CC-BY-4.0`                                        |
| `sha256`, `size` | no       | Written by `kemian media push`; don't edit them         |

A level gets the media file only if it sees the description. The description is an ordinary file otherwise: the body is what agents read and search finds, and it may hold markup. The file itself can't be partly redacted; put private details in a separate, private file.

### Folder Defaults

A folder's `README.md` can set defaults for the descriptions below it under `media:`. A description's own keys win, then the nearest folder's:

```yaml
---
visibility: public
media:
  created: 2026-10-12
  credit: Robin Example
  license: CC-BY-4.0
  visibility: private
---
```

`media.visibility` applies to descriptions only, so this folder is public while its media is private unless a description says otherwise. `summary`, `title`, `sha256`, and `size` can't be defaults. A malformed `media:` makes the default visibility the highest level.

## 2. Link to the File

Link to the media file itself, relative to the linking file, as plain Markdown:

```markdown
![The checkout page](media/checkout.png)
[The demo video](media/demo.mp4)
```

Links are checked like links to the description: a link from content a level sees to media it can't see is an error, so a public page can't point at private media. Wrap such a link in a tag, e.g. `<private alt="![A redacted map](media/map-public.png)">![The map](media/map.png)</private>`.

## 3. Keep the Bytes Out of Git

Add the media extensions to the knowledge base's `.gitignore`:

```gitignore
*.png
*.jpg
*.mp4
```

Kemian still reads an ignored media file as long as its description isn't ignored. Commit the descriptions; the bytes live on the Worker.

## 4. Store Media on the Worker

Pass a media store and a token for transfers. The store can share the bundles' R2 bucket:

```ts
import { kemian, r2BundleStore, r2MediaStore } from '@kemian/server/cloudflare';

export default kemian((env: Env) => ({
  // …
  media: { store: r2MediaStore(env.BUNDLES), token: env.KEMIAN_MEDIA_TOKEN },
}));
```

Set the token with `npx wrangler secret put KEMIAN_MEDIA_TOKEN`, and deploy. Without `token`, the Worker still serves media but `push` and `pull` are refused.

## 5. Push, Commit, Publish

Where the files are:

```sh
KEMIAN_MEDIA_TOKEN=… npx kemian media push --url https://<worker>
git add '*.md' && git commit -m "add media"
```

`push` uploads only the files the server lacks, checks each upload against its hash, and only then writes `sha256` and `size` into the descriptions. Commit those: they're what `publish` needs.

`kemian publish` needs neither the files nor the media token, so CI publishes from a clone without them. The Worker refuses a bundle set listing media it doesn't store and names the missing files, so push before publishing.

On a new clone, `KEMIAN_MEDIA_TOKEN=… npx kemian media pull --url https://<worker>` downloads the files missing locally and checks each hash. It leaves files already present alone.

To replace a file, overwrite it and push again: `push` records the new hash. The old bytes stay in R2, where no build lists them.

## Checks

`kemian check` reports, as errors, which leave the media out of every level below the highest:

- a description without `summary` or `created`, or with a malformed `sha256` or `size`;
- a description whose file is missing locally and that has no `sha256`;
- a file that doesn't match its description's `sha256` or `size`;
- a link to media without a description, or to media the linking level can't see.

And as warnings:

- a description whose file isn't pushed yet (its local hash is used);
- media without a description, which no level gets, or with an extension that isn't a known media type;
- media nothing links to;
- media over `media.maxSize` (25 MB by default).

Media types come from the extension. Add others with `media: { types: { heic: 'image/heic' } }` in `kemian.config.ts`; see the [reference](reference.md#review-media--proposals).

## Serving

Media is served at `https://<worker>/media/<sha256>`, the hash recorded in its description. `read` turns links to media into these URLs, using `publicUrl` when set, else the request's origin.

- **Only to levels that may see it.** The Worker serves a hash only if the caller's level's current bundle lists it. Anything else, including private media asked for anonymously, gets the same 404 as a hash that never existed.
- **Public media** is cached by browsers and proxies for a year as immutable, with the hash as its `ETag`. Once served, it can't be recalled: making it private stops the Worker serving it, not copies already made. Treat publishing media as publishing.
- **Media above the anonymous level** needs the MCP client's token as `Authorization: Bearer`, and is marked `private` so shared caches don't keep it.
- **Embedding:** public media works in any page, e.g. `<img src="https://<worker>/media/4be5…">`; responses allow any origin. Range requests work, so videos seek.
- Responses are sandboxed and never sniffed, so an uploaded SVG or HTML-like file can't run scripts on the Worker's origin.

There's no edge cache in front of the Worker: whether a hash is served depends on the current build, which a cache keyed by URL can't know.

## Limits

- An upload must fit Cloudflare's request body limit, 100 MB on the free and Pro plans.
- `view_media` returns PNG, JPEG, GIF, and WebP images up to 3.75 MB; for anything else, or larger, agents get the description and the URL.
- Media is never deleted from R2.
- Agents' proposals can edit descriptions but can't add media.
