# ADR-0002: The Capability IR is a lossless, content-addressed, open model of MCP

- Status: accepted · Date: 2026-12-03

## Context
MCP servers differ wildly. A lowest-common-denominator model would throw away the features that make an API rich.

## Decision
- `ServerSnapshot` (packages/ir) models one observation of one server: protocol version, capabilities (including
  `extensions`), tools, resources, templates, prompts and event types, with `_meta` and JSON Schemas kept verbatim.
- Snapshots are immutable and addressed by `sha256:` of canonical JSON (keys sorted recursively, array order kept).
- The IR is published as an open JSON Schema 2020-12 document (`mcptoapi.com/ir/v0`, from `irJsonSchema()`), so
  third parties can write surfaces and lenses.
- Projects combine N servers. A project version is a set of snapshot digests plus overrides.
- Changes between snapshots are classified with semver. Additive changes are minor and go live. Breaking changes publish `/v2`,
  `/v1` keeps working through shims where possible, and the owner is notified with a changelog.

## Verification
`packages/ir/test/ir.test.ts`: lossless decode, digest stable under key reordering, digest changes when a schema changes.
Each test has a break.
