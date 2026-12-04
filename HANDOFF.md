# Handoff (2026-12-04)

For the next agent picking up MCPtoAPI. Read this, then `AGENTS.md`, `docs/architecture.md`, the ADRs in `docs/adr`
and the briefs in `docs/briefs`. The repo is the source of truth; this file says where things stand and how the owner
likes to work.

## What this is

MCPtoAPI compiles any MCP server into APIs: REST + OpenAPI 3.1, GraphQL, typed SDKs, webhooks and SSE. Hosted cloud on
Cloudflare Workers plus a self-host Docker image. Public repo: https://github.com/Belweave/MCPtoAPI. Domain: mcptoapi.com.

## State of `main`

Merged: briefs T00 to T15 and the release tooling (#22). In product terms:

- **Core:** lossless capability IR, connector (2026-07-28 plus legacy MCP revisions, stdio in self-host only), REST/OpenAPI
  surface, GraphQL compiler (artifacts only, not served yet), vault (symmetric only), Executor lens.
- **Gateway:** API keys with allowlists, rate limits, idempotency, SSE, problem+json, sealed MRTR continuations
  (`/v1/interactions/{token}`), tasks over REST with sealed handles, `x-mcptoapi-guard` code-mode scope enforcement.
- **Control plane:** the public management API (Effect HttpApi → OpenAPI) for orgs, projects, servers, snapshots, keys
  (with scopes), credentials, audit and usage, plus `POST /orgs/:orgId/discover`. Auth today: bootstrap admin token and
  RFC 8628 device tokens. **No user accounts yet** (T17).
- **Self-host server** (`apps/server`): one Node process, SQLite or Postgres, `/v1/try` with SSRF guard and rate limits,
  device login (`/oauth/device/*`, `/oauth/token`, `/oauth/revoke`).
- **Cloud** (`apps/cloud`): gateway and `/v1/try` on Workers + KV + DOs, deployed with Alchemy. No control plane on cloud
  yet (T18).
- **Dashboard** (`apps/web`): sign-in with the admin token, orgs, projects, add server via discover, keys. Built and
  tested, **not deployed** (T18). The site's Sign in button points at `/sign-in`, which mcptoapi.com does not serve yet.
- **CLI** (`apps/cli`, npm `mcptoapi`, re-exports `@mcptoapi/sdk`): `npx mcptoapi <url>`, `login`/`logout`, `deploy`,
  `call`, `events tail`, `gen ts`, `--json` everywhere, `SKILL.md`.
- **Site** (`apps/site`): TanStack Start + Fumadocs, brand v3 (OpenMono, ink and chrome yellow, square corners), one
  persistent header, try box, copy-prompt-for-agent, OG cards. Pre-launch builds are noindex.

`bun run check` is the gate: versions, lint, typecheck, 156+ tests in shuffled order, the gateway overhead bench, the
500-tool compile bench (OpenAPI about 2 ms, GraphQL about 5 ms against a 50 ms budget) and 74+ proven breaks.

## Live

| What | Where | State |
| --- | --- | --- |
| Staging site | https://staging.mcptoapi.com | latest main, noindex |
| Staging API | https://api-staging.mcptoapi.com | latest main; `/v1/try` verified with DeepWiki |
| Production | mcptoapi.com | **not deployed from current main**; owner tests staging first |
| Docker | `ghcr.io/belweave/mcptoapi:latest` | public, linux/amd64 + linux/arm64, from a manual run |
| npm | `mcptoapi` | **unclaimed**: the owner's npm account is on a 72h hold (used a recovery code) until about 2026-12-07 |

## Release flow (RELEASING.md)

`bun run release major|minor|patch` on a clean `main` bumps the publishable manifest (apps/cli, currently 0.0.0, so
`minor` gives 0.1.0), commits, tags and prints `git push origin main vX.Y.Z`. The tag publishes npm from CI with
provenance through npm trusted publishing (no token) and pushes GHCR `:X.Y.Z`, `:X.Y`, `:latest`.

Before the first tag:
1. Claim the npm name (a one-time T3 scheduled task, "Claim the mcptoapi npm name", runs 2026-12-07 20:30 UTC and asks
   the owner to approve in the browser). The owner signs in with **passkeys only**: run `npm publish --auth-type=web`
   and send them the URL. Never ask for a 6-digit code.
2. The owner configures trusted publishing on the npm package page (repo Belweave/MCPtoAPI, workflow `release.yml`).
3. The owner approved npm and GHCR publishing. Still tell them before pushing the first `v0.1.0` tag.

Versioning: internal 0.x; keep incrementing. No 1.0.0 in 2026.

## How the owner works

- Ask with the AskUserQuestion tool, one or more focused questions, a recommended option first and marked
  "(Recommended)". Don't ask in plain chat when a choice is needed.
- Deploy freely to staging (staging.mcptoapi.com, api-staging.mcptoapi.com, workers.dev). **Ask before production**,
  announcements, or anything outward-facing.
- Quality bar: "don't settle for slop". Site copy is short, no em dashes, copyable code blocks, high contrast.
- Build for the first public version as if it will be ready; no "coming soon" labels.
- Delegation: bounded briefs to Devin SWE-2.1 High through T3 `delegate_task` (provider `acpRegistry_devin`, model
  `swe-2-1-medium`, options `thought_level: high`, `mode: bypass`, `isolation: worktree`). Review every PR yourself
  before merging. Devin's PRs passed their own checks every time and still needed security fixes every time: tokens or
  handles not bound to the key that created them, follow-up calls skipping access checks, unauthenticated endpoints
  without rate limits, secrets written world-readable, endpoints that trust a URL from the request body. Look for those.
- Commits: identity `Preetham Kyanam <37784174+pkyanam@users.noreply.github.com>` (set via `GIT_AUTHOR_*`/`GIT_COMMITTER_*`
  env vars in worktrees), trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. PR bodies end with
  "🤖 Generated with [Claude Code](https://claude.com/claude-code)". Squash-merge. `main` is not branch-protected.

## Operations

- **Secrets** live only in the gitignored root `.env.local` (mode 600) and as Cloudflare secrets. Load with
  `set -a; source .env.local; set +a`. Never print or commit them.
- **Cloud deploy:** run from the main checkout, not a worktree, because Alchemy's state is in `apps/cloud/.alchemy`.
  `cd apps/cloud && bun run deploy:staging`.
- **Site deploy:** `cd apps/site && VITE_API_BASE=https://api-staging.mcptoapi.com bun run deploy:staging`.
- **Docker:** `gh workflow run docker.yml --ref main` pushes `:latest` and `:sha-<commit>`; tags push semver tags.
- **Screenshots:** Helium headless, a fresh `--user-data-dir` each run:
  `/Applications/Helium.app/Contents/MacOS/Helium --headless=new --user-data-dir=<new dir> --hide-scrollbars --window-size=1440,900 --virtual-time-budget=4000 --screenshot=<png> <url>`.
- **PostHog** project "MCPtoAPI" (id 790244, US). Sentry is not used.
- **AgentMail** is connected as an MCP in this environment and is the cloud mailer (ADR-0017). The owner wants its API key
  scoped to inboxes once the mcptoapi.com sending domain verifies.

## Gotchas

- Breaks: stage the source, edit it, `git diff -- <file> > test/breaks/<name>.<label>.patch`, `git checkout -- <file>`.
  `bun run test:breaks` needs a clean tree. Refactors make old patches stale; regenerate them.
- Timing assertions do not belong in the parallel vitest run (22 workers on a 4-core runner). Budgets live in
  `bench:gateway` and `bench:compile`, which run serially.
- Vite builds inside tests need an explicit hook timeout on CI.
- GitHub Actions: `github.ref_name` is `NN/merge` on PRs, which is not a valid image tag.
- OG images on Workers need TTF bytes passed through the `fonts` option; WOFF2 and CSS URLs fall back.
- Better Auth on D1 has no interactive transactions (it uses `batch()`); on Workers, never hold a pooled DB client at
  module scope.
- Tests are shuffled every run, so each test creates its own org, project and keys.

## Decided in the closing interview (2026-12-04)

- ADR-0010 amended: verifying classical signatures from external identity protocols (OIDC, SAML, WebAuthn) is allowed;
  our own crypto stays symmetric or hybrid-PQ.
- ADR-0017 (new): Better Auth in one `@mcptoapi/auth` package for both hosts (D1 on cloud, SQLite/Postgres on self-host).
  On at launch: GitHub, Google, email codes, passkeys. Wired but off: email+password, magic link, 2FA, enterprise SSO
  (OIDC+SAML, per-org flag, DNS domain verification), SCIM, admin. Personal org on sign-up claims recent try projects.
  Mailer port: AgentMail on cloud, SMTP on self-host. Auth secret derived from the root key.
- Next session builds accounts and the hosted control plane first.

## Next steps, in order

1. **T17 accounts** (`docs/briefs/T17-accounts.md`): `@mcptoapi/auth`, Mailer port, org-scoped management auth,
   personal orgs and claiming, dashboard sign-in and `/device` approval, on self-host.
2. **T18 hosted control plane** (`T18-hosted-control-plane.md`): control API + auth on Workers (D1 + per-org DO),
   scoped cloud keys, SSRF guard on cloud discover, dashboard deployed to staging and routed, Turnstile on `/v1/try`.
3. In parallel with T17: **T19 GraphQL serving** and **T16 events and service ports**.
4. **T20 upstream OAuth credentials** after T17.
5. Claim npm (Dec 7), configure trusted publishing, cut `v0.1.0`, then ask the owner about a production deploy once
   staging has accounts.

Open follow-ups too small for a brief: the CLI device `verification_uri` is always `http://<host>` (use the forwarded
proto behind a trusted proxy); the self-host device-authorization table is created at startup instead of by a
migration; device tokens share the API-key pepper (add domain separation); the dashboard and site duplicate `brand.tsx`
and the fonts (a shared package would remove the copies).
