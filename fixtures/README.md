# Fixtures

- [knowledge-base/](knowledge-base/README.md): an invented personal knowledge base for Robin Example, a fictional software engineer. Tests and the demo deployment use it. Everything in it is made up.

## What It Covers

Two levels, `public` and `private`, configured in `knowledge-base/kemian.config.ts`:

- **Folders:** public folders (`about/`, `projects/`) and private ones by default (the root, `journal/`, `meta/`, `sources/`).
- **Files overriding their folder** in both directions: a private file in a public folder (`about/contact.md`, `projects/atlas.md`) and a public one in a private folder (`journal/highlights.md`).
- **Markup:** inline spans with and without `alt`, blocks with `reason`, a literal tag in inline and fenced code, and private links in public indexes.
- **Configuration:** an excluded raw folder (`sources/`, except its README), a draft filtered from the public level (`projects/tidepool.md`), public instructions, kept frontmatter, URLs, and review intervals for `evolving` and `stable` files.
- **Media:** `projects/media/` holds two invented 77-byte PNGs, each with a description: a public screenshot of Lantern, linked from `projects/lantern.md`, and a private Atlas service map, linked from `projects/atlas.md`. The folder's `README.md` sets shared `media:` defaults (`created`, `credit`, `license`), which the private description partly overrides. Both descriptions record their `sha256` and `size`. The bytes are committed here, unlike in a real knowledge base, so tests can push them.
- **Review dates:** `journal/highlights.md` was verified long ago, so it's always first in `list_stale`; the other files with a status come due over time, so tests shouldn't assume they aren't due.

The public bundle has 7 files and 1 media file; the private one has 17 files and 2 media files.

## Status

**stable.** Tests depend on its exact content.
