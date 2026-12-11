# Kemian Design

The decisions behind Kemian and their reasons, from 2026-10-20 on. It records only what is decided; progress, next steps, and open questions are in [roadmap.md](roadmap.md).

## Problem

People keep their knowledge in a folder of Markdown files and want AI tools to work from it, but some of it is for anyone and some only for themselves. Today the choice is sharing all of it or none of it. Kemian lets one source folder serve both: private content is marked inline, a separate redacted bundle is built for each audience, and each bundle is served over MCP to whichever AI client holds the matching credential. The public bundle never contains private content, so a public chatbot or a stranger's agent can't leak what it was never given.

The name is 刻面 (_kèmiàn_), the gemology term for "facet": one body of knowledge, a different face for each viewer.

## Principles

- **Make things work first.** The MVP ships as one package deployed to Cloudflare; the structure is refined once it runs.
- **Configurable, not opinionated.** Levels, paths, frontmatter, instructions, and per-level filtering come from configuration and hooks, not hard-coded conventions.
- **Privacy can't be configured off.** Hooks can only leave content out; nothing makes a bundle contain more than the markup allows.

## Concepts

- **Content repo:** a user's folder of Markdown, usually a Git repo. Not part of Kemian.
- **Level:** a named access level, such as `public` or `private`. Configuration declares levels as an ordered list, lowest first; each level sees everything the levels below it see. No name is special in the code.
- **Bundle:** a JSON document with everything one level may see, already redacted.
- **Media:** a binary file in the content repo, such as a screenshot or a video, described by a Markdown file beside it. Its bytes are stored by hash and served only to the levels that see its description.
- **Bundle set:** the bundles of every level from one build, published and replaced together.
- **Identity:** who a caller is, established by an auth provider (e.g. a GitHub user). Configuration maps identities to levels.

## Example Deployment

The first deployment is the author's personal knowledge base:

| Audience              | Client                                         | Level     |
| --------------------- | ---------------------------------------------- | --------- |
| Employers             | Chat widget on the author's portfolio          | `public`  |
| Employers' own agents | Their Claude, ChatGPT, etc., given the MCP URL | `public`  |
| The author            | Claude web, desktop, mobile                    | `private` |

## Package

For the MVP, everything ships in one package, `@kemian/server`, organized into modules. Each module has its own subpath export, so it can become a package later without changing callers.

| Module       | Export                      | Responsibility                                                                                                                                                                      | Later package               |
| ------------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `protocol`   | `@kemian/server/protocol`   | The bundle schema, its types, the version check, and the generated JSON Schema. The contract every other module depends on.                                                         | `@kemian/protocol`          |
| `search`     | `@kemian/server/search`     | The search index: built ahead of time by the bundler and loaded by the server.                                                                                                      | `@kemian/search`            |
| `bundler`    | `@kemian/server/bundler`    | Parses the privacy markup and builds a bundle set from a folder of Markdown. Ships the `kemian` CLI (`build`, `check`, `publish`, `media`, `proposals`). Runs on Node.              | `@kemian/bundler-markdown`  |
| `core`       | `@kemian/server/core`       | Platform-neutral logic on web-standard `Request` and `Response`: the `BundleStore` interface, publishing, level resolution, search, and the MCP tools. No platform or service APIs. | `@kemian/core`              |
| `cloudflare` | `@kemian/server/cloudflare` | Wires core into a Cloudflare Worker: routes, the MCP handler, the OAuth provider, and a `BundleStore` on R2.                                                                        | `@kemian/server-cloudflare` |
| `github`     | `@kemian/server/github`     | GitHub sign-in: a `SignInProvider` that turns a GitHub login into an identity like `github:12345`.                                                                                  | `@kemian/auth-github`       |

Module rules, enforced by Oxlint:

- `protocol` imports no other module. `search` imports only `protocol`. `bundler` and `core` import `protocol` and `search`. `cloudflare` and `github` import `core` and `protocol`. Nothing imports `cloudflare` or `github`; a deployment passes `githubSignIn(…)` to the Worker as a `SignInProvider`.
- Modules import each other only through their `index.ts`.
- Service-specific code lives in its own module behind an interface defined in `core`.

Also in the repo:

- **`apps/demo`:** a private Worker that serves the fixture knowledge base. It becomes the [template](#template).
- **`fixtures/knowledge-base`:** an invented knowledge base used by tests and the demo.

### Effect

The implementation uses [Effect](https://effect.website) v4: typed errors for every failure path, Effect Schema for the protocol and the bundler's configuration, `effect/cli` for the CLI, and Effect's platform services for the bundler's file access.

- **The public API is plain TypeScript.** Deployers configure Kemian with plain objects and functions returning Promises, and never need to write Effect.
- **The extension API is Kemian's own** (see [Extension](#extension)), so the MCP library underneath can change without affecting deployers.
- **MCP goes through the official SDK.** Effect's `McpServer` serves Workers only with the sessionless 2026-07-28 revision, while clients such as Claude web negotiate 2025-era versions, so the MCP layer uses `@modelcontextprotocol/server` v2 instead (see [MCP server](#mcp-server)).
- **`effect` is pinned to an exact version.** The HTTP router, HTTP API, CLI, and AI modules are marked unstable in 4.0.

## Bundle Contract

- The server knows nothing about a content repo's layout, frontmatter, or markup. It only reads bundles.
- Redaction happens in the bundler, before the server sees content. A server bug can expose at most the bundle the caller's level maps to.
- Bundles hold content, plus an optional search index built from that bundle's own files.
- `instructions` carry the guidance for that level, so every client gets the same guidance.

Protocol version 1:

```ts
interface Bundle {
  protocol: 1;
  level: string;
  highest?: boolean; // true only in the highest level's bundle
  build: { id: string; createdAt: string; source?: string }; // source: e.g. a commit SHA
  instructions?: string;
  search?: { format: string; data: unknown }; // prebuilt search index of this bundle's files
  folders: { path: string; summary?: string }[]; // '' is the root
  files: {
    path: string; // POSIX, relative, unique, no leading '/', no '..'
    visibility?: string; // the file's level when it's above the lowest; omitted in the lowest level's bundle
    title?: string;
    summary?: string;
    updated?: string; // YYYY-MM-DD
    verified?: string; // YYYY-MM-DD, when the file was last confirmed true
    reviewDue?: string; // YYYY-MM-DD, only in the highest level's bundle
    url?: string;
    meta?: Record<string, JsonValue>; // allowlisted frontmatter only
    content: string; // Markdown without frontmatter, redacted for this level
  }[];
  media?: {
    // media files this level may see; omitted when there are none
    path: string; // the media file's path; its description is the file at `${path}.md` in this bundle
    sha256: string; // lowercase hex digest of the bytes, which the server serves them by
    type: string; // MIME type, e.g. image/png
    size: number; // bytes
    alt: string; // the description's summary, redacted for this level
    created?: string; // YYYY-MM-DD
    credit?: string; // redacted for this level
    license?: string; // redacted for this level
  }[];
}

interface BundleSet {
  // what `kemian publish` sends; replaces all levels together
  protocol: 1;
  build: Bundle['build'];
  bundles: Bundle[]; // levels are unique, and every bundle's build.id matches
}
```

- **Media is an optional field** (decided 2026-12-11), so it keeps protocol version 1: a server that doesn't know it drops it and serves the bundle without media, and links to media stay relative. The decoder checks that every media file's description is in the same bundle, so a bundle can't list media whose description it doesn't also hold.
- **Level names** are lowercase letters, digits, and hyphens, starting with a letter (`^[a-z][a-z0-9-]*$`), so they're safe in URLs and as tag names.
- **Compatibility:** adding an optional field keeps the protocol version; any other change increments it. Readers drop fields they don't know. The server rejects a protocol version it doesn't support and keeps its current build.
- **The JSON Schema covers structure only.** Unique paths, unique levels, and matching build IDs can't be expressed in JSON Schema; the decoder checks them.
- **No transformations in protocol schemas.** Wire types are plain JSON, so the generated JSON Schema matches the wire format exactly. Conversions happen inside the code.
- **The search index ships in the bundle** (decided 2026-10-26). The bundler builds a MiniSearch index from each level's own redacted files, so it holds no term that level may not see. `format` names the engine and indexed fields; a reader that doesn't know the format, or can't load the data, builds its own index from the files, so other bundlers can leave it out. It roughly doubles a bundle's size. Measured in Node with 300 synthetic files, a cold first search (parsing, decoding, and loading) dropped from 121 ms to 21 ms, and from 36 ms to 13 ms at 100 files.
- **The generated JSON Schema is checked in.** CI fails when it changes unintentionally, so the contract only changes deliberately.

## Privacy Markup

The full spec is [privacy-markup.md](privacy-markup.md). In short:

- **Files and folders:** frontmatter `visibility: <level>` names the lowest level that may see a file. A folder's `README.md` sets the default for the folder, and the root defaults to the highest level.
- **Blocks and inline spans:** a tag named after a level, e.g. `<private>…</private>`, marks content visible to that level and above, with optional `alt` and `reason` attributes. The author's existing markup keeps working, and a new level adds a new tag. Tags match in any case. No nesting.
- **Higher levels keep the tags** around content they may see, so agents at those levels know what is restricted. Configuration can turn this off.
- **Below the highest level,** HTML comments are removed. Frontmatter is never part of `content`; only the summary, title, update date, and allowlisted keys reach a bundle.
- **Fails closed:** a file with malformed markup, frontmatter, or visibility, an unclosed HTML comment or code fence, or a link to something its level can't see is left out of every bundle below the highest level, and `kemian check` reports it. `kemian publish` refuses to publish a build with errors, so the exclusion is a second layer.
- **Links follow bundles, not just visibility:** a link to a file the `filter` hook leaves out of the linking level is an error, like a link up, because the filter withholds that file from the level and the link would still name it. A link to a file the configuration excludes is only a warning: it's dead at every level alike, and excluded folders are usually raw material, not secrets.

The bundler started from the author's `export-public.mjs`: its line-based parser is kept, generalized to any number of levels, and its fail-open holes are fixed (tag case, HTML comments, frontmatter, unclosed fences, reference-style and HTML links).

## Configuration

Content repo, `kemian.config.ts` (loaded with Node's built-in TypeScript support; `KemianConfig` in the `bundler` module documents every option):

```ts
export default defineConfig({
  levels: ['public', 'private'], // lowest first; the root defaults to the highest
  exclude: ['sources/**', '!sources/README.md'],
  frontmatter: { keep: ['status'] },
  filter: ({ level, frontmatter }) => level !== 'public' || frontmatter['status'] !== 'draft',
  instructions: { public: 'meta/public-instructions.md', private: 'AGENTS.md' },
  url: ({ path }) => `https://example.com/${path}`,
  review: { intervals: { evolving: 30, stable: 180 } }, // days until a file of each status is due for review
  proposals: { notes: 'inbox' }, // where `kemian proposals pull` puts new notes
  media: { types: { heic: 'image/heic' }, maxSize: 25 * 1024 * 1024 }, // extra media types; size that warns
});
```

- `searchIndex: false` leaves the prebuilt index out of bundles.
- Hooks can only leave content out: `filter` drops files from a level, and a hook that throws or returns anything but `true` drops the file too.
- `.gitignore` files inside the knowledge base are honored, so build output such as `dist/` needs no `exclude`. Parent folders' `.gitignore` files and Git's global excludes aren't read, so a build doesn't depend on where the folder sits or on the machine.
- The CLI is `kemian check`, `kemian build` (to `dist/kemian/bundle-set.json`), `kemian publish` (to a server's `/publish`, with the token from `KEMIAN_PUBLISH_TOKEN`), `kemian media push` and `pull` (see [Media](#media)), and `kemian proposals pull` (see [Editing](#editing)); each exits with code 1 when there are errors.

Worker (`apps/demo` is a complete example):

```ts
export default kemian((env: Env) => ({
  store: r2BundleStore(env.BUNDLES),
  anonymous: 'public', // or false to require login
  levels: { private: ['github:12345'] }, // identities per level
  publishToken: env.KEMIAN_PUBLISH_TOKEN,
  signIn: githubSignIn({ clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }),
  editing: {
    proposals: r2ProposalStore(env.BUNDLES),
    editors: ['github:12345'],
    proposalsToken: env.KEMIAN_PROPOSALS_TOKEN,
  },
  media: { store: r2MediaStore(env.BUNDLES), token: env.KEMIAN_MEDIA_TOKEN },
  extend({ registerTool }, { level, bundle, identity }) {},
  fallback: (request, env, ctx) => new Response('…'),
}));
```

- Options are built once per Worker environment, so reader and search caches survive across requests in a Worker instance.
- Routes: `/mcp` (with permissive CORS, since access is decided by bearer tokens, not cookies), `/media/<sha256>` and `/media-store/…` when media is configured (see [Media](#media)), `/publish`, `/proposals` and `/proposals/acknowledge` when editing is configured, the OAuth endpoints when sign-in is configured (`/authorize`, `/callback`, `/token`, `/register`, `/.well-known/…`), and everything else to `fallback` (404 by default).

## Pipeline

```
content repo ── kemian build ──▶ bundle set ── kemian publish ──▶ PUT /publish ──▶ BundleStore (R2) ──▶ MCP tools
```

- **Bundling runs in CI**, not on the server: markup errors fail the build where the author sees them, and serverless CPU limits (e.g. Workers' free tier) may not fit bundling a whole repo.
- **The content repo pushes.** Its CI runs `kemian publish`, which sends the bundle set to the Worker's `PUT /publish` with a bearer token. A leaked token lets someone replace the content, but not read it.
- **`/publish` validates against the protocol and replaces all levels together.** If validation fails, the current build stays, so a broken build never takes the server down.
- **The `BundleStore` is on R2.** It writes a build's bundles under the build's ID, then switches a pointer to it; R2 is strongly consistent, so readers see one build or the other, never a mix. It keeps the previous build for readers still on it and deletes older ones. KV holds only OAuth tokens (M2).
- **Credentials:** the content repo holds the publish token, and the proposals token when editing is on. The author holds the media token, which CI doesn't need. The server holds no GitHub credentials.

## MCP Server

- One `/mcp` endpoint. Tools are named by action:
  - `list(path)`: a folder's entries with their summaries.
  - `read(paths)`: one or more files per call, to cut round trips.
  - `search(query)`: keyword search over the caller's bundle, with the bundle's prebuilt MiniSearch index, or one built on the first search when the bundle has none. The index is cached per Worker instance and build.
  - `view_media(path)`: an image as MCP image content, or a description of any other media; offered only when the caller's bundle lists media (see [Media](#media)).
- **Search matches numbers exactly** (decided 2026-11-14). A comma or period between digits stays in the term, so `110,000` is one term, and terms with digits get no prefix or typo matching. Typo matching also skips words under 4 letters. Loose matching of short terms made a search for `110,000` return files containing only `000` or `10`.
- **Clients:** Claude (web and Code) is tested against the deployed demo, and ChatGPT will be supported too (decided 2026-11-14).
- **The credential decides the level.** No token resolves to the configured anonymous level (`public` by default, or none to require login). A token resolves to an identity, and configuration maps it to a level. A caller with no matching level sees nothing. The level is resolved on every request, so configuration changes apply immediately.
- **`/mcp?access=<level>` triggers a login.** Clients like Claude web only start OAuth after a 401, and an endpoint that accepts anonymous requests never sends one. The argument only makes the server demand a login; the token alone decides what a request sees.
- **Read-only for everyone but editors**, who also get the [editing tools](#editing).
- **Instructions:** the bundle's `instructions` go into the MCP initialize response and state the access level explicitly. Because not every client shows server instructions to the model, they're also returned from `list("/")`.
- **Implementation:** `core` builds a fresh MCP server for every request with the caller's bundle and instructions, and serves it with the MCP SDK v2's `createMcpHandler`. That serves 2025-era clients statelessly and the 2026-07-28 revision per request, so nothing depends on sessions surviving between requests or Worker instances. Tool inputs are Effect schemas passed to the SDK as Standard Schema.
- **Responses:** a caller whose identity maps to no level gets 403; before the first publish, every caller gets 503. A file the caller's level can't see reads as "Not found.", exactly like a missing one.
- **`BundleStore` is a plain Promise interface** (`currentBuildId`, `getBundle`, `replace`), so deployments can bring their own storage without Effect. Readers and search indexes are cached per Worker instance, keyed by build and level.

### Sign-in

- **The Worker is its own OAuth authorization server**, built on the Workers OAuth Provider, with tokens and grants in a KV namespace bound as `OAUTH_KV`. Clients register dynamically at `/register`. Client ID Metadata Documents are off, since they need the `global_fetch_strictly_public` compatibility flag, which would also block requests to local test servers.
- **The protected resource is the whole origin** (decided 2026-12-11), so one token covers `/mcp` and `/media/`. The OAuth provider protects only its resource's path and the paths below it, and binds each token to the resource. Tokens issued while the resource was `/mcp` are refused, so clients sign in again once. A client that sends the resource the metadata advertises, as the MCP SDK does, gets the origin; one that sends the MCP URL itself is refused with `invalid_target`, since the provider covers query variants of a resource, not paths below it.
- **Anonymous requests skip it.** A request to `/mcp` without a token goes straight to the anonymous level. A request with a token, with `?access=<level>`, or to a Worker with `anonymous: false` goes through the OAuth server, which answers 401 with the resource metadata to start sign-in.
- **Consent comes first.** `/authorize` shows which client is asking and where the token will go, then hands the browser to the sign-in provider. The library's helpers bind the consent page and the provider's `state` to the browser, so a forged page or a stolen code is refused. This guards against the MCP confused-deputy problem, since every client signs in through the same OAuth app.
- **Identities without a level are refused at sign-in** with `access_denied`, so strangers never get a token. Since the level is resolved on every request, a token whose identity later loses its level gets 403.
- **GitHub sign-in** uses PKCE and identifies users by numeric ID, which survives renames. Grants are stored per user as `github.12345`, since the provider reserves `:`.

### Extension

A deployment's Worker imports Kemian as one feature and can add its own:

- **Custom tools** through an `extend` hook. The hook receives a `registerTool({ name, description, input, handler })` function, where `input` is a [Standard Schema](https://standardschema.dev) that also implements Standard JSON Schema (zod 4, Valibot, ArkType, or Effect via `Schema.toStandardJSONSchemaV1`), and `handler` returns text or an MCP tool result. It also receives the caller's resolved level, bundle, and identity, never the store, so custom code can't read another level's bundle by accident.
- **Custom routes** through a `fallback` handler for requests that aren't MCP, OAuth, or publishing (e.g. a `/chat` route).

## Editing

Agents can write back (decided 2026-11-14): capture findings while chatting, and quiz the author daily on facts that may be stale. Only clients without a checkout of the content repo need this: Claude web and mobile, and scheduled personal agents. A coding agent with a checkout edits the files and opens pull requests itself.

### The Server Only Queues Proposals

```
agent ─▶ editing tool ─▶ proposal queue (R2) ◀── content repo CI: kemian proposals pull
                                                   ├─ applies each proposal on its own branch and opens a PR
                                                   └─ posts kemian check and a per-level diff on the PR
merge ─▶ kemian publish ─▶ bundles
```

- **The server never writes to the knowledge base.** It holds only redacted bundles, so it can't edit the source, and an edit to a bundle would be overwritten by the next publish. Editing tools append proposals to a queue instead.
- **The content repo pulls.** A scheduled CI job runs `kemian proposals pull`, which applies each proposal to the current source on its own branch and opens a pull request with the job's built-in `GITHUB_TOKEN`. The server still holds no GitHub credentials, so a stolen token or an injected agent can add proposals but can't change what anyone reads. Proposals appear at the next pull, which is soon enough for notes and quizzes.
- **The pull job authenticates with its own proposals token** (decided 2026-11-14), not the publish token. Proposals hold highest-level content, and the publish token was chosen to replace content without reading it; sharing it would let a leaked publish token read the queue. The proposals token can only list and acknowledge proposals.
- **Edits go through the same checks as everything else.** The pull job reviews each proposal before opening its pull request: it runs the bundler on the source before and after, lists the new problems, and posts what each level below the highest gains or loses. An edit that adds, removes, or moves a level tag or an HTML comment, or changes `visibility`, fails the check, so merging it takes the author's deliberate override, and so does any change after which a lower level sees a file it didn't, e.g. archiving a draft that the `filter` hid. Moves are caught from the edit itself: an `old` or `new` snippet that contains a tag, since content moved across a tag leaves the tags unchanged. Tags are compared both as written and as the parser reads them, so restricted content an edit turns into code, which the parser treats as literal text, fails too.
- **The check is a commit status** (`kemian/check`) that the pull job posts, plus the review in the pull request's body. Pull requests opened with `GITHUB_TOKEN` don't trigger the content repo's own workflows, so the job can't rely on them. Requiring the status in a branch rule would also block the author's own pushes, which never get it, so a failed check marks the pull request instead of blocking it.
- **Nothing merges without review**, except a `current` verdict from `resolve_stale`, which only sets a date and changes no content.
- **`current` verdicts are committed straight to the default branch** (decided 2026-11-14), all of a run's verdicts in one commit, fast-forwarded from the commit the job checked out. A pull request set to merge itself would need the repository's auto-merge setting and a required check, and pull requests from `GITHUB_TOKEN` trigger no checks. When GitHub refuses the commit, e.g. on a protected branch, or the review flags anything, the verdicts become a pull request instead.
- **A proposal that no longer applies becomes a note** (decided 2026-11-14): a pull request adding a note that names the proposal, why it conflicted, and its edits, so the finding still reaches the author in the same review queue. It needs no permission beyond pull requests, unlike issues, and nothing is lost. A `current` verdict that can't be applied, on a file that's gone or with malformed frontmatter, is only reported in the job's summary, since a note about it would be noise.
- **One failure doesn't stall the queue.** A proposal GitHub refuses stays queued for the next run while the rest go ahead, and the job fails so the author notices; a stored proposal that can't be read is logged and skipped.
- **The queue lives in R2** beside the bundles, which hold content of the same sensitivity, so it needs no new binding or trust boundary.

### Tools

| Tool            | Input                                                                    | Proposes                                                                        |
| --------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `note`          | `title`, `body`, optional `about` (paths) and `sources`                  | A new file under the configured notes folder, e.g. `inbox/2026-11-14-<slug>.md` |
| `propose_edit`  | `path`, `build` (the build ID it read), `edits` (`old`, `new`), `reason` | Exact replacements in one file                                                  |
| `list_stale`    | `limit`, optional `folder`                                               | Nothing: lists files due for review, most overdue first                         |
| `resolve_stale` | `path`, `build`, `verdict`, optional `edits` and `note`                  | Depends on the verdict, below                                                   |

- **Names are actions,** like `list`, `read`, and `search`.
- **Editors see the build ID** when they read a file, to pass back with proposals that touch it.
- **Edits are checked when proposed:** the server applies them to the file in the current bundle and refuses edits that don't apply, so the agent can re-read and retry while the author is still in the conversation.
- **`note` is the default way to write.** Most findings belong in the inbox for the author to sort, not in curated files. A note never conflicts, since each gets a new path.
- **`propose_edit` matches snippets, not line numbers.** When the proposal is applied, each `old` must occur exactly once in the current source; otherwise the proposal is marked conflicted, never forced or fuzzily merged. Snippets the agent saw almost always occur in the source, because the highest level's bundle keeps the body's tags and comments. The exceptions are tags of the lowest level, which bundles never keep, and every tag under `markers: 'strip'`; edits spanning those conflict and become notes, never a wrong edit.
- **`list_stale` ranks by data the bundle already has:** each file's `verified` date (a frontmatter key copied through like `updated`), else its `updated` date, against a review interval per `status`, e.g. 30 days for `evolving` and 180 for `stable`. Kemian doesn't model individual claims: the agent reads the stale files, picks what to ask, and records the answers with `resolve_stale`.
- **Review intervals live in `kemian.config.ts`, and the bundler ships each file's due date** (decided 2026-11-14) as `reviewDue`, only in the highest level's bundle. Statuses are the content repo's own vocabulary, and the server knows nothing about frontmatter, so the bundler applies the intervals; a file of a status without an interval is never due, and one with no date is due from its build. Files with a pending verdict are left out, so an agent doesn't ask twice before the next pull.

`resolve_stale` takes one of three verdicts:

| Verdict    | Proposes                                                                                           | Review                        |
| ---------- | -------------------------------------------------------------------------------------------------- | ----------------------------- |
| `current`  | Setting `verified` to today; applying it keeps the later date, so verdicts apply in any order      | Merged without review         |
| `outdated` | The given `edits`, as `propose_edit` would                                                         | Pull request                  |
| `obsolete` | Deleting the file if it's in the notes folder, else setting `status: archived` (both configurable) | Pull request, never automatic |

- **There's no delete tool.** Retiring a file is one answer to "is this still true?", not an action of its own, and a standalone delete is the easiest tool for injected text to abuse. Only notes, which are meant to be temporary, are ever deleted; curated files are archived, so nothing linking to them breaks, and Git keeps both.
- **`obsolete` is tied to the file the agent read.** If the file changed since that build, the proposal is conflicted, so a note extended in the meantime isn't deleted on the strength of its old version.

### Access & Limits

- **Only editors see the editing tools:** identities on a configured `editors` list, who must also resolve to the highest level. Lower levels read redacted content, so their edits would destroy what they can't see; anonymous callers never write. The server knows a bundle is the highest from its `highest` field, since levels are ordered only in the bundler's configuration; a bundle without it gets no editing tools.
- **New content starts at the highest level.** A note always gets `visibility: <highest>`; only the author lowers it, in review.
- **Everything an agent writes is untrusted,** since the conversation may have read injected text. Proposals are capped in size (20,000 characters per text, 20 edits), rate-limited per identity per day (50 by default), and confined to configured paths: notes only in the notes folder, and edits only to the body of a file in the highest level's bundle, never its frontmatter. Each carries an ID derived from the identity, the proposal, and an optional client-supplied ID, so a retried call doesn't duplicate it, and a different proposal that reuses a client ID isn't mistaken for a retry.

### Where It Lives

- **`protocol`:** the `Proposal` schema, and the meaning of its edits (`applyTextEdits`) and content hashes, shared by the server and the CLI.
- **`core`:** the four tools, a `ProposalStore` interface beside `BundleStore`, and the handler behind `/proposals`.
- **`cloudflare`:** a `ProposalStore` on R2, and the `/proposals` routes for the CI job to read and acknowledge proposals, never through sign-in.
- **`bundler`:** `kemian proposals pull`, talking to GitHub's REST API directly, so the job needs no Git credentials or local commits.

## Media

Content repos can hold images, videos, and other binary files (decided 2026-12-11), so that sites built from a knowledge base can embed screenshots and demos, and agents know what each shows. The bytes stay out of Git, and each file gets a level of its own by the same rules as text, since an image can't be partly redacted.

### Description Files

- **Every media file has a Markdown file named after it beside it:** `checkout.png` is described by `checkout.png.md`. A file is media when its extension is in the built-in table (common image, video, and audio types, and PDF) or in `media.types`; text types aren't allowed, since text belongs in Markdown. The body is ordinary content: searchable, readable, and redacted like any other file.
- **Frontmatter:** `summary` (required, the alt text), `created` (required, a `YYYY-MM-DD` date), `visibility`, `sha256` and `size` (written by `kemian media push`), `credit` and `license` (a convention for media the author didn't make; Kemian can't tell who made a file), and anything else, which reaches bundles only through `frontmatter.keep` like any key. `status` doesn't apply; `updated` still dates the description.
- **The capture date is `created`,** not `captured`: it also fits diagrams and exports that were made rather than captured. The key is configurable as `frontmatter.created`.
- **Folder defaults live under a `media:` mapping** in a folder's `README.md`, e.g. `media: { created: 2026-10-12, license: CC-BY-4.0, visibility: private }`, and each key comes from the nearest folder that sets it. They're namespaced because a README's top-level keys already describe the README itself: its `summary` is the folder's, and a top-level `created` or `source` would be ambiguous. `summary`, `title`, `sha256`, and `size` are per file and ignored as defaults, with a warning. A media default `visibility` applies to descriptions only, after their own `visibility` and before the folder's level. A `media:` that isn't a mapping, an invalid level in it, or unreadable README frontmatter is an error, and makes descriptions below it default to the highest level.
- **Image dimensions aren't recorded.** Reading them needs a parser per format; a description can carry `width` and `height` through `frontmatter.keep` when a site needs them.

### One Privacy Rule

- **Media follows its description.** A level gets a media file exactly when its bundle gets the description file: the same visibility, the same `filter` hook, the same exclusions (a glob that excludes either file excludes both), and the same treatment of errors. Media without a description is served to no level.
- **Media is listed only when nothing is in doubt:** the description has no errors, and its hash is certain. A description without its file and without `sha256`, a file whose bytes don't match `sha256` or `size`, a malformed `sha256`, or a missing `summary` or `created` is an error, so the media is left out of every bundle, the highest included, and `kemian publish` refuses the build.
- **Links are plain Markdown,** relative to the file containing them, e.g. `![Checkout](media/checkout.png)`. A link inside `<private>` is hidden like any content, and `alt="…"` can substitute a public file. A link to media is checked as a link to its description: a link from content a level sees to media it can't see is an error, and so is a link to media without a description. A link to excluded media is a warning, like a link to an excluded file.
- **Warnings:** a media file without a description, a description nothing links to, a file over `media.maxSize` (25 MB by default), and a description whose file has an unknown extension.
- **Lower levels' `alt`, `credit`, and `license` come from their redacted description**, rendered like titles and summaries, so they can use inline spans.

### Bytes Out of Git

- **Locally, media sits at its path,** and the content repo's own `.gitignore` keeps it out of Git, e.g. `*.png` and `*.mp4`. Kemian documents this and doesn't manage it.
- **The bundler reads an ignored media file when its description isn't ignored,** an exception to honoring `.gitignore`: ignoring is how bytes stay out of Git, and the description is what says the file belongs to the knowledge base. Ignored folders are still skipped whole.
- **The description is the pointer.** CI builds from `sha256` and `size` without the bytes. Where the file is present, the bundler hashes it and checks it against them, and serves an unpushed file's local hash with a warning.

### Storage & Transfer

- **Bytes are stored once by hash** in a `MediaStore`, shared by every level and build: on R2, at `media/sha256/<hash>` in the bundles' bucket. R2 checks each upload against the hash and refuses bytes that don't match. Files are never deleted, since an older build, or a re-capture reverted later, may list them again.
- **`kemian media push`** hashes every described file present locally (skipping excluded descriptions), asks the server which hashes it lacks, uploads those, and only then writes `sha256` and `size` into each description, so a description never names bytes the server lacks. It edits frontmatter with the YAML library's document model, as proposals do, so comments and the order of keys survive.
- **`kemian media pull`** downloads the files missing locally whose descriptions record a `sha256`, checks each against it, and writes it atomically. A file present locally is left alone, even if it differs.
- **Both use their own media token** (`KEMIAN_MEDIA_TOKEN`), against `POST /media-store/missing`, `PUT /media-store/<sha256>`, and `GET /media-store/<sha256>`. The publish token was chosen to replace content without reading it, and `pull` reads every level's media, so it can't share that token. Push and pull run where the bytes are, on the author's machine, so CI never needs the media token.
- **`/publish` refuses a bundle set whose media isn't stored,** answering 409 with the missing paths, and keeps the current build; a server without a media store refuses any bundle set with media. So `kemian publish` needs neither the bytes nor the media token, and no build can list bytes the server can't serve.

### Serving

- **`GET /media/<sha256>`** serves bytes by hash, only when the caller's level's bundle lists the hash. An unknown hash and a hash the level can't see both answer the same 404. The level is resolved as for MCP: no token is the anonymous level, and a token goes through the OAuth server, which accepts the same tokens as for `/mcp` (see [Sign-in](#sign-in)).
- **The Worker checks access on every request, and nothing caches in front of that check** (a change from the original plan). The URL names only the hash, and the same bytes can be public in one build and private in the next; whether a hash is served depends on the current build's bundles, not on the URL. An edge cache keyed by URL that answers before the Worker runs would keep serving a file to anonymous callers after the author makes it private, or removes it, until the entry expired; with `immutable`, that's a year. Purging on every publish would need the Cloudflare API, a zone, and a token the Worker doesn't have, and a missed purge would leak. Caching the bytes inside the Worker, behind the check, is safe but saves only R2 reads, which are cheap and fast. So the Worker answers every request itself: it resolves the level, reads the cached bundle reader, and streams from R2.
- **Downstream caches still help.** Anonymous responses are `public, max-age=31536000, immutable` with the hash as `ETag`, since bytes never change under a hash, so browsers and any proxy in front of a site keep them; signed-in responses are `private`. Making public media private doesn't recall copies already held there, as with any published content, so treat publishing media as publishing it.
- **Ranges, revalidation, and safety:** single byte ranges (206 and 416) for video seeking, the hash as `ETag` with 304s, `nosniff`, and a sandboxing `Content-Security-Policy`, since an SVG could carry script onto the server's origin, where the consent page lives.

### MCP

- **`read`** rewrites links to media the caller's level sees into absolute URLs, from `publicUrl` or the request's origin, and reading a media path reads its description with the media's metadata.
- **`search`** indexes descriptions like any file. **`list`** shows a folder's media in its own section, by the media's path, instead of listing descriptions as documents.
- **`view_media`** returns an image (PNG, JPEG, GIF, or WebP) as MCP image content, with its description. Other types, and images over 3.75 MB (5 MB once base64-encoded, the limit clients such as Claude accept), get the description and metadata only. **Images aren't downscaled** (a change from the original plan): decoding an image in a Worker needs a WebAssembly codec and far more than the free tier's 10 ms of CPU, or a paid image service, and clients downscale images themselves.

### Where It Lives

- **`protocol`:** `BundleMedia`, the hash and MIME type schemas, and `mediaDescriptionPathOf`, the `<path>.md` rule.
- **`bundler`:** the media type table, description checks and folder defaults, media links in the link check, and `kemian media push` and `pull`.
- **`core`:** a `MediaStore` interface beside `BundleStore`, `LevelMedia` (one level's media, read by hash), the serving and transfer handlers, and `view_media`.
- **`cloudflare`:** a `MediaStore` on R2, and the routes.

Out of scope: resizing, format conversion, posters generated from videos, and any other derived files. A video's poster is a separate image with its own description, linked from the video's.

## Chat Backend

A backend for an "ask about me" widget on a website. The widget only renders streamed responses and holds no secrets or logic.

- **Model-agnostic:** the backend is its own MCP client running its own loop, using the Vercel AI SDK (`createMCPClient` from `@ai-sdk/mcp`), so deployers can compare models from different providers. Not Anthropic's MCP connector, which ties the chat to Claude. The example deployment starts with Claude Haiku 5.5.
- **Anonymous only:** the backend connects to the MCP server with no credential. Even a fully jailbroken model can't reach private content.
- **Grounded answers:** answers come only from tool results, with a link to the source page, and "that's not in my profile" otherwise. A wrong claim shown to an employer does more damage than a refusal.
- **Defenses against cost and abuse:** a monthly spend limit at the model provider, per-IP rate limiting, a bot check on the widget (e.g. Cloudflare Turnstile), a cap on turns per conversation, prompt caching of the system prompt and tool definitions, and a system prompt scoped to the deployment's subject.
- **Transcript logging** as an option, with a notice in the widget.

## Template

A ready-to-deploy starter project: a ~20-line Worker entry, a Wrangler config declaring the storage it needs, and a README. Deployers copy it once and own it; the logic stays in the package they update with `npm update`.

- A [Deploy to Cloudflare button](https://developers.cloudflare.com/workers/configuration/deploy-button/) in the README copies the template into the user's GitHub, provisions the storage declared in the Wrangler config, and deploys.
- The button accepts a subdirectory, but the app must be fully self-contained there, so the template depends on the **published** `@kemian/server`. CI tests it against the workspace by overriding that version.
- Manual steps: create a GitHub OAuth app and set its secrets, set the publish token, add the deployer's GitHub ID to the level config, and add `kemian publish` to the content repo's CI.

## Tooling

| Concern         | Choice                                                         |
| --------------- | -------------------------------------------------------------- |
| Package manager | pnpm, pinned with `packageManager`                             |
| Runtime         | Node 24                                                        |
| Monorepo        | Nx: explicit targets, caching, and `affected`                  |
| Type checking   | TypeScript 7, patched by `@effect/tsgo` for Effect diagnostics |
| Lint            | Oxlint, type-aware                                             |
| Format          | Oxfmt                                                          |
| Tests           | Vitest 5 with `@effect/vitest`                                 |
| Library build   | tsdown for JavaScript, `tsc` for declarations                  |
| Worker          | Vite with `@cloudflare/vite-plugin`, deployed with Wrangler    |
| Git hooks       | lefthook                                                       |
| CI              | GitHub Actions                                                 |

- Vitest 5 rules out `@cloudflare/vitest-pool-workers`, which supports only Vitest 4. Modules are tested in Node with in-memory stores and the official MCP client; `apps/demo` runs end-to-end tests in local `workerd` through Wrangler's `createTestHarness`, publishing the fixture with the real CLI and reading it back over MCP.
- tsdown can't emit declarations with TypeScript 7, which has no JS API, so `tsc` emits them. For the same reason `nx release`, which needs `@nx/js`, isn't used: releases are a manual pnpm version-and-publish for now.
- Vite+ isn't used yet: its task runner duplicates Nx, and it pins tool versions the Cloudflare tooling doesn't support yet. It wraps the same tools, so switching later is cheap.
- **Agent instructions live in `AGENTS.md` files** (decided 2026-10-26), so they work in any coding agent: Codex, Cursor, Copilot, and Claude Code all read them, and most also read the ones in subdirectories. Beside each is a one-line `CLAUDE.md` that imports it, because Claude Code reads `AGENTS.md` only from v2.1.277 on, only where there's no `CLAUDE.md`, and loads a subdirectory's `AGENTS.md` on fewer triggers than its `CLAUDE.md`. Rules scoped to file patterns stay in `.claude/rules/`, since agents share no format for them: Claude Code and VS Code load them, and the root `AGENTS.md` lists them for other agents.

## Prior Art

Researched 2026-10-20 from search results and READMEs; the code wasn't read. Nothing found combines tiered access, inline privacy markup, and a generic bundle format.

Worth reading in depth (not done yet):

- [cloudflare-mcp-for-static-sites](https://glama.ai/mcp/servers/@lennyzeltser/cloudflare-mcp-for-static-sites): builds a search index ahead of time, uploads it to R2, and serves it from a Worker with Fuse.js. The closest to the bundle design.
- [Cloudflare's remote MCP server guide](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/) and its GitHub OAuth template (`remote-mcp-github-oauth`): the login wiring. Its README calls it a demo that needs more security work for production.
- [skywalklab/portfolio-mcp](https://github.com/skywalklab/portfolio-mcp): a portfolio MCP server that also backs a chatbot on the author's site.

Also relevant:

- Other portfolio MCP servers, all single-level with hand-written data: [aim-t/portfolio-mcp](https://glama.ai/mcp/servers/aim-t/portfolio-mcp), [ayush-s-tomar/portfolio-mcp-server](https://github.com/ayush-s-tomar/portfolio-mcp-server), [HireMe MCP](https://dev.to/djoudad292/i-turned-my-portfolio-into-an-mcp-server-so-ai-agents-can-hire-me-227l).
- [PersonalKnowledgeMCP](https://github.com/sethships/PersonalKnowledgeMCP): separate Private, Work, and Public knowledge bases; a reference for level design.
- [Basic Memory](https://mcpservers.org/servers/basicmachines-co/basic-memory): a reference for edit features.
- [Smart Export](https://community.obsidian.md/plugins/smart-export) (Obsidian): removes sections marked private from its exports.
- [docs-to-mcp](https://glama.ai/mcp/servers/@fayazara/docs-to-mcp): MCP over Cloudflare's managed AI Search.
- [GitMCP](https://gitmcp.io): serves any public GitHub repo as an MCP server.
- [Cloudflare MCP authorization docs](https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/) and [handler API](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/).
- [Vercel AI SDK MCP integration](https://vercel.com/docs/mcp/integrations/ai-sdk).
