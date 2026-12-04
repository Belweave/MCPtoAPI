# ADR-0003: Capability tiers and facets

- Status: accepted · Date: 2026-12-03

## Decision
Facets are derived only from what the server advertised (`facetsOf`):
tier 0 tools · tier 1 structured output, annotations, resources, templates, prompts, completions · tier 2 interactions,
tasks (`io.modelcontextprotocol/tasks`) · tier 3 UI (`io.modelcontextprotocol/ui`), skills
(`io.modelcontextprotocol/skills`), events (`io.modelcontextprotocol/events`) · tier 4 lenses.
v1 ships tiers 0 through 3 plus the Executor lens.

## Verification
"lights facets only from advertised capabilities" in `packages/ir/test/ir.test.ts`. It already caught a real bug: tool
facets lit up on a server that never advertised `tools`.
