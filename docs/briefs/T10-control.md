# T10: Control plane (`@mcptoapi/control`)

Stage S4 · Depends on: T05 · Budget: about 150K tokens

## Goal
The public management API (Effect `HttpApi` → OpenAPI) for orgs, projects, servers, snapshots, API keys, overrides and audit,
over `@effect/sql` (SQLite now, with D1/DO-SQLite and Postgres dialects compatible).

## Read first
AGENTS.md, ADR-0008, ADR-0009, ADR-0010, ADR-0011, the `vault` and `ir` exports.

## Deliverables
- Schema and migrations that work unchanged on SQLite (`@effect/sql-sqlite-node`) and DO-SQLite. Every row is tenant-scoped.
- Better Auth 1.7.29: GitHub and Google sign-in, organizations plugin (owner, admin, member), invitations. Sessions only for the dashboard.
- API keys (opaque, hashed by the vault), with per-key tool allowlists. Append-only audit log. Per-key usage counters.
- Project config import/export (`mcptoapi.config.ts` + YAML) via `@mcptoapi/config` (round-trip test).
- The RFC 8628 device-code flow for agent keys.
- The OpenAPI document of this API is generated and snapshot-tested.

## Acceptance
HTTP tests for each resource. A cross-tenant access test fails under a break that removes tenant scoping. Breaks are proven.
