# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in this project, please report it responsibly.

**Email:** security@hedgelayer.ai

Please include:

- A description of the vulnerability
- Steps to reproduce the issue
- Any relevant logs or screenshots

We will acknowledge receipt within 48 hours and aim to provide a fix or mitigation plan within 7 days.

## Supported Versions

| Version | Supported |
|---------|-----------|
| Latest release | Yes |

## Account access

A personal token can read confirmed memories, settings and saved files. These
records can include earlier research. Separate account endpoints also allow
changes to preferences, memories and skills. Use the narrowest file permissions
you need. Revoke an exposed credential in [API tokens](https://hedgelayer.ai/account/tokens).
Logging out of the CLI removes the local saved credential. It does not revoke
the token or erase copies of data already returned to a client.

The external API does not provide direct access to provider data. This also
applies to provider accounts and keys you connect in Hedge Layer.

## Token Security

- The CLI replaces `~/.hedgelayer/config.json` atomically with a private file (mode `0600` on POSIX, inherited ACLs on Windows). On POSIX, the CLI refuses to load a file with group or public read or write permissions. Treat this file as a secret.
- Saved credentials are bound to the login origin. Explicit tokens apply to the selected server. Check the server before signing in or setting `HL_TOKEN`.
- Tokens are transmitted to your configured API origin over HTTPS (HTTP is allowed for loopback development). Redirects are rejected.
- Saved files transfer directly to storage using short-lived signed URLs. The CLI never sends the API token to storage or logs signed URLs.
- The CLI does not retry tool calls or transfers. Check the current revision before replacing a file after an interrupted upload.
- Never commit tokens or `.env` files to version control.
