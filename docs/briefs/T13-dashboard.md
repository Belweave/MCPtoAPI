# T13: Dashboard (`apps/web`)

Stage S5 · Depends on: T10 · Budget: about 140K tokens

## Goal
A TanStack Start + React 19 + Tailwind v4 dashboard, technical-minimal (ADR-0014), entirely on the public management API.

## Deliverables
Sign-in, org switcher, projects, the add-server flow (paste URL → discover → facets shown → claim), per-tool overrides,
the snapshot history with semver diff, API keys, usage per key, audit log, the PQ badge per upstream, Scalar + GraphiQL embeds,
and the hosted MCP Apps UI page (sandboxed iframe + host bridge).

## Acceptance
Playwright journeys against the self-host server with fixtures: add a server, call from Scalar, view a diff. Accessibility tree snapshots are normalized.
