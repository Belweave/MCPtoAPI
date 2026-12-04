# T04: Surface kit and REST/OpenAPI (`@mcptoapi/surface-kit`, `@mcptoapi/surface-rest`)

Stage S1 · Depends on: T00 · Budget: about 130K tokens

## Goal
Define the surface plugin interface and conformance kit, then compile IR into OpenAPI 3.1 plus a route table. A 500-tool
snapshot compiles in **under 50 ms**.

## Read first
AGENTS.md, ADR-0003, ADR-0005, ADR-0007, `packages/ir`.

## Deliverables
- `SurfaceCompiler` interface: `compile(project: { snapshots, overrides }) → { artifact, routes }`, plus a
  conformance kit every surface must pass (every facet present gets a projection, and no facet that is absent does).
- REST mapping: `/v1/{server}/{tool}` using `httpSemantics` (GET uses query params for flat scalar inputs, otherwise
  `?input=<json>`). Resources are `GET /v1/{server}/resources/{+uri}` and templates become parameterized routes. Prompts are
  `/v1/{server}/prompts/{name}`. Completions are `/v1/{server}/complete`. Overrides are per tool (method, path, rename, hide).
- OpenAPI 3.1: tool JSON Schemas embedded verbatim (with `$ref` lifted into `components`), `problem+json` error
  responses, a `202 input_required` response, SSE (`text/event-stream`) alternates, `Idempotency-Key`, `Link` pagination headers
  and `x-mcptoapi-*` vendor extensions (snapshot digest, facets).
- Route table: a data structure the gateway (T06) turns into an `HttpRouter`. It contains no handlers.

## Acceptance
The generated OpenAPI validates against the 3.1 schema in a test. A conformance test over a T01-shaped snapshot set passes.
The compile benchmark is under 50 ms (paste the output). Breaks are proven.
