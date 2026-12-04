# T14: CLI and agent setup (`apps/cli`, published as `mcptoapi`)

Stage S5 · Depends on: T10, T11 · Budget: about 90K tokens

## Goal
`npx mcptoapi <url>` runs a local gateway in about a second. `mcptoapi login` uses the device code (RFC 8628). `deploy`, `call`,
`events tail` and `gen ts` (the TS client from the IR) are all included.

## Deliverables
The CLI on `@effect/platform-node`, an Agent Skill (`SKILL.md`) and `llms.txt` content for agent-first setup (ADR-0009),
and JSON output for every command.

## Acceptance
CLI journeys against the self-host server. `gen ts` output typechecks against a fixture snapshot. The package is never published without the owner's go-ahead.
