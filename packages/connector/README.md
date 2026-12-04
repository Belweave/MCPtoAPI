# @mcptoapi/connector

Upstream MCP client. Puts the official SDK v2 (2026-07-28, 2025-11-25) and v1 (2024-11-05 to 2025-06-18, plus HTTP+SSE) behind one Effect service. Handles discovery into IR, OAuth (CIMD first, DCR fallback) and the PQ TLS posture probe.

Design decisions: ADR-0004, ADR-0011 in [docs/adr](../../docs/adr).

Rules: see [AGENTS.md](../../AGENTS.md). Tests live in `test/` and reach this package only through its public exports.
