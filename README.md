# MCPtoAPI

**Any MCP server. Every API.**

Paste an MCP server URL and get REST + OpenAPI 3.1, GraphQL, typed SDKs, webhooks and SSE: versioned, and hosted at
the edge or on your own infrastructure.

MCPtoAPI is the reverse of [Executor](https://executor.sh). Executor turns APIs into tools for agents, and MCPtoAPI
turns any MCP server (Executor included) back into APIs for software and for agents that write code.

> Status: foundation. Nothing here is usable yet. See [docs/architecture.md](docs/architecture.md).

## Why it's a compiler, not a proxy

Every MCP server is read into one **Capability IR**: a lossless model of its tools, resources, prompts, events, UIs and
skills. Each output surface is compiled from that IR. REST, GraphQL and the SDKs therefore never drift apart, every change
upstream becomes a diffable, semver-versioned snapshot, and new surfaces are plugins.

## Layout

| Path | What |
| --- | --- |
| `packages/ir` | Capability IR (open spec), content-addressed snapshots, HTTP semantics, capability facets |
| `packages/connector` | Upstream MCP client: protocol 2024-11-05 through 2026-07-28, OAuth (CIMD/DCR) |
| `packages/lens` | Declarative per-server adapters (the Executor lens ships built in) |
| `packages/surface-*` | Surface compilers: REST/OpenAPI, GraphQL, and the conformance kit |
| `packages/gateway` | Data plane: auth, policy, validate, call, map results, interactions, SSE |
| `packages/vault` | Symmetric-only, post-quantum-conservative credential encryption |
| `packages/control` | Control plane and the public management API |
| `packages/ports` | Bring-your-own services: email, models, telemetry, storage |
| `packages/sdk` | `@mcptoapi/sdk`: embed the gateway in any app; re-exported by the publishable CLI package |
| `apps/*` | cloud (Cloudflare), server (Docker), web (dashboard), marketing, docs, cli |

## Develop

```sh
bun install
bun run check
```

Rules for humans and agents: [AGENTS.md](AGENTS.md).

## License

MIT
