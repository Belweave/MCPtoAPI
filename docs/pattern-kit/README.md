# Pattern kit: how this repo writes Effect v4

Six golden modules in [`packages/pattern-kit`](../../packages/pattern-kit/src). Each is tested in
[`pattern-kit.test.ts`](../../packages/pattern-kit/test/pattern-kit.test.ts) and has a proven break. Copy them; do not
guess Effect APIs. When unsure of a signature, grep `node_modules/effect/dist/**/*.d.ts` (Effect 4.2.0).

Imports: `effect` (core), `effect/http` (HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, ProblemDetails),
`effect/testing` (TestClock), `effect/crypto` (Aead, Digest, Kdf), `effect/http-api` (control plane only).

## 1. Service and layer: [service.ts](../../packages/pattern-kit/src/service.ts)

```ts
export class BlobStore extends Context.Service<BlobStore, { get: ...; put: ... }>()("@mcptoapi/pkg/BlobStore") {}
export const BlobStoreMemory = Layer.sync(BlobStore, () => BlobStore.of({ ... }));
```
Consumers `yield* BlobStore`. Programs pick an implementation with `Effect.provide(layer)`. Tests swap layers
(`Layer.succeed(BlobStore, BlobStore.of(...))`), never imports. Keys are `@mcptoapi/<package>/<Name>`.

## 2. Tagged errors to problem+json: [errors.ts](../../packages/pattern-kit/src/errors.ts)

`class X extends Schema.TaggedError<X>()("X", { ...fields }) {}`, then `yield* new X({...})`. Never `throw`.
One exhaustive `toProblem(error)` per package maps every error to RFC 9457 (`type` under
`https://mcptoapi.com/problems/`). A new error without a mapping is a compile error.

## 3. HTTP routes on Workers, Node and tests: [http.ts](../../packages/pattern-kit/src/http.ts)

```ts
const AppLive = Layer.mergeAll(HttpRouter.add("GET", "/health", ...), HttpRouter.add("POST", "/v1/:x", handler))
  .pipe(Layer.provide(HttpServer.layerServices));
const app = HttpRouter.toWebHandler(AppLive);      // Workers: build at module scope; fetch: app.handler
// Node: HttpRouter.serve(AppLive) provided with NodeHttpServer.layer(createServer, { port }) from @effect/platform-node
```
Handlers read `HttpRouter.params` and `HttpServerRequest.HttpServerRequest`, fail with domain errors, and end with
`Effect.catchTags({...: respondProblem})` so errors leave as `ProblemDetails.toResponse(toProblem(e))`.
**Tests call `app.handler(new Request(...))`**: real HTTP semantics, no socket, no network. `await app.dispose()` after.
On Workers, layer construction must not do request-time I/O (bindings come from `cloudflare:workers` `env`).

## 4. Runtime JSON Schema without eval: [json-schema.ts](../../packages/pattern-kit/src/json-schema.ts)

Server-supplied schemas are normalized (`JsonSchema.fromSchemaDraft07` / `fromSchemaDraft2020_12`) and imported with
`SchemaRepresentation.fromJsonSchemaDocument(doc, { patterns: "ignore" })`. Never Ajv codegen, `eval` or
`new Function` (Workers forbid them). Upstream regexes are never executed. Validation is advisory: if import fails, or
patterns sit inside `oneOf`, the validator is `passthrough` and the upstream decides. Cache compiled validators by
`${snapshotDigest}#${tool}` (`makeValidatorCache`).

## 5. Time: [ttl-cache.ts](../../packages/pattern-kit/src/ttl-cache.ts)

Read time only through `Clock.currentTimeMillis` (the lint diagnostics reject `Date` inside Effects). Tests use
`TestClock.adjust("999 millis")` from `effect/testing`. No sleeps, no polling, no real timers.

## 6. Scoped resources: [scoped.ts](../../packages/pattern-kit/src/scoped.ts)

Upstream sessions, SSE streams and sockets are `Effect.acquireRelease(acquire, release)` used inside
`Effect.scoped(...)` (or a Layer's scope). Release runs on success, failure and interruption; tests assert it.

## Testing checklist

- `it.effect` from `@effect/vitest` for Effects; plain `it` + `async` only for Promise edges (web handlers).
- Import packages by name (`@mcptoapi/x`). Every test file gets `test/breaks/<file>.<label>.patch` + `.json`.
- Build breaks by editing `src`, `git diff > test/breaks/...patch`, `git checkout -- src`. One real mistake per break.
