# ADR-0014: Web stack and brand

- Status: accepted · Date: 2026-12-03

## Decision
- Dashboard: TanStack Start + React 19 + Tailwind v4 + `@effect/atom-react` (as Executor uses).
- Marketing: Astro. Docs: Astro Starlight with `llms.txt`.
- Per-project API docs: Scalar API Reference + GraphiQL at `{project}.mcptoapi.com/docs`.
- MCP Apps UIs: hosted pages (sandboxed iframe, with MCPtoAPI as the host bridge), an `<mcp-app>` web component, and
  `@mcptoapi/react` `<McpApp/>`.
- Brand: technical-minimal. Tagline: "Any MCP server. Every API." Hero demos: paste a URL and get a live API, and
  Executor as a full REST platform.

## Verification
Journeys for the hero demo. Time-to-API is measured (ADR-0016).
