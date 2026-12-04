# T00: Pattern kit (Effect v4 golden modules)

Stage S0 · Depends on: none · Budget: about 80K tokens

## Goal
Give later subagents 6 small golden modules, each copyable and tested, that show how this repo writes Effect v4.
After this, no brief should need to guess an Effect API.

## Read first
AGENTS.md, ADR-0001, ADR-0013, `packages/ir` (the existing golden module). Effect sources are in
`node_modules/effect/dist/*.d.ts`; grep them instead of guessing.

## Deliverables (in `docs/pattern-kit/`, each module with a test and a break in `packages/testing`)
1. `service-and-layer.md`: a `Context.Service` + `Layer` with a test Layer swap.
2. `tagged-errors.md`: `Schema.TaggedError` domain errors, and mapping them to `problem+json` in one place.
3. `http-route.md`: an `effect/http` HttpRouter route on Node **and** the Cloudflare adapter, plus a test calling it over HTTP.
4. `json-schema-runtime.md`: validate input against a server-supplied JSON Schema with
   `SchemaRepresentation.fromJsonSchemaDocument`, compiled once and cached by snapshot digest. **No `eval` or `new Function`**, because
   Workers forbid them.
5. `testclock.md`: a time-dependent Effect proven with `TestClock`, with no sleeps.
6. `resource-scope.md`: an acquire/release resource (for example a connection) with `Scope`.

## Acceptance
`bun run check` is green. Each module's test has a proven break. Every `.md` file is under 120 lines and links its code.

## Out of scope
Product features.
