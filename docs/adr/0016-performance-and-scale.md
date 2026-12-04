# ADR-0016: Performance and scale targets

- Status: accepted · Date: 2026-12-03

## Decision
- Gateway overhead p50 < 3 ms and p99 < 15 ms against a loopback upstream. A regression of more than 10% versus main fails the merge.
- Time-to-API under 3 s p95 for 2026-07-28 servers (under 5 s for legacy), excluding upstream OAuth.
- IR → OpenAPI/GraphQL compile under 50 ms for a 500-tool server.
- The gateway Worker has a fixed bundle budget, enforced in CI.
- Capacity planning targets 10k orgs and 1B calls/month by end of 2027.

## Verification
Bench harness in `@mcptoapi/testing`, run on boat.dev with results committed as evidence.
