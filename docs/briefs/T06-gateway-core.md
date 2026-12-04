# T06: Gateway core (`@mcptoapi/gateway`)

Stage S2 · Depends on: T02, T04 · Budget: about 150K tokens

## Goal
A data plane that serves T04's route table over Effect HttpRouter on Node and Workers. **Overhead p50 is under 3 ms and p99 under 15 ms**
against a loopback fixture (ADR-0016), with a bench gate.

## Read first
AGENTS.md, ADR-0007, ADR-0008, ADR-0016, `docs/pattern-kit/{http-route,json-schema-runtime,tagged-errors}.md`, the
`surface-rest` and `connector` public exports.

## Deliverables
- Pipeline: API key auth (a `KeyStore` port; a test in-memory implementation is enough) → tool allowlist policy → input validation
  (precompiled per snapshot digest, no eval) → `McpUpstream.call` → result mapping.
- Content negotiation per ADR-0007 (`structuredContent` JSON, raw image or audio bytes, text, `?envelope=full`),
  `isError` mapped to `problem+json` with a stable error catalog (`docs/errors.md`).
- SSE for `Accept: text/event-stream` (progress, partials, final result). `Idempotency-Key` with 24h replay (an
  `IdempotencyStore` port). Cursor pagination with `Link` headers. `Cache-Control` from `ttlMs`/`cacheScope`.
- An isolate LRU for compiled snapshots and validators, keyed by digest. A Workers Rate Limiting port.
- `packages/sdk`: `createGateway({ servers }).fetch(request)`, a Promise edge with no Effect in its types.

## Acceptance
An end-to-end HTTP test against every T01 fixture. The overhead benchmark (`bun run bench:gateway`) reports p50 and p99, and the gate fails on a
regression of more than 10%. Breaks are proven.

## Out of scope
Interactions and tasks (T07), GraphQL (T08), persistence (T10).
