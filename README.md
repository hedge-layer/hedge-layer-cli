# @hedge-layer/cli

Use `hl` to discover and call [Hedge Layer](https://hedgelayer.ai) financial
data tools and manage saved research files. The CLI uses the HTTP API.
The tool catalog and schemas are shared with MCP. Saved files use the
separate workspace API.

## Install

```bash
npm install -g @hedge-layer/cli@5
```

CLI 5.x requires Node.js 22 or later and a Hedge Layer server providing the
`/api/v1/tools` API. To build from source, follow the
[development instructions](#development) and replace `hl` in the examples with
`node dist/index.mjs`.

## Quick start

Create a [personal API token](https://hedgelayer.ai/account/tokens). All new
tokens include `read`. Select **Upload and replace files** if needed.
Run the following commands and paste the token at the hidden prompt.

```bash
hl auth login
hl auth status
hl tools
hl tools search_markets
hl call search_markets --args '{"query":"bitcoin","venues":["polymarket","hyperliquid"],"limit":5}'
hl call list_polymarket_markets
hl call get_polymarket_orderbook --args '{"token_id":"<token-id>"}'
```

`hl auth login` hides token input. For scripts, provide `HL_TOKEN` through your
shell or secret manager. Set `HL_API_URL` to use another server, or pass
`--api-url http://localhost:3000` for local development.

## Commands

| Command | Behavior |
| --- | --- |
| `hl tools [name]` | List the server's tools and JSON Schemas, or inspect one tool |
| `hl call <name> [--args <json> \| --file <path> \| --stdin]` | Invoke a tool with a JSON object; defaults to `{}` |
| `hl auth login` | Validate and save an API token |
| `hl auth status` | Validate the active token against the tool catalog |
| `hl auth logout` | Remove the saved token. Environment variables and flags still apply |
| `hl files list [--prefix <prefix>]` | Show usage and saved files, including revision IDs |
| `hl files read <path> [--revision <id>]` | Return a text file up to 2 MB as JSON with `path` and `text` |
| `hl files download <path> <destination> [--revision <id>]` | Verify size and SHA-256 and write a new local file |
| `hl files upload <source> <path> [--expected-revision <id>]` | Upload a local file up to 25 MB |

All successful command output is JSON on stdout. Prompts and diagnostics go to
stderr. `hl call` preserves the complete MCP result, including `content`,
`structuredContent`, and `isError`. Tool errors (`isError: true`) retain their
JSON output and exit with status 1, including structured tool errors returned
with HTTP 5xx. Other HTTP, network, and input errors also exit
with status 1, with a JSON error on stderr. Command-line usage errors are
printed by the argument parser.

Arguments must be a JSON object, using exactly one input source:

```bash
hl call search_markets --file query.json
cat query.json | hl call search_markets --stdin
hl call search_markets --args '{"query":"bitcoin"}' | jq '.structuredContent'
```

Use `hl tools` as the authoritative list for your server. Tool names, schemas,
and `requiredScope` come from the API, so the CLI does not need a release when
a provider adds a tool.

## Saved files and permissions

The `files` commands require CLI 5.1 or later. `read` lets you list, read and
download files. Uploads and replacements also require `workspace:write`.
You can leave **Delete files** off. `hl call --file` reads local JSON arguments
for a tool call and does not upload a saved file.

```bash
hl files list --prefix uploads/
hl files upload report.csv uploads/report.csv
hl files read uploads/report.csv
hl files download uploads/report.csv copy.csv
```

To replace a file, check its current revision with `hl files list`, then use
`hl files upload report.csv uploads/report.csv --expected-revision <id>`.
A missing or stale revision on replacement returns HTTP 409. Downloads refuse
to overwrite local files. If the list returns `{"enabled":false}`, the server
has disabled saved files.

## Troubleshooting login

- Check `hl --version`. Version 4 validates against the removed `/api/profile`
  route. Upgrade to v5 and run `hl auth login` again.
- HTTP 401 means the server did not accept the active credential. Use the full
  personal token from the API tokens page. MCP OAuth access tokens work only on
  `/mcp`. Check whether `HL_TOKEN` overrides your saved token before logging in.
- HTTP 403 on upload with a missing `workspace:write` permission means you need
  a token with **Upload and replace files** selected. `hl auth status` checks
  read access to the tool catalog only.

## Configuration

Options take precedence over environment variables, then saved configuration:

| Setting | Flag | Environment | Default |
| --- | --- | --- | --- |
| API origin | `--api-url` | `HL_API_URL` | `https://hedgelayer.ai` |
| API token | `--token` | `HL_TOKEN` | Token saved by `hl auth login` |
| HTTP diagnostics | `--verbose` | — | Off |

The CLI does not load `.env` files. Export variables in your shell or secret
manager. Configuration is saved to `~/.hedgelayer/config.json` with file mode
`0600`. URLs must use HTTPS, except HTTP loopback servers for development.
Redirects are rejected. Verbose output includes method, URL, and status only.

Saved logins apply only to the API origin used at login. When changing servers,
check the origin before pasting a token. Log in again or explicitly provide a
token for that server. Prefer the hidden prompt or a secret manager, since
`--token` can appear in shell history and process listings.

The credential directory and file must be user-owned on POSIX and must not
allow group or public writes. Use a regular, unlinked config file. If the CLI
reports unsafe storage, inspect the paths and ownership before correcting
permissions (directory `0700`, file `0600`).

## Development

Use Node.js 22.18 or later in the Node 22 series for development, matching CI.
The built CLI still runs on Node.js 22.0 and later.

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
node dist/index.mjs --help
npm pack --dry-run
```

Tests cover the HTTP contract, the built binary against a local API server,
authentication, workspace transfers, error exits, redirects and configuration
permissions. No live account or storage service is needed.

This is a fresh command surface: the former `brief`, `research`, `feed`,
`signal`, `quote`, and `profile` commands have been removed. Use the server's
tools directly and let your chosen agent handle research workflows.

## License

MIT
