# Editing

How to let agents propose changes to the knowledge base: findings they capture while chatting, corrections, and answers to "is this still true?". The Worker never writes to the knowledge base. It queues proposals, and a scheduled job in the content repository turns each into a pull request for the author to review.

```
agent ─▶ editing tool ─▶ queue on the Worker ◀── CI: kemian proposals pull ─▶ pull request + kemian/check
merge ─▶ kemian publish
```

Editing is meant for clients without a checkout of the content repository, such as Claude web and mobile or scheduled agents. A coding agent with a checkout edits the files itself.

## 1. Name the Editors

Keep proposals in the bundles' R2 bucket, and list the identities that may propose:

```ts
import { kemian, r2BundleStore, r2ProposalStore } from '@kemian/server/cloudflare';

export default kemian((env: Env) => ({
  // …
  editing: {
    proposals: r2ProposalStore(env.BUNDLES),
    editors: ['github:12345'],
    proposalsToken: env.KEMIAN_PROPOSALS_TOKEN,
  },
}));
```

| Option               | Default  | What it does                                                                  |
| -------------------- | -------- | ----------------------------------------------------------------------------- |
| `proposals`          | required | Where proposals wait: `r2ProposalStore(env.BUNDLES)`                          |
| `editors`            | required | Identities that may propose; each must also be listed under the highest level |
| `proposalsToken`     | none     | Token `kemian proposals pull` must send; reading the queue is off without it  |
| `maxProposalsPerDay` | 50       | Proposals one editor may make per UTC day                                     |

Set the token with `npx wrangler secret put KEMIAN_PROPOSALS_TOKEN`, and deploy. It's separate from the publish token, because proposals hold highest-level content and the publish token only replaces content.

## 2. What Editors Get

An editor signed in at the highest level gets four more tools:

| Tool            | What it proposes                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `note`          | A new file in the notes folder, at the highest level, for the author to sort. The default for anything new.                  |
| `propose_edit`  | Exact replacements of snippets in one file's body. Each snippet must occur once; the server refuses edits that don't apply.  |
| `list_stale`    | Nothing: lists files due for review, most overdue first.                                                                     |
| `resolve_stale` | The author's answer about a stale file: `current` marks it verified today, `outdated` proposes edits, `obsolete` retires it. |

Agents are told to ask the author before recording a verdict. Edits never touch frontmatter, and new notes start at the highest level; only the author lowers them. There's no delete tool: `obsolete` deletes notes and archives other files.

## 3. Mark Files for Review

`list_stale` needs to know when each file is due. In `kemian.config.ts`, give each `status` an interval in days:

```ts
export default defineConfig({
  // …
  review: { intervals: { evolving: 30, stable: 180 } },
  proposals: { notes: 'inbox' },
});
```

A file is due its interval after its `verified` date, else its `updated` date, else from its build. Files of other statuses are never due. Record `verified: YYYY-MM-DD` in a file's frontmatter when you confirm it yourself; a `current` verdict does the same. The keys can be renamed under `frontmatter`, and `proposals` sets where notes go and how obsolete files are archived; see the [reference](reference.md#review-media--proposals).

## 4. Pull Proposals on a Schedule

Add a workflow to the content repository:

```yaml
on:
  schedule: [{ cron: '0 * * * *' }]
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
  statuses: write
jobs:
  pull:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with: { node-version: 24 }
      - run: npm ci
      - run: npx kemian proposals pull --url https://<worker>
        env:
          KEMIAN_PROPOSALS_TOKEN: ${{ secrets.KEMIAN_PROPOSALS_TOKEN }}
          GITHUB_TOKEN: ${{ github.token }}
      - run: git pull --ff-only && npx kemian publish --url https://<worker>
        env:
          KEMIAN_PUBLISH_TOKEN: ${{ secrets.KEMIAN_PUBLISH_TOKEN }}
```

Then allow GitHub Actions to create pull requests, in the repository's settings under Actions → General → Workflow permissions.

The last step publishes verified dates. Commits pushed with `GITHUB_TOKEN` don't start other workflows, so the usual publish workflow won't run for them.

Try it first with `KEMIAN_PROPOSALS_TOKEN=… npx kemian proposals pull --url https://<worker> --dry-run`, which shows what would happen and writes nothing. Outside GitHub Actions, the command also needs `--repo owner/name` (or `GITHUB_REPOSITORY`), `--base <sha>` (or `GITHUB_SHA`), and `GITHUB_TOKEN`.

## 5. Review

Each proposal becomes a branch `kemian/proposal-<date>-<id>` and a pull request. Its body says who proposed it and why, lists any new problems from `kemian check`, and shows the lines each lower level gains or loses. The `kemian/check` status fails when the change:

- adds problems;
- adds, removes, or moves a level tag or an HTML comment, or changes `visibility`;
- lets a lower level see a file it didn't see before.

Read why before merging a pull request whose check fails: it changes what someone else may see.

- **`current` verdicts** change only a date, so they're committed straight to the default branch, all of a run's in one commit. When GitHub refuses, e.g. on a protected branch, or the review flags anything, they become a `kemian/verified-<date>-<id>` pull request instead.
- **A proposal that no longer applies,** because the file changed since the agent read it, becomes a pull request adding a note that describes it, so the finding isn't lost.
- **A proposal GitHub refuses** stays queued for the next run; the command exits with 1 so the failure shows. A re-run updates the same branches and pull requests.

The command appends its report to the job summary.

## Limits

- Proposals are capped at 20,000 characters per text and 20 edits, and 50 per editor per day by default. The daily limit isn't atomic, so simultaneous calls can slightly exceed it.
- A verified date reaches agents only after the next publish, so a file may show as due again in between.
- Editing a file rewrites its line endings as LF.
- Agents can edit media descriptions but can't add media.
