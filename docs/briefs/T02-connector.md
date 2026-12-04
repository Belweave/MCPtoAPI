# T02: Connector (`@mcptoapi/connector`)

Stage S1 · Depends on: T01 · Budget: about 140K tokens

## Goal
`McpUpstream` is an Effect service. `discover(target)` returns a `ServerSnapshot`, and `call`, `readResource`, `getPrompt`
and `complete` work against every fixture revision. Discovery of a 2026 fixture finishes in under 300 ms on loopback.

## Read first
AGENTS.md, ADR-0002, ADR-0004, ADR-0011, `packages/ir`, `packages/testing` exports, `docs/pattern-kit/*`.

## Deliverables
- Adapter over `@modelcontextprotocol/client` 2.4.0 (2026-07-28, 2025-11-25) and `@modelcontextprotocol/sdk` 1.32.2
  (2025-06-18 and older, HTTP+SSE, stdio behind a `Stdio` capability that only the self-host server provides).
- Version negotiation: try `server/discover`, fall back to `initialize`, then fall back to legacy SSE. The chosen revision is recorded in the snapshot.
- Lossless mapping into the IR (`_meta`, extensions, raw JSON Schemas). Paginate every list fully.
- Typed errors: `UpstreamUnreachable`, `ProtocolMismatch`, `UpstreamError{code,message}`, `AuthRequired{resourceMetadata}`.
- `call` returns `Complete{result}` or `InputRequired{inputRequests, requestState}` (MRTR). Legacy server-initiated
  elicitation is surfaced the same way through a held session handle.
- OAuth client: CIMD (`client_id` = a metadata URL) first, then DCR fallback, refresh, and `iss` validation. Tokens are handed to a
  `CredentialStore` port. Storage is not part of this brief.
- PQ posture probe: record whether TLS negotiated X25519MLKEM768 when the runtime exposes it, otherwise `unknown`.

## Acceptance
A test matrix over all T01 fixtures shows discover equals the expected snapshot (by digest), plus call, MRTR and OAuth flows. Breaks are proven.
