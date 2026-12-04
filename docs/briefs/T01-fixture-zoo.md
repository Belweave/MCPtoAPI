# T01: Fixture MCP server zoo (`@mcptoapi/testing`)

Stage S1 · Depends on: T00 · Budget: about 120K tokens

## Goal
In-process, loopback-only MCP fixture servers that cover **every protocol revision and every facet**, so every later
package can be tested with no network and a deterministic clock.

## Read first
AGENTS.md, ADR-0003, ADR-0004, ADR-0013, `packages/ir/src/schema.ts`, `packages/ir/src/tiers.ts`. Spec:
https://modelcontextprotocol.io/specification/2026-07-28 (changelog + server/discover + MRTR), and the Events extension
(SEP-3415).

## Deliverables
- `startFixture(spec)` returns a scoped Effect that yields `{ url, transcript }`, bound to 127.0.0.1 on a random port.
- Revisions: `2026-07-28` (stateless, `server/discover`, MRTR `input_required`, `CacheableResult`),
  `2025-11-25` (initialize + sessions + server-initiated elicitation), `2024-11-05` over **HTTP+SSE**.
- Facet fixtures: tools (annotations, outputSchema, isError, image/audio content), resources + templates, prompts,
  completions, pagination cursors, listChanged, tasks ext, `io.modelcontextprotocol/ui` (a `ui://` HTML resource),
  skills ext (`skill://`), events ext (poll/push/webhook).
- A fixture OAuth authorization server: CIMD, DCR, refresh, RFC 9207 `iss`.
- A no-network guard. Any non-loopback connection fails the test and names the host.
- A transcript recorder and replayer (JSON-RPC in and out, normalized ids and timestamps) for the golden set.

Allowed dependencies: `@modelcontextprotocol/server` 2.4.0 and `@modelcontextprotocol/sdk` 1.32.2 (only for building fixtures).

## Acceptance
For each fixture, a test proves it advertises exactly the intended facets (`facetsOf` on a hand-written expected snapshot).
Breaks are proven. `bun run check` is green.
