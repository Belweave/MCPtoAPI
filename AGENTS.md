# Working on MCPtoAPI

MCPtoAPI compiles MCP servers into APIs: REST + OpenAPI 3.1, GraphQL, typed SDKs, webhooks and SSE.
Read [docs/architecture.md](docs/architecture.md) first. Every decision there has an ADR in [docs/adr](docs/adr). If your
change contradicts an ADR, stop and say so. Do not route around it.

## Boundaries

- **Effect v4 inside, Promises at public edges.** Packages compose Effects directly. Only `@mcptoapi/sdk` (packages/sdk,
  re-exported by the published `mcptoapi` package in apps/cli), the CLI's user-facing API and React components expose plain values and Promises. Copy the patterns in `packages/ir`, the
  golden reference module, and in [docs/pattern-kit](docs/pattern-kit/README.md) (code in `packages/pattern-kit`).
- **Layering is one-way:** `ir` ← `lens` ← `surface-*` ← `gateway` ← `apps/*`. `connector` depends only on `ir`.
  `vault`, `ports` and `config` depend on nothing internal except `ir`. Never import an app from a package.
- **The IR is lossless.** Never drop or rewrite a field the server sent (including `_meta`, extension payloads and JSON
  Schemas). Surfaces derive. The IR records.
- **Facets light up only from advertised capabilities** (`facetsOf`). Never infer a capability the server did not
  advertise.
- **Runtime is deterministic.** LLMs are used only at design time, and their output is pinned in snapshots and verified
  (ADR-0015). No model calls on the request path.
- **No RSA or classical ECC in our own crypto** (ADR-0010). Symmetric 256-bit primitives and hashes by default. Any
  public-key step must be hybrid PQ.
- **Server-specific behavior lives only in lenses** (`packages/lens`). The core stays generic.

## Tests

- **Through the public surface only.** A test imports the package by its name (`@mcptoapi/ir`), never `../src/...`.
  Apps are tested over HTTP, GraphQL, the CLI or the SDK.
- **Every test ships a break.** For `test/<name>.test.ts`, add `test/breaks/<name>.<label>.patch` (a change to *source*
  that models a real mistake) plus `<name>.<label>.json` with `{ "fails": "<exact test title>", "why": "..." }`.
  `bun run test:breaks` applies each patch and requires that test to fail. A test that cannot fail is decoration.
- **No network.** Tests talk only to loopback fixture servers from `@mcptoapi/testing`. Never the internet.
- **One clock, owned by the test.** Use Effect `TestClock`. Never sleep, poll or retry. Timeouts only detect hangs.
- **Same commit, same result.** No retries, no `.skip`, `.only` or `.todo`. Order is shuffled every run.
- **Never bend a test to pass.** If the product is wrong, fix the product. If the test is wrong, fix it in its own commit
  and say why.

## Dependencies

- **Exact versions only** (`bun run versions:check`). `bunfig.toml` refuses versions under 24h old.
- Add a dependency only with a line in the PR saying why the platform or an existing dependency can't do it.
  Prefer `effect` modules (`effect/crypto`, `effect/ai`) and Web platform APIs.

## Gates (run before every commit)

```sh
bun run check   # versions, lint, typecheck, test, breaks
```

Performance gates (ADR-0016) join `check` once the gateway exists: overhead p50 < 3 ms / p99 < 15 ms against a
loopback upstream, compile time under 50 ms for a 500-tool server, and a fixed gateway bundle budget.

## Commits

One idea per commit. The message says what changed and how it was verified. Never commit `reference/`, `.env*` or
anything secret.
