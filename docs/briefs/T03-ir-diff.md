# T03: IR snapshot diff and semver (`@mcptoapi/ir`)

Stage S1 · Depends on: T00 · Budget: about 80K tokens

## Goal
`diffSnapshots(a, b)` returns `{ bump: "major"|"minor"|"patch"|"none", changes: Change[] }`, with JSON Schema
compatibility rules. It runs in under 5 ms for 500-tool snapshots.

## Read first
AGENTS.md, ADR-0002, ADR-0005, `packages/ir`.

## Deliverables
- Tool, resource, template, prompt and event added → minor. Removed → major. A description-only change → patch.
- Input schema: a newly required property, a removed property, a narrowed type or enum, or a new `additionalProperties:false`
  → major. An optional property added → minor. Output schema: removing or narrowing a field → major.
- Annotation change that alters `httpSemantics` → major (the route moves).
- `Change` items are human-readable, since they feed the changelog email and webhook.

## Acceptance
Property tests (Effect `Arbitrary` or fast-check at an exact pin): `diff(a,a).bump === "none"`, and adding a required field is
always major. Breaks are proven. The bench test prints timings.
