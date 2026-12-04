# @mcptoapi/cloud

Hosted cloud: Cloudflare Workers, Durable Objects, Workflows and Queues; infrastructure as code via Alchemy.

Design decisions: ADR-0008 in [docs/adr](../../docs/adr).

## T12a scaffold

`src/worker.ts` builds one Effect `HttpRouter` web handler at module scope and serves only `GET /health` plus a
501 `problem+json` placeholder under `GET /v1/*`. When `@mcptoapi/gateway` exists, replace `AppLive` in the module-scope
`makeWorker(AppLive)` call with the gateway application layer.

The production routing design is one shared Worker for `api.mcptoapi.com` and the project wildcard
`{project}.mcptoapi.com` (Cloudflare route pattern `*.mcptoapi.com/*`). T12a does not enable production routes. The
`staging` stage alone attaches `staging.mcptoapi.com/*` and `*.staging.mcptoapi.com/*`; `dev` and `prod` currently
deploy without zone routes. `alchemy.run.ts` declares stages `dev`, `staging` and `prod`, KV `SNAPSHOTS`/`KEYS`, R2
`BLOBS`, Queue producer `WEBHOOKS`, Workers Rate Limiting `RATE_LIMITER`, and SQLite-backed Durable Object classes
`OrgDO`/`HeldCallDO` (`new_sqlite_classes`, Alchemy's default for new classes). Deploy reads `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` from the process environment through Alchemy's Cloudflare auth provider; never commit values.

Rules: see [AGENTS.md](../../AGENTS.md). Tests live in `test/` and reach this package only through its public exports.
