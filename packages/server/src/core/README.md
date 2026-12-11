# Core

The platform-neutral server: publishing, access levels, the bundle reader, the MCP tools, and the editing tools with their proposal queue, on web-standard `Request` and `Response`. Anything with the Fetch API can host it; the `cloudflare` module hosts it on Workers.

## Public Surface

- **`createKemian(options)`** returns a `Kemian` with `handleMcp(request, { identity })`, `handlePublish(request)`, `handleProposals(request)`, `handleMedia(request, { identity })`, `handleMediaStore(request)`, and `resolveLevel(identity)`.
- **`BundleStore`**: the storage interface, plain Promises (`currentBuildId`, `getBundle`, `replace`); `memoryBundleStore()` is an in-memory one.
- **Access:** an **identity** is who a caller is (`provider`, `id`, optional `name`), keyed like `github:12345` by `identityKeyOf`. `makeAccessPolicy` maps identities to levels, and `resolveLevel` gives a caller's level: the anonymous level without an identity, the listed level with one, or none.
- **`SignInProvider`**: the interface a sign-in implementation provides: an authorize URL, and turning a callback code into an identity.
- **`BundleReader`**: list, read, and search over one bundle.
- **Extension:** `ExtendHook` receives an `Extension` with `registerTool` and the `Caller` (level, bundle, identity).
- **Media:** `MediaOptions` (a `MediaStore` and an optional `token`) serve media at `MEDIA_PATH_PREFIX` (`/media/<sha256>`) and let `kemian media push` and `pull` use `MEDIA_STORE_PATH_PREFIX` (`/media-store/`). `MediaStore` is plain Promises (`missing`, `get` with an optional byte range, `put`, which refuses bytes that don't hash to the hash); `memoryMediaStore()` is an in-memory one. `LevelMedia` reads one bundle's media by hash. `publicUrl` sets the origin of media URLs, which defaults to each request's.
- **Editing:** `EditingOptions` (the `ProposalStore`, the `editors`, the `proposalsToken`, and `maxProposalsPerDay`) turn on the editing tools for editors whose level's bundle is marked `highest`. `ProposalStore` is the queue's interface, plain Promises (`add`, `list`, `acknowledge`, `countAdded`); `memoryProposalStore()` is an in-memory one.

## Editing Tools

| Tool            | Does                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `note`          | Queues a note, refusing `about` paths that aren't in the bundle                                           |
| `propose_edit`  | Queues exact replacements, refusing edits that don't apply to the file in the current bundle              |
| `list_stale`    | Lists files whose `reviewDue` has passed, most overdue first, leaving out files with a pending verdict    |
| `resolve_stale` | Queues a verdict: `current` (verified today), `outdated` (with edits), or `obsolete` (current build only) |

Editors also see `Build: <id>` when reading, and the guidance on the tools in the instructions. A proposal's ID is a hash of the identity, the proposal, and the client's optional `id`, so a retried call is refused as already proposed, while a different proposal that reuses an `id` is kept.

## Media

| Request                                    | Answer                                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `GET`/`HEAD /media/<sha256>`               | The bytes if the caller's level lists the hash, with ranges and `ETag`; 404 for any other hash, alike |
| `PUT /publish` with media not in the store | 409, naming the missing paths; 400 without a media store; the current build stays                     |
| `POST /media-store/missing`                | `{ missing }`: which of `{ sha256: [...] }` aren't stored; needs the media token                      |
| `PUT`/`GET /media-store/<sha256>`          | Stores bytes (refused unless they hash to the hash) or returns them; needs the media token            |

Anonymous responses are cacheable as `public, immutable`, signed-in ones as `private`. Every media response carries `nosniff` and a sandboxing CSP. Over MCP, `read` rewrites links to media into those URLs, `list` shows media in its own section instead of descriptions, and `view_media` returns an image as image content, or the description of anything else; it's offered only when the bundle lists media.

## Responses

| Situation                                      | `handleMcp` | `handlePublish` | `handleProposals` |
| ---------------------------------------------- | ----------- | --------------- | ----------------- |
| Identity without a level                       | 403         |                 |                   |
| Nothing published, or nothing for the level    | 503 or 403  |                 |                   |
| Wrong method                                   |             | 405             | 405               |
| No token configured                            |             | 403             | 403               |
| Wrong token                                    |             | 401             | 401               |
| Not JSON, invalid, or another protocol version |             | 400             | 400               |
| Store failure                                  | 500         | 500             | 500               |

`handleProposals` answers `GET …/proposals` with `{ protocol: 1, proposals }`, oldest first, and `POST …/proposals/acknowledge` with `{ ids }` by dropping those proposals.

A file the caller's level can't see reads as "Not found.", exactly like a missing one.

## Files

| File                       | Contents                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------- |
| `kemian.ts`                | `createKemian`: the MCP, publish, and proposals handlers, and the reader cache     |
| `mcp-server.ts`            | `buildMcpServer`: instructions, the `list`, `read`, and `search` tools, extensions |
| `mcp-tool.ts`              | Helpers for tool schemas and results, internal                                     |
| `editing.ts`               | `EditingOptions` and `EditorContext`                                               |
| `editing-tools.ts`         | The four editing tools and their guidance, internal                                |
| `media-store.ts`           | The `MediaStore` interface, `MediaOptions`, `fromMediaStore`, and the media paths  |
| `media-store.memory.ts`    | `memoryMediaStore`                                                                 |
| `level-media.ts`           | `LevelMedia`: one bundle's media, read from the store by hash                      |
| `media-handlers.ts`        | Serving `/media/` and `/media-store/`, internal                                    |
| `media-links.ts`           | `rewriteMediaLinks`: links to media into URLs, internal                            |
| `media-tool.ts`            | `view_media` and media metadata formatting, internal                               |
| `proposal-store.ts`        | The `ProposalStore` interface, `fromProposalStore`, and `dayOf`                    |
| `proposal-store.memory.ts` | `memoryProposalStore`                                                              |
| `bundle-reader.ts`         | `BundleReader` and `normalizePath`                                                 |
| `access.ts`                | `Identity`, `AccessPolicy`, `makeAccessPolicy`, `resolveLevel`                     |
| `bundle-store.ts`          | The `BundleStore` interface and `fromStore`                                        |
| `bundle-store.memory.ts`   | `memoryBundleStore`                                                                |
| `sign-in.ts`               | The `SignInProvider` interface                                                     |

## Status

**stable**, except media and editing. Media is **working:** tested with the official MCP client and in the demo's end-to-end tests, not yet deployed. Editing is **working:** tested with the official MCP client and in the demo's end-to-end tests, and deployed on the demo, not yet tried from Claude web or mobile. The rest is tested with the official MCP client, including 2025-era clients, and with Claude web and Claude Code against the deployed demo.

Known gaps:

- Tool results are plain text, with no structured content, except `view_media`'s image.
- `view_media` doesn't downscale images; it shows only those up to 3.75 MB.
- Media links are rewritten only in `read` and `view_media`, not in search snippets.
- The reader cache holds a fixed 16 readers per Worker instance.
- The daily proposal limit and the retry check read, then write, so simultaneous calls can slip past them.
- `list_stale` dates come from the last publish, so a verdict hides its file only until the pull acknowledges it.
