# @mcptoapi/gateway

Data plane on Effect HttpRouter. Pipeline: auth, policy, validate, call, result mapping. Also handles interactions (MRTR), SSE, idempotency, caching and rate limits.

Design decisions: ADR-0007, ADR-0008 in [docs/adr](../../docs/adr).

Rules: see [AGENTS.md](../../AGENTS.md). Tests live in `test/` and reach this package only through its public exports.
