# ADR-0001: Effect v4 inside, Promises at public edges

- Status: accepted · Date: 2026-12-03

## Context
The product is mostly typed error mapping (MCP errors → HTTP status/problem+json), resource lifetimes (connection
pools, streams) and schema work (JSON Schema ↔ runtime validation). Executor (our reference, `reference/executor`)
uses Effect v4 in about 79% of its source files and plain Promises at its public SDK boundaries.

## Decision
TypeScript 7 (native `tsc`) + Effect 4.x in all packages. Public edges stay plain: the `mcptoapi` npm package, the CLI's
programmatic API and the React components. Use bun workspaces + Turborepo, and Node 26 as the server runtime. The
gateway runs on Cloudflare Workers and Node from the same code via `@effect/platform-*`. HTTP is Effect platform everywhere
(dynamic `HttpRouter` in the data plane, `HttpApi` in the control plane). We don't use Hono, so there is one HTTP stack and one error model.

## Consequences
Implementation subagents may have little Effect v4 training data, so we de-risk with a pattern kit (golden modules,
`packages/ir` first), vendored Effect docs and the `@effect/tsgo` language-service diagnostics as typecheck errors.

## Verification
`bun run typecheck` with the Effect diagnostics in `tsconfig.base.json` set to error (floating effects, leaking requirements,
global fetch/console/Date in Effect).
