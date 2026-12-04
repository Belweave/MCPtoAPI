# @mcptoapi/web

Dashboard: TanStack Start, React 19, Tailwind v4 and @effect/atom-react.

Design decisions: ADR-0014 in [docs/adr](../../docs/adr).

Rules: see [AGENTS.md](../../AGENTS.md). Tests live in `test/` and reach this package only through its public exports.

Run locally with `bun run dev` from this directory. The default control-plane base is the same-origin `/api`; the sign-in screen accepts another https base, or http on loopback for local development. Server-side discovery validates the bearer token against that base. Set `CONTROL_API_URL` to pin discovery validation to one control-plane deployment.
