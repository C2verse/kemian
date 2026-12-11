# Roadmap

Where Kemian stands, what comes next, and what is still undecided. Updated 2026-12-11. Update it in the same change that finishes a step, adds a gap, or settles a question; record a settled question's answer in [design.md](design.md).

## Status Vocabulary

- **stable:** deployed and relied on. Change with care and keep it compatible.
- **working:** implemented and tested locally, but not yet proven in a deployment. It may still change.
- **planned:** decided, not built.

Each module's `README.md` states its own status and known gaps; this file tracks the project as a whole.

## Milestones

| Milestone                      | Status  | What's left                                                                                       |
| ------------------------------ | ------- | ------------------------------------------------------------------------------------------------- |
| M0: workspace                  | done    |                                                                                                   |
| M1: public MVP on Cloudflare   | done    |                                                                                                   |
| M2: private level              | done    |                                                                                                   |
| M3: first real deployment      | done    |                                                                                                   |
| M4: editing                    | working | Publish 0.2.0, enable it on the first deployment, and try it with Claude web and mobile.          |
| Media                          | working | Review, deploy the demo with a media token, and try it on the first deployment's largest project. |
| M5: chat backend               | planned | Everything: a chat module adding a `/chat` route.                                                 |
| M6: template and Deploy button | planned | Everything, then splitting modules into packages once their boundaries hold.                      |

## Next Steps

In order:

1. Publish `@kemian/server` 0.2.0 (editing, the bundler's `.gitignore` support, and stricter link checks) once the editing pull request is merged, and drop the now redundant `dist/**` exclude from the author's config.
2. M4: add `review` intervals, editors, and the proposals workflow to the first deployment, and try the editing tools from Claude web and mobile. The demo already runs editing (deployed 2026-11-15).
3. Media: review the media change, set `KEMIAN_MEDIA_TOKEN` on the demo and deploy it, sign in again from Claude web and Claude Code (the OAuth resource is now the whole origin, so earlier tokens are refused), then add media to the first deployment, starting with its largest project, and embed it in the case-study site.
4. M5: settle the chat's open questions below, then add the chat module.

## Open Questions

- TODO: What ChatGPT support takes. It may need tools named `search` and `fetch` with specific shapes (unverified).
- TODO: Whether a level without its own instructions falls back to the nearest lower level's. Now it gets only the generic text, so the demo's private level misses the public guidance.
- TODO: Compare the privacy markup with Obsidian Smart Export's marker syntax before finalizing the markup.
- TODO: Whether Markdown is parsed line by line (as now) or with a Markdown parser (mdast). Line-based parsing doesn't recognize indented code blocks, so tags in them count as markup, which errs toward hiding.
- TODO: Whether the chat's system prompt is the public bundle's `instructions` or a chat-specific prompt layered on top of them.
- TODO: Whether Kemian also ships the chat widget (e.g. as a web component), or only the backend.

## Known Gaps

- **0.1.0's CLI crashes after a fresh install; use 0.1.1 or later.** `@effect/platform-node` 4.0.6 accepts any later `@effect/platform-node-shared` 4.x, which needs a newer `effect` than the pinned 4.0.6. From 4.1.4 on, `@effect/platform-node` pins it exactly.
- **The packaging test doesn't install the package fresh.** It reuses the workspace's `node_modules`, so a fresh install is a manual release step instead. Installing from the registry in a test would need the network.
- **Search cost on the Workers free tier.** The free tier allows 10 ms of CPU per request. With the prebuilt index, a cold first search measured 13 ms at 100 synthetic files and 21 ms at 300, in Node. It happens once per Worker instance and build. Options: the paid plan, or keeping the index in its own R2 object so only searches load it.
- **`list` and `read` parse the index too.** The index is part of the bundle, so the first request of any kind in a Worker instance parses it. Storing it separately in R2 would fix this as well.
- **Client ID Metadata Documents are off.** Enabling them needs the `global_fetch_strictly_public` flag, which would block the end-to-end tests' local fake GitHub; enable them in production configuration if a client requires them.
- **Prior art isn't read in depth yet.** The projects listed in [design.md](design.md#prior-art) were judged from READMEs only.
- **Release is manual.** `nx release` needs `@nx/js`, which breaks the Nx project graph on TypeScript 7. Revisit when Nx supports TypeScript 7, or write custom version actions.
- **Declarations aren't bundled.** tsdown's declaration bundling needs TypeScript 7.1's API; switch to its `tsgo` generator once 7.1 is stable.
- **The daily proposal limit and retry check aren't atomic.** R2 has no transactions, so simultaneous calls from one editor can slightly exceed the limit, or queue the same retry twice. Both stay bounded and reach review as separate pull requests.
- **Verified dates reach the server only at the next publish.** A `current` verdict hides its file from `list_stale` while pending; after the pull acknowledges it, the file shows as due again until a publish ships the new date. Commits pushed with `GITHUB_TOKEN` trigger no workflows, so the proposals workflow publishes itself after pulling.
- **Edited files are written with LF line endings.** The bundler reads CRLF as LF, so an edit to a CRLF file rewrites all its line endings.
- **Proposals have no standalone JSON Schema.** Only Kemian's server and CLI exchange them; publish one if another implementation needs them.
- **Clients that send the MCP URL as the OAuth resource are refused.** The resource is now the origin, and the provider maps only query variants onto it. The MCP SDK sends the advertised resource; Claude web and Claude Code are untested against the change.
- **Media is never deleted from R2.** Bytes are kept by hash for any build that may list them; re-capturing leaves the old bytes behind. A cleanup that keeps only hashes some recent build lists is a later step.
- **Media uploads go through the Worker,** so a file must fit Cloudflare's request body limit (100 MB on the free and Pro plans). Larger files would need multipart uploads or presigned R2 URLs.
- **`view_media` doesn't downscale images.** Images over 3.75 MB get only their description; an image service, such as Cloudflare Images, could add resizing behind an optional hook.
- **`list_stale` and editing know nothing about media.** Description files are reviewed and edited like any file; agents can't propose new media.
- **`kemian media push` writes descriptions with LF line endings,** like proposals, since sources are read with CRLF turned into LF.
- **The demo's `wrangler.jsonc` holds the author's KV namespace ID.** Wrangler wrote it on the first deploy. Anyone else deploying the demo, or the template made from it, must remove it so Wrangler creates their own.

## Later

- Replace `?access=<level>` with MCP step-up authorization (403 `insufficient_scope`) once clients handle it. Claude Code had open bugs on this as of 2026-10-20 ([#44652](https://github.com/anthropics/claude-code/issues/44652), [#68720](https://github.com/anthropics/claude-code/issues/68720)).
- Pulling bundle sets from GitHub Actions artifacts, as an alternative to pushing.
- Semantic search.
- Encryption of non-public bundles, only if bundles ever need storage more visible than their source.
