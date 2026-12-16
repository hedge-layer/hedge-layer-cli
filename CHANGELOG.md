# Changelog

## [5.1.2] - 2026-12-16

- Reject saved POSIX credentials with group or public read permissions.
  Use mode `0600` for `~/.hedgelayer/config.json`.
- Omit unexpected HTTP response bodies from diagnostics. Keep recognized
  JSON error messages and structured tool errors.
- Enforce the 2 MB text preview limit while streaming `hl files read` and
  require the `text/plain` media type.
- Update help and examples for account tools, calculations and saved files.
  Explain the December 15 change to external provider access.

## [5.1.1] - 2026-12-12

- Bind saved tokens to their login origin and show the API origin before
  prompting for a token. Supply a separate token when switching servers.
- Save credentials atomically, reject linked or unsafe credential storage,
  and preserve the previous login if replacement fails.
- Require HTTPS for file transfers from HTTPS APIs.
- Pin GitHub Actions and isolate npm publication from builds and tests.
  Publish the verified archive with lifecycle scripts disabled.

## [5.1.0] - 2026-12-12

- Add `hl files list`, `read`, `download` and `upload` for the workspace API.
  Verify downloads, require explicit revisions for replacements and release
  pending reservations after failures.
- Explain how to recover from HTTP 401 and preserve permission errors on HTTP
  403. Trim surrounding whitespace consistently for all token sources.
- Update help and documentation for current personal tokens and read-only tools.
- Preserve structured tool errors returned with HTTP 5xx on stdout and exit 1.
- Upgrade Commander to 14, align the Node types with Node 22 and refresh
  lint, build and test dependencies. Remove the minimatch and esbuild overrides.
- Rebuild before packing so local tarballs contain the current CLI.
- Include the private credential storage fix since 5.0.0.

## [5.0.0] - 2026-09-06

- Replace the research CLI with `hl tools [name]` and `hl call <name>` against
  Hedge Layer's shared HTTP/MCP tool catalog.
- Read arguments from JSON, files, or stdin; return complete JSON tool results
  and nonzero status for failures.
- Keep token login, validation, and logout; support `HL_API_URL` and `HL_TOKEN`.
- Remove research sessions, briefs, feeds, signals, quote previews, profile
  display, stream parsers, terminal renderers, and unused dependencies.
- Preserve signed execution payloads without retrying calls. Require HTTPS
  except loopback development, reject redirects, and save credentials privately.

This is a breaking fresh start. Earlier release history is available in Git.
