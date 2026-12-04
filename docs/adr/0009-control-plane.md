# ADR-0009: Control plane, config and agent setup

- Status: accepted · Date: 2026-12-03

## Decision
- One public management API (Effect `HttpApi` → OpenAPI) used by the dashboard, CLI, SDK and agents. Nothing is private-only.
- Better Auth (self-hostable): orgs with owner, admin and member roles, invitations, audit log and per-key usage analytics.
  Sign-in methods, SSO and SCIM are decided in ADR-0017 (enterprise SSO/SCIM are wired but off, per-org flag).
- Config as code: `mcptoapi.config.ts` (`defineProject`) or YAML. `mcptoapi deploy` syncs it, and the dashboard exports it.
- Agent-first setup with no MCP server: `mcptoapi.com/llms.txt` + an Agent Skill + `npx mcptoapi`. The agent gets its own
  scoped key through an RFC 8628 device code that the user approves.
- Onboarding: paste a URL and get an ephemeral 24h project, then claim it by signing in. The demo is guarded by an SSRF/egress
  policy, rate limits and Turnstile.

## Verification
The OpenAPI document of the management API is snapshot-tested. CLI journeys run against a local server.
