# ADR-0011: Authentication model

- Status: accepted · Date: 2026-12-03

## Decision
- **Upstream credentials**, chosen per project: shared vaulted credentials (one account for all callers) or
  per-consumer credentials (each API key or end user links their own account through an OAuth link).
- **Consumer auth**: project API keys (scoped, with per-key tool allowlists and limits) and end-user OAuth, with MCPtoAPI
  acting as an OAuth 2.1 provider. Bring-your-own JWT and client credentials come later.
- **Agent/device bootstrap**: self-host management access uses RFC 8628 device authorization. Device access tokens are
  opaque 256-bit values stored only as keyed HMACs; approval requires an existing management credential because self-host
  has no separate user-account system.
- **Upstream OAuth client registration**: Client ID Metadata Document at `mcptoapi.com/oauth/client.json` first, DCR
  fallback, and per-org custom OAuth apps where providers require them.

## Verification
Fixture authorization servers in the zoo (CIMD, DCR, refresh, issuer validation per RFC 9207).
