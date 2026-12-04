# ADR-0015: AI inside MCPtoAPI is design-time only

- Status: accepted · Date: 2026-12-03

## Decision
- LLMs propose REST resource designs, names, docs and examples at compile time. The output is pinned in the snapshot,
  diffable, and verified by deterministic checks. **The request path never calls a model.**
- A lens-synthesis agent drafts lenses for unusual servers, which are accepted only by transcript conformance.
- Provider-agnostic: there is no default model. Orgs bring keys. We use the `@effect/ai` provider layers.
- Bet for 2027: humans and code-writing agents are both first-class consumers. Every surface ships machine-readable docs,
  deterministic errors, idempotency and readable limit headers.

## Verification
A lint rule forbids model imports in `gateway`. Accepting a synthesized lens requires conformance evidence.
