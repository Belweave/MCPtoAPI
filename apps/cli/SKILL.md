---
name: mcptoapi-cli
description: Operate MCPtoAPI from the command line: local gateways, device login, deploys, calls, event tails, and typed TypeScript clients.
---

# MCPtoAPI CLI agent setup

Use the CLI rather than onboarding through an MCP server (ADR-0009). Prefer machine output for automation: every command accepts the shared `--json` flag. When `call` uses the documented `--json '{...}'` input spelling, machine output is still controlled by a separate shared `--json` flag placed before the subcommand or after the input value; `--input` is the unambiguous spelling in scripts.

## Commands

- `npx mcptoapi <streamable-or-sse-mcp-url>` starts a loopback gateway and prints REST base URL, OpenAPI URL, docs URL, and the local development key.
- `mcptoapi login --server <control-url>` performs RFC 8628 device authorization. Open the verification URL, approve the user code with a management credential, and the CLI stores the access token in `$XDG_CONFIG_HOME/mcptoapi/auth.json` (or `$MCPTOAPI_CONFIG_HOME/auth.json`) mode `0600`.
- `mcptoapi deploy --server <control-url> <mcp-url>` discovers the upstream, stores an immutable IR snapshot, creates/reuses `local/api`, attaches the server, mints a gateway key, and saves the default deployment in `deployment.json`.
- `mcptoapi call <server-slug> <tool> --input '{"arg":"value"}'` calls the deployed tool. `--json '{...}'` is accepted as the input spelling for compatibility with the interface brief.
- `mcptoapi events tail --once` prints one events/poll batch; omit `--once` to tail continuously.
- `mcptoapi gen ts --out client.ts` writes a dependency-free typed TypeScript client compiled from the immutable IR snapshot. `--snapshot <file>` uses an explicit snapshot instead of the default deployment.

## Agent behavior

1. Treat problem+json `detail`/`title` as the user-facing error. CLI failures exit non-zero.
2. Do not print or commit `auth.json`, `deployment.json` API keys, device codes, or access tokens.
3. Use loopback fixture MCP servers in tests; never use the public internet.
4. Generated clients are artifacts: regenerate them after deploy/refresh instead of editing them by hand.
