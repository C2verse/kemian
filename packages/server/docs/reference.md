# Reference

Every option a deployer sets: the bundler's config file, the CLI, and the Worker. The markup itself is in the [privacy markup spec](../../../docs/privacy-markup.md).

## Config File

`kemian.config.ts` sits at the root of the knowledge base and default-exports `defineConfig({…})`. Node strips its types, so it needs no build step. Every option but `levels` is optional.

```ts
import { defineConfig } from '@kemian/server/bundler';

export default defineConfig({
  levels: ['public', 'private'],
  exclude: ['inbox/**', 'drafts/**', '!drafts/published/**'],
  instructions: { public: 'meta/public-instructions.md', private: 'meta/private-instructions.md' },
  url: ({ level, path }) => (level === 'public' ? `https://example.com/${path}` : undefined),
});
```

### Levels & Files

| Option              | Default                  | What it does                                                                                                     |
| ------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `levels`            | required                 | Access levels, lowest first. Each sees everything the levels below it see.                                       |
| `root`              | the config file's folder | Folder of the knowledge base, relative to the config file.                                                       |
| `include`           | `['**/*.md']`            | Globs of files to bundle, relative to the root. Media is included through its description.                       |
| `exclude`           | `[]`                     | Globs to leave out of every bundle; a later `!glob` brings files back. Excluding media excludes its description. |
| `defaultVisibility` | the highest level        | Level of files and folders that declare none. Setting it lower makes undeclared files public: think twice.       |

Dot files, `node_modules`, and whatever the knowledge base's `.gitignore` files ignore are never read, except media files whose description isn't ignored.

### Frontmatter Keys

`frontmatter` renames the keys Kemian reads, for a knowledge base that already uses other names:

| Key          | Default      | Meaning                                                                       |
| ------------ | ------------ | ----------------------------------------------------------------------------- |
| `visibility` | `visibility` | The lowest level that may see a file, or a folder when set in its `README.md` |
| `summary`    | `summary`    | One line shown in listings and search; a media file's alt text                |
| `title`      | `title`      | The title; without it, the first level-1 heading                              |
| `updated`    | `updated`    | When the file last changed                                                    |
| `verified`   | `verified`   | When the file was last confirmed true; see [editing](editing.md)              |
| `status`     | `status`     | e.g. `stable`, which sets the review interval                                 |
| `created`    | `created`    | When a media file was captured or made                                        |
| `keep`       | `[]`         | Other keys copied into each file's `meta`, which `read` shows                 |

### Output

| Option         | Default | What it does                                                                                                |
| -------------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `markers`      | `keep`  | `keep` leaves the tags around content a level may see, so agents know it's private; `strip` removes them.   |
| `searchIndex`  | `true`  | Ships a prebuilt search index in each bundle, so the server doesn't build one on its first search.          |
| `instructions` | none    | A file per level, relative to the root, whose content the server gives that level's agents as instructions. |

### Hooks

Both run once per file and level, on the bundler's machine.

- **`filter({ level, path, frontmatter })`** returns whether a file goes into a level's bundle. It can only leave files out: a throw, or anything but `true`, leaves the file out. Use it for rules the markup can't express, e.g. leaving drafts out of `public`.
- **`url({ level, path })`** returns the URL where people can read a file, e.g. on GitHub or a website, or `undefined`. Agents cite it.

### Review, Media & Proposals

| Option                     | Default    | What it does                                                                                                                                                      |
| -------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `review.intervals`         | none       | Days after its `verified` (else `updated`) date that a file of each status is due for review, e.g. `{ evolving: 30, stable: 180 }`. Other statuses are never due. |
| `media.types`              | built in   | MIME types for extensions beyond the built-in ones, without the dot, e.g. `{ heic: 'image/heic' }`. `text/*` is refused.                                          |
| `media.maxSize`            | 25 MB      | Size in bytes above which `kemian check` warns about a media file.                                                                                                |
| `proposals.notes`          | `inbox`    | Folder new notes go in, relative to the root.                                                                                                                     |
| `proposals.archivedStatus` | `archived` | Status an obsolete file gets when it's archived.                                                                                                                  |
| `proposals.obsoleteNotes`  | `delete`   | Whether an obsolete note is deleted or archived like other files.                                                                                                 |

The built-in media types are AVIF, GIF, JPEG (`.jpg`, `.jpeg`), PNG, SVG, and WebP images; M4A, MP3, OGG, and WAV audio; MOV, MP4, and WebM video; and PDF.

## CLI

Run `npx kemian <command>` in the knowledge base. Every command takes `--config` (`-c`), the config file's path, which defaults to `kemian.config.ts`. Reports go to stderr.

| Command          | What it does                                                                                                               | Needs                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `check`          | Builds every level in memory and reports problems. Exits with 1 on errors.                                                 | nothing                                                               |
| `build`          | Also writes the bundle set to `--out` (`-o`, default `dist/kemian/bundle-set.json`).                                       | nothing                                                               |
| `publish`        | Builds, refuses on errors, and replaces every level on the server together. `--file` publishes a set from `build` instead. | `--url` or `KEMIAN_URL`, `KEMIAN_PUBLISH_TOKEN`                       |
| `media push`     | Uploads the media files the server lacks, then records each one's `sha256` and `size` in its description.                  | `--url` or `KEMIAN_URL`, `KEMIAN_MEDIA_TOKEN`                         |
| `media pull`     | Downloads described media files missing locally, checking each hash.                                                       | `--url` or `KEMIAN_URL`, `KEMIAN_MEDIA_TOKEN`                         |
| `proposals pull` | Turns agents' proposals into pull requests; see [editing](editing.md). `--dry-run` writes nothing.                         | `--url` or `KEMIAN_URL`, `KEMIAN_PROPOSALS_TOKEN`, GitHub's variables |

`build` and `publish` take `--source`, an identifier of the source such as a commit SHA, recorded in the bundle set; it defaults to `$GITHUB_SHA`.

If a command fails with `fetch failed` while `curl` reaches the Worker, Node gave up connecting: it allows 250 ms per address, which slow networks can exceed. Set `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=5000`.

## Worker

`kemian(configure)` from `@kemian/server/cloudflare` is the Worker's default export. `configure(env)` runs once per environment and returns the options:

| Option         | Default               | What it does                                                                                                                      |
| -------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `store`        | required              | Where bundle sets are kept: `r2BundleStore(env.BUNDLES)`.                                                                         |
| `anonymous`    | `public`              | Level of callers without an identity, or `false` to require sign-in for everyone.                                                 |
| `levels`       | `{}`                  | Identities allowed into each level, e.g. `{ private: ['github:12345'] }`. An identity may be listed under one level only.         |
| `publishToken` | none                  | Token `kemian publish` must send. Publishing is off without it.                                                                   |
| `signIn`       | none                  | What signs people in, e.g. `githubSignIn(…)`. Without it, only the anonymous level is served.                                     |
| `publicUrl`    | each request's origin | The Worker's public origin, e.g. `https://kb.example.com`, used in media URLs.                                                    |
| `name`         | `kemian`              | Server name reported to MCP clients.                                                                                              |
| `media`        | none                  | `{ store, token? }`: serves media, and with `token`, lets `kemian media push` and `pull` transfer it. See [media](media.md).      |
| `editing`      | none                  | `{ proposals, editors, proposalsToken?, maxProposalsPerDay? }`: lets editors propose changes. See [editing](editing.md).          |
| `extend`       | none                  | `(extension, caller) => …`: registers deployment-specific tools for each request, given the caller's level, bundle, and identity. |
| `fallback`     | 404                   | `(request, env, context) => Response`: serves any other path, e.g. a landing page.                                                |

The three R2 stores, `r2BundleStore`, `r2MediaStore`, and `r2ProposalStore`, can share one bucket; each takes `{ prefix }` to move its keys. `githubSignIn` takes `clientId`, `clientSecret`, and, for GitHub Enterprise, `baseUrl` and `apiBaseUrl`. Its identities are `github:` and the numeric user ID (`gh api user --jq .id`), which survives renames.

### Bindings & Secrets

| Name                     | Kind         | Needed for                                           |
| ------------------------ | ------------ | ---------------------------------------------------- |
| `BUNDLES`                | R2 bucket    | Bundle sets, and media and proposals if stored there |
| `OAUTH_KV`               | KV namespace | Sign-in: OAuth clients, grants, and tokens           |
| `KEMIAN_PUBLISH_TOKEN`   | secret       | `publishToken`                                       |
| `KEMIAN_MEDIA_TOKEN`     | secret       | `media.token`                                        |
| `KEMIAN_PROPOSALS_TOKEN` | secret       | `editing.proposalsToken`                             |
| `GITHUB_CLIENT_SECRET`   | secret       | `githubSignIn`                                       |

Only `BUNDLES` and `OAUTH_KV` have fixed names; the secrets are passed in by `configure`, so any name works. Generate tokens with `openssl rand -base64 32`.

### Routes

| Path                                                               | Serves                                                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `/mcp`                                                             | MCP over Streamable HTTP; anonymous unless a token or `?access=` asks to sign in |
| `/media/<sha256>`                                                  | Media, to the levels whose bundle lists it                                       |
| `/publish`                                                         | `kemian publish`                                                                 |
| `/media-store/…`                                                   | `kemian media push` and `pull`                                                   |
| `/proposals`                                                       | `kemian proposals pull`                                                          |
| `/authorize`, `/callback`, `/token`, `/register`, `/.well-known/…` | Sign-in                                                                          |
