# Changelog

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
