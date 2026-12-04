# ADR-0013: Verification policy

- Status: accepted · Date: 2026-12-03

## Decision
Adopted from Executor and the /delusional-prompts contract:
- Every test ships a break (`scripts/check-breaks.ts`).
- No network: tests reach only loopback fixtures from `@mcptoapi/testing`.
- One clock owned by the test. No sleeps, polling or retries. Order is shuffled.
- Tests go through public surfaces only.
- Dependencies use exact versions, and `bunfig.toml` refuses versions under 24h old.
- **Conformance zoo**: a fixture server per protocol revision and per facet. **Golden set** (recorded transcripts): Executor,
  Linear, GitHub, Notion, Sentry, Stripe, Cloudflare, the reference `everything`/filesystem/memory/fetch servers,
  AgentMail, Nightmail.
- CI runs on GitHub Actions, with heavy suites on boat.dev.

## Verification
`bun run check` runs every gate.
