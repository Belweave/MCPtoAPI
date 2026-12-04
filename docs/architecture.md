# MCPtoAPI architecture

Status: v0, written 2026-12-03 from the founding interview. The source of truth for agents and humans. Decisions are in
[adr/](adr). This file is the map.

## One sentence

MCPtoAPI reads any MCP server into a lossless **Capability IR**, compiles that IR into API **surfaces** (REST + OpenAPI
3.1, GraphQL, SDKs, CLI, agent docs), and serves them from a deterministic **gateway** that turns HTTP calls back into
MCP calls.

## Shape

```
 upstream MCP servers                      MCPtoAPI                                         consumers
 ─────────────────────   ┌───────────────────────────────────────────────────────────┐   ─────────────────
 2026-07-28 (stateless)  │ connector   SDK v2 + v1 behind one Effect service          │   apps, backends
 2025-11-25 … 2024-11-05 │             server/discover | initialize → IR              │   agents writing code
 HTTP+SSE (legacy)       │             OAuth: CIMD → DCR; PQ TLS posture probe        │   Zapier / n8n / Retool
 stdio (self-host only)  ├───────────────────────────────────────────────────────────┤   browsers (UIs, SSE)
 Executor ─────────────▶ │ lens        declarative per-server adapters                │
                         │             (Executor: meta-tools → first-class tools)     │
                         ├───────────────────────────────────────────────────────────┤
                         │ ir          ServerSnapshot (lossless, content-addressed)   │
                         │             facets: tools … ui · skills · events           │
                         │             semver diff between snapshots                  │
                         ├───────────────────────────────────────────────────────────┤
                         │ surfaces    rest (OpenAPI 3.1) · graphql · ts-client · cli │
                         │             agent docs (llms.txt, SKILL.md, .d.ts)         │
                         │             surface-kit: plugin interface + conformance    │
                         ├───────────────────────────────────────────────────────────┤
                         │ gateway     authN → policy → validate → call → map result  │──▶ JSON / bytes /
                         │             interactions (MRTR) · tasks · SSE · events     │    problem+json /
                         │             idempotency · cache (ttlMs/cacheScope) · RL    │    202 input_required
                         ├───────────────────────────────────────────────────────────┤
                         │ control     orgs · projects · keys · snapshots · audit     │
                         │             one public management API (OpenAPI)            │
                         │ vault       symmetric envelope crypto, no RSA/ECC          │
                         │ ports       BYO email · models · OTLP (MCP-backed adapter) │
                         └───────────────────────────────────────────────────────────┘
```

## The IR and its facets (ADR-0002, ADR-0003)

MCP has a guaranteed core plus negotiated facets, so the IR models MCP itself without loss, and every surface lights up only
for what the server advertised:

| Tier | Facets | Surface projection |
| --- | --- | --- |
| 0 universal | tools | `POST /v1/{server}/{tool}`, GraphQL field |
| 1 common | structured output, annotations, resources, templates, prompts, completions | typed JSON, REST verbs, `GET` resources, `/prompts`, `/complete` |
| 2 interactive | interactions (MRTR / elicitation), tasks, progress | `202` + `inputRequests`, `/tasks/{id}`, SSE |
| 3 extensions | MCP Apps UI, Skills, Events | hosted UI pages + `<mcp-app>`, `/skills`, webhooks + SSE |
| 4 lenses | server-specific (Executor) | meta-tool expansion into per-tool endpoints, code-mode endpoint |

## Request path, efficiency first (ADR-0008)

```
request → shared gateway Worker
  snapshot   isolate LRU → KV → R2           (immutable, content-addressed)
  api key    isolate LRU → KV                (opaque, hashed)
  credential KV ciphertext → decrypt in-request (vault)
  ratelimit  Workers Rate Limiting binding   (DO token bucket only for strict quotas)
  upstream   direct fetch for 2026-07-28 servers: no Durable Object hop
Durable Objects wake only for: org DB writes, legacy stateful sessions, event streams, strict quotas,
legacy interactions. An idle tenant costs storage only.
```

Self-host runs the same packages in one Node process with SQLite (Postgres opt-in) and an in-process job runner.

## Targets (ADR-0016)

- Gateway overhead p50 < 3 ms and p99 < 15 ms (loopback upstream, merge-gated).
- Paste URL → working docs + first call in under 3 s p95 for 2026 servers (under 5 s for legacy).
- Compiling a 500-tool server takes under 50 ms. The gateway bundle has a fixed budget.
- Designed for 10k orgs and 1B calls/month by end of 2027.

## Build stages (about one week, run in parallel by bounded subagents in separate sessions)

| Stage | Delivers | Proof |
| --- | --- | --- |
| S0 foundation | monorepo, rules, IR golden module, ADRs, pattern kit | `bun run check` green, breaks proven |
| S1 core compile | connector (fixtures + 2026/legacy), IR snapshots and diff, surface-kit, surface-rest | conformance zoo: REST ≡ IR |
| S2 gateway | Effect HttpRouter data plane, result mapping, interactions, SSE, idempotency, vault | overhead bench gate |
| S3 graphql + lens | surface-graphql, lens runtime, Executor lens | REST ≡ GraphQL ≡ IR property test; Executor golden transcripts |
| S4 cloud + self-host | Alchemy infra, Workers/DOs, Docker image, control API, Better Auth | deploy to staging; journeys |
| S5 product | dashboard, site (marketing + Fumadocs docs), Scalar/GraphiQL, hero demo, CLI, agent setup | time-to-API < 3 s measured |
| S6 accounts + launch | Better Auth accounts (ADR-0017), hosted control plane + dashboard, GraphQL serving, events, upstream OAuth | sign-up → claim → call on staging |

Out of scope for the beta: billing, SSO/SCIM, Python client, desktop app, public catalog.

Bounded implementation tasks for each stage: [briefs/](briefs/README.md).
