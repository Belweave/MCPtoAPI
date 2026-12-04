# T18: Hosted control plane and dashboard on staging

Stage S6 · Depends on: T12, T17 · Budget: about 150K tokens

## Goal
Staging becomes a product people can sign up for: the management API, accounts and the dashboard run on Cloudflare.

## Read first
AGENTS.md, ADR-0008, ADR-0009, ADR-0017, `apps/cloud` (alchemy.run.ts, worker.ts, ports.ts, try.ts), `packages/control`,
`packages/auth`, `apps/web`, `apps/site/src/components/site-header.tsx` (`appUrl`).

## Deliverables
- The control API and `@mcptoapi/auth` on the cloud Worker: auth tables in D1 (`mcptoapi-<stage>-auth`); tenant rows per
  ADR-0008 (per-org SQLite in the existing OrgDO, with D1 or KV only for global lookups such as key hash → org). If the
  per-org DO layout does not fit, stop and propose an ADR amendment instead of routing around it.
- Gateway keys on cloud carry scopes (code-mode guard) and allowlists from the control plane, replacing the KV-only keys.
- `POST /orgs/:orgId/discover` on cloud enforces the same private-network/SSRF policy as `/v1/try`.
- Deploy `apps/web` to staging (its own Worker via Alchemy) and route `staging.mcptoapi.com/sign-in`, `/app*` and
  `/device` to it, so the site's Sign in button works. Same for prod later, behind the owner's go-ahead.
- Turnstile on anonymous `/v1/try` (ADR-0009), on staging first.

## Acceptance
Worker tests over HTTP (Miniflare/local D1): sign-up, claim, add a server, mint a scoped key, call through the gateway.
A staging deploy journey is recorded in the PR (URLs and responses, no secrets). Breaks proven.
