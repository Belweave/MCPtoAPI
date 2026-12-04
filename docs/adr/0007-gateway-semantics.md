# ADR-0007: Gateway semantics

- Status: accepted · Date: 2026-12-03

## Decision
- **Results**: one envelope, chosen by content negotiation. `application/json` → `structuredContent` (or the parsed
  content). `image/*` and `audio/*` → raw bytes. `text/*` → text. `?envelope=full` → the raw `CallToolResult`. `isError` →
  `application/problem+json` with a stable error catalog.
- **Interactions**: `202` + `{status:"input_required", inputRequests, continue}`. 2026 servers use a sealed, stateless
  `requestState` token. Legacy servers hold the live call in a Durable Object. The client POSTs `inputResponses` to continue.
- **Tasks**: `/tasks/{id}` over `io.modelcontextprotocol/tasks`. **Cancel** is `DELETE` on the in-flight call or task.
- **Streaming**: SSE when `Accept: text/event-stream` (progress, partial content, final result).
- **Idempotency-Key** on POST/DELETE, with results replayed for 24h. **Pagination**: `?cursor=` plus RFC 8288 `Link`.
- **Caching**: `ttlMs`/`cacheScope` become `Cache-Control`. `public` is cached at the CDN, `private` is cached per key.
- **Events out**: webhooks (Standard Webhooks, re-signed by us) and SSE. MCPtoAPI holds the upstream subscription
  and refreshes its TTL.
- **Never MCP out.** MCPtoAPI never exposes itself as an MCP server.

## Verification
Conformance zoo journeys per facet. An overhead benchmark gate (ADR-0016).
