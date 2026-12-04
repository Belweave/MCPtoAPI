# T09: Lens runtime and the Executor lens (`@mcptoapi/lens`)

Stage S3 · Depends on: T02 · Budget: about 140K tokens

## Goal
Implement ADR-0006: declarative lenses that transform snapshots and calls, and a built-in Executor lens that turns Executor's
six meta-tools into one first-class tool per app tool.

## Read first
AGENTS.md, ADR-0006, the `packages/ir` and `connector` exports. Executor (grep only): `apps/docs/content/mcp.md`,
`mcp/code-mode.md`, `skills.md`, `packages/mcp/src/implementation/native-catalog.ts`.

## Deliverables
- Lens schema (data): match a server by identity or capabilities; `expand` (a meta-tool listing becomes tools); `scheme` maps
  (`app://`, `skill://`, `ui://`); renames; argument transforms in a tiny pure expression language. No code.
- Executor lens: page through `search`, batch `describe` calls (20 per call), synthesize IR tools at `tools.<app>.<…>` with real input and output
  schemas, route calls through `call`, map `resume` to interactions, and expose `execute` as a guarded tool
  (`x-mcptoapi-guard: code-mode`, off by default).
- A code-lens escape hatch interface only (sandbox execution comes in T12).
- A recorded Executor transcript fixture (from a local Executor or hand-built from the docs) in `@mcptoapi/testing`.

## Acceptance
Replaying the transcript gives expanded tool paths equal to the paths `search` returned. A call through an expanded tool equals
a direct `call`. Breaks are proven.
