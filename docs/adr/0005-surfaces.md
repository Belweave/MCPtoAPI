# ADR-0005: Surfaces are compiler plugins; REST and GraphQL shapes

- Status: accepted · Date: 2026-12-03

## Decision
- `surface-kit` defines `SurfaceCompiler<Artifact>`: IR snapshot(s) + overrides go in, an artifact + a route/handler table come out.
  Every surface must pass the conformance kit. New surfaces (TS client, CLI, agent docs, later gRPC/Connect, AsyncAPI,
  Python) are about a day of work each.
- **REST**: `httpSemantics(annotations)`. readOnly → GET (safe, cacheable), idempotent+destructive → DELETE,
  idempotent → PUT, otherwise POST (the MCP defaults). Per-tool overrides come from `mcptoapi.config.ts`/YAML/dashboard.
  OpenAPI 3.1 per project.
- **GraphQL**: namespaced root fields (`query { linear { issues } }`). readOnly → Query, others → Mutation, events
  → Subscription. Types come from `outputSchema`, with a `JSON` scalar fallback and Relay connections for paginated lists.
- Agent-facing outputs per project: `llms.txt`, an Agent Skill (`SKILL.md`), `.d.ts` for code-mode agents.

## Verification
A property test that REST, GraphQL and OpenAPI agree with the IR for every generated snapshot. A compile benchmark: 500 tools in under 50 ms.
