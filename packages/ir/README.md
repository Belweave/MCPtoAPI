# @mcptoapi/ir

Capability IR: a lossless model of MCP capabilities in Effect Schema. Exports a JSON Schema (open spec, mcptoapi.com/ir/v0), content-addressed snapshots and semver diffing.

Design decisions: ADR-0002, ADR-0003 in [docs/adr](../../docs/adr).

Rules: see [AGENTS.md](../../AGENTS.md). Tests live in `test/` and reach this package only through its public exports.
