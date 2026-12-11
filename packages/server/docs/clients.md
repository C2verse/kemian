# Connecting Clients

How to point an AI client at a Kemian Worker, what it gets, and what to do when sign-in goes wrong. Replace `https://<worker>` with the Worker's URL.

## Two URLs

- **Anonymous:** `https://<worker>/mcp`. No sign-in; the client sees the level the Worker's `anonymous` option names, usually `public`. Give this URL to anyone.
- **Signed in:** `https://<worker>/mcp?access=private`. The client starts a sign-in, e.g. with GitHub, and sees the level the Worker lists the identity under. The value of `access` only asks for sign-in; the identity decides the level. An identity listed under no level is refused at sign-in.

A Worker with `anonymous: false` asks every client to sign in, whatever the URL.

## Claude Code

```sh
claude mcp add --transport http notes https://<worker>/mcp
claude mcp add --transport http notes-private 'https://<worker>/mcp?access=private'
```

For the signed-in one, run `/mcp` in Claude Code, pick the server, and authenticate; Claude Code opens the browser for sign-in. Quote the URL so the shell leaves `?` alone. Add `--scope user` to use the server in every project.

## Claude Web & Desktop

Add a custom connector in Claude's settings with either URL. For the signed-in URL, Claude opens the sign-in page when you connect.

## Other Clients

Any MCP client that speaks Streamable HTTP can use the anonymous URL. The signed-in URL also needs OAuth as MCP specifies it: the Worker advertises its protected resource metadata, and supports dynamic client registration. The server is stateless, and supports clients of the 2025 protocol versions as well as current ones.

## What a Client Gets

| Tool                                                  | When                           | What it does                                                                                            |
| ----------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `list`                                                | always                         | Lists a folder's files and subfolders with their summaries, and its media.                              |
| `read`                                                | always                         | Reads up to 20 files with their metadata. Links to media become URLs.                                   |
| `search`                                              | always                         | Searches the level's files by keyword, up to 25 results.                                                |
| `view_media`                                          | the level has media            | Returns an image up to 3.75 MB for the agent to look at; for other media, its description and metadata. |
| `note`, `propose_edit`, `list_stale`, `resolve_stale` | an editor at the highest level | Proposes changes; see [editing](editing.md).                                                            |

The client also gets the level's instructions, if the knowledge base sets any. Everything a client sees comes from its level's bundle: a file it may not see looks exactly like one that doesn't exist.

## Media URLs

`read` and `view_media` show media as `https://<worker>/media/<sha256>`. Anyone can open public media's URL, e.g. in a browser or an `<img>` tag. Media above the anonymous level needs the client's token in an `Authorization: Bearer` header, so a browser can't open it; agents look at it through `view_media`. See [media](media.md#serving).

## Troubleshooting

- **Sign-in worked before but now fails, or the client says its token is invalid.** A token covers the whole Worker since media support; before, it covered only `/mcp`. Tokens a Worker issued on `@kemian/server` 0.2 or earlier are refused once it's upgraded. Sign in again: in Claude Code, `/mcp`, then re-authenticate; elsewhere, disconnect and reconnect.
- **Sign-in fails with `invalid_target`.** The client asked for a token for the MCP URL instead of the resource the Worker advertises, which is its origin. The MCP SDK asks for the advertised one; report the client if it doesn't.
- **Sign-in is refused after GitHub.** The identity isn't listed under any level. Identities are `github:` and the numeric user ID (`gh api user --jq .id`), not the login.
- **`view_media` is missing.** The level has no media, or the Worker doesn't serve media.
- **The editing tools are missing.** The identity isn't listed under `editors`, or doesn't resolve to the highest level.
