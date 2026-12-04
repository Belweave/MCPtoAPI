# ADR-0014: Web stack and brand

- Status: accepted · Date: 2026-12-03

## Decision
- Dashboard: TanStack Start + React 19 + Tailwind v4 + `@effect/atom-react` (as Executor uses).
- Marketing + docs: **one site, `apps/site`**, TanStack Start + Fumadocs (amended 2026-12-04, owner request; supersedes
  Astro + Starlight). One origin (mcptoapi.com, docs at `/docs`) so SEO authority, the sitemap and AI surfaces are unified,
  and the same stack as the dashboard, deployed natively to Workers via `@cloudflare/vite-plugin`.
- SEO/AEO is a product feature: per-page canonical + OG images, JSON-LD (Organization, SoftwareApplication, TechArticle,
  FAQPage, BreadcrumbList), `sitemap.xml` with lastmod, `robots.txt` with explicit AI-crawler and Content-Signals policy,
  `llms.txt` / `llms-full.txt`, every docs page as raw Markdown (`/docs/<slug>.md` and `Accept: text/markdown`), page
  actions (copy Markdown, open in Claude/ChatGPT/Perplexity), static Orama search, and API reference via
  `fumadocs-openapi`. Pre-launch builds are `noindex` until the owner flips `SITE_INDEXABLE`.
- Per-project API docs: Scalar API Reference + GraphiQL at `{project}.mcptoapi.com/docs`.
- MCP Apps UIs: hosted pages (sandboxed iframe, with MCPtoAPI as the host bridge), an `<mcp-app>` web component, and
  `@mcptoapi/react` `<McpApp/>`.
- Brand: technical-minimal. Tagline: "Any MCP server. Every API." Hero demos: paste a URL and get a live API, and
  Executor as a full REST platform.

## Verification
Journeys for the hero demo. Time-to-API is measured (ADR-0016).
