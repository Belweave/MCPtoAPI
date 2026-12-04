# ADR-0004: Upstream protocol support and the connector

- Status: accepted · Date: 2026-12-03

## Context
`2026-07-28` is the current MCP revision. It is stateless: no `initialize`, `server/discover`, per-request `_meta`
version and capabilities, MRTR (`resultType: "input_required"`), `CacheableResult` (`ttlMs`, `cacheScope`),
`subscriptions/listen`, tasks as an extension, and `Mcp-Method`/`Mcp-Name`/`x-mcp-header` headers. Sampling, Roots, Logging,
HTTP+SSE and DCR are deprecated, but older servers still use them.

## Decision
- Native 2026-07-28, backward compatible down to 2024-11-05, deprecated features kept in an isolated compatibility layer.
- The official SDKs sit behind one Effect service (`McpUpstream`): `@modelcontextprotocol/client` 2.x (2026-07-28,
  2025-11-25) and `@modelcontextprotocol/sdk` 1.x (older revisions, HTTP+SSE, stdio). `effect/ai`'s own
  `McpClient` is a candidate to replace either one later without touching callers.
- stdio upstreams exist only in self-host.
- Sampling is refused by default (501). An org can opt in to answering it with its own model key (ADR-0015).
- `McpUpstream.pollEvents` is the lossless SEP-3415 polling escape hatch. It is additive connector surface area for
  hosts/agents; it does not by itself define the gateway events-out port (T16).

## Verification
The conformance zoo (ADR-0013) has a fixture server per revision and per facet. Golden transcripts come from real servers.
