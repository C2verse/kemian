# Kemian

Serve one Markdown knowledge base to different audiences over MCP. Private content is marked inline, the bundler builds a redacted bundle per access level, and the server serves each caller only the bundle their credential maps to.

The name is 刻面 (_kèmiàn_), the gemology term for "facet": one body of knowledge, a different face for each viewer.

**Status:** the MVP works. The demo is deployed on Cloudflare and tested at both levels with Claude web and Claude Code, and the first real deployment is live. Editing, where agents propose changes that land as pull requests, runs on the demo and isn't enabled on the first deployment yet. Media (images, videos, and other files, each described by a Markdown file beside it) is implemented and tested locally, not yet deployed. Progress, next steps, open questions, and known gaps are in the [roadmap](docs/roadmap.md).

## Get Started

To serve your own knowledge base, follow [`@kemian/server`](packages/server/README.md): mark it up, deploy the Worker, publish, and connect a client. Its [guides](packages/server/docs/) cover connecting clients, media, editing, and every option.

## Architecture

```mermaid
flowchart LR
  KB["Knowledge base<br/>Markdown + privacy markup<br/>+ described media"]
  CLI["kemian CLI<br/>check · build · publish · media · proposals pull"]
  W["Kemian Worker<br/>/publish · /mcp · /media · /proposals · sign-in"]
  R2[("R2<br/>one bundle per level<br/>+ media by hash + proposal queue")]
  C["MCP clients<br/>Claude, chat widgets, …"]
  GH["GitHub<br/>identity only"]
  KB --> CLI -->|"bundle set + token"| W --> R2
  C -->|"anonymous or signed in"| W
  W -.->|"sign-in"| GH
  W -.->|"editors' proposals"| CLI
  CLI -.->|"pull requests"| KB
```

Redaction happens in the CLI, before anything leaves the author's machine or CI. The server only ever holds bundles, and each request sees exactly one level's bundle. It never writes to the knowledge base: editors' changes wait in a queue until the content repo's CI pulls them into pull requests.

## Vocabulary

Terms used across the codebase, each defined in full where it's owned:

- **Level**: a named access level, such as `public`. Levels are an ordered list; each sees what the levels below it see. See [`protocol`](packages/server/src/protocol/README.md).
- **Privacy markup**: frontmatter `visibility` and tags named after levels that say what each level may see. See the [spec](docs/privacy-markup.md).
- **Bundle**: everything one level may see from one build, already redacted. **Bundle set**: every level's bundle from one build, published and replaced together. See [`protocol`](packages/server/src/protocol/README.md).
- **Media**: a binary file such as a screenshot, described by a Markdown file named after it (`shot.png.md`), stored by hash, and served only to the levels that see its description. See the [spec](docs/privacy-markup.md#media) and [`core`](packages/server/src/core/README.md).
- **Search index**: a prebuilt index of one bundle's files, shipped inside it. See [`search`](packages/server/src/search/README.md).
- **Identity**: who a caller is, like `github:12345`, mapped to a level by configuration. **Sign-in provider**: what establishes an identity. See [`core`](packages/server/src/core/README.md).
- **Proposal**: a change an editor's agent suggests through the editing tools, such as a note or an edit, queued by the server until `kemian proposals pull` turns it into a pull request. **Editor**: an identity allowed to propose, at the highest level. See [`core`](packages/server/src/core/README.md) and [`bundler`](packages/server/src/bundler/README.md).
- **Module**: one folder of `packages/server/src`, with its own export and import rules. See the [source overview](packages/server/src/README.md).

## Components

| Directory                                            | Purpose                                                                                  | Status |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| [packages/server](packages/server/README.md)         | `@kemian/server`: the CLI, bundler, server, and Cloudflare Worker. Use Kemian from here. | stable |
| [packages/server/docs](packages/server/docs/)        | Guides for deployers: connecting clients, media, editing, and the full reference.        |        |
| [packages/server/src](packages/server/src/README.md) | Its six modules and how a request flows through them.                                    | stable |
| [apps/demo](apps/demo/README.md)                     | A Worker serving the fixture knowledge base, with the end-to-end tests.                  | stable |
| [fixtures](fixtures/README.md)                       | The invented knowledge base used by tests and the demo.                                  | stable |
| [docs/design.md](docs/design.md)                     | Decisions and their reasons.                                                             |        |
| [docs/privacy-markup.md](docs/privacy-markup.md)     | The privacy markup spec.                                                                 |        |
| [docs/roadmap.md](docs/roadmap.md)                   | Milestones, next steps, open questions, and known gaps.                                  |        |
| [.claude/rules](.claude/rules/)                      | How to work in this repository: tooling, coding, documentation, privacy, tests.          |        |

## First Deployment

The first deployment is the author's personal knowledge base, a private repository at `~/projects/mindspace`. It may be read for context, following its own `AGENTS.md`: why Kemian exists (`ideas/kemian.md`), its markup spec (`meta/privacy-markup.md`), and its original exporter (`scripts/export-public.mjs`). Its content never enters this repository, which is public.

## License

[Apache-2.0](LICENSE).
