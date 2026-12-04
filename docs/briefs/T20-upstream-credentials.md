# T20: Upstream OAuth credentials (per-consumer links)

Stage S6 · Depends on: T10, T17 · Budget: about 140K tokens

## Goal
ADR-0011's upstream credentials end to end: MCPtoAPI as an OAuth client of upstream MCP servers (CIMD at
`mcptoapi.com/oauth/client.json` first, DCR fallback, per-org custom OAuth apps), shared vaulted credentials per project,
and per-consumer links (each API key subject links its own account; `connectUrl` from `CredentialUnavailable` works).

## Read first
AGENTS.md, ADR-0004, ADR-0010, ADR-0011, `packages/vault`, `packages/control` (credentials), `packages/gateway`
(CredentialResolver), `packages/testing` (fixture authorization servers).

## Acceptance
Fixture authorization servers (CIMD, DCR, refresh, RFC 9207 issuer validation): link, call, refresh, revoke. Tokens are
vaulted (never logged); a break that stores them unsealed fails. Breaks proven.
