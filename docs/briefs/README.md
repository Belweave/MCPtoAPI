# Subagent briefs

Bounded tasks for implementation subagents (SWE-2.1 High via Devin, run in separate sessions). Design decisions
are already made in [../adr](../adr); a brief never re-decides them. Each brief is sized to fit a **100-150K token
context**: read only what the brief lists, use `grep` before opening big files, and stop and hand back when done.

## Rules for every brief

1. Work on branch `t/<id>-<slug>` from the latest `main`, and open one PR per brief. Never push to `main`.
2. Read `AGENTS.md`, `docs/architecture.md`, the ADRs the brief names, and `packages/ir` (the golden module). Nothing else
   unless the brief lists it.
3. Follow the AGENTS.md test rules: test only through public surfaces, give every test a break, no network, an owned clock.
4. Add dependencies only at **exact** versions published at least 24h ago, and only those the brief allows. Anything else needs a
   line in the PR explaining why.
5. If an ADR looks wrong, don't route around it. Write the objection in the PR description and implement the ADR as written.
6. Executor reference (sparingly, read-only): `git clone --depth 1 -b v2 https://github.com/UsefulSoftwareCo/executor
   reference/executor` (gitignored). Use `grep`; do not read whole directories.
7. The PR description ends with the report block:

```
Target:   <the brief's numeric target>
Result:   <measured result>
Evidence: <commands + key output lines>
Not done: <what and why>
Risks:    <what could still be wrong>
```

8. Hand back with one last line: `PR <url>, head <sha>, checks <state>`.

## Dependency graph

```
T00 pattern kit ─┬─▶ T01 fixture zoo ─▶ T02 connector ─┬─▶ T06 gateway core ─▶ T07 interactions+tasks
                 ├─▶ T03 IR diff/semver                │         │                  │
                 ├─▶ T04 surface-kit + REST ───────────┘         ├─▶ T08 GraphQL     ├─▶ T16 events + ports
                 ├─▶ T05 vault ──────────────────────────────────┼─▶ T10 control ─┬─▶ T11 self-host server
                 └─▶ T09 lens + Executor lens (after T02)        │                ├─▶ T12 cloud (Workers)
                                                                 │                ├─▶ T13 dashboard
                                                                 │                └─▶ T14 CLI + agent setup
                                                                 └────────────────────▶ T15 marketing + docs + hero demo (after T12)
```

These can run in parallel once T00 lands: T01, T03, T04, T05. After T01: T02. After T02 and T04: T06 and T09.

| ID | Stage | Brief | Depends on |
| --- | --- | --- | --- |
| T00 | S0 | [Pattern kit](T00-pattern-kit.md) | none |
| T01 | S1 | [Fixture MCP server zoo](T01-fixture-zoo.md) | T00 |
| T02 | S1 | [Connector](T02-connector.md) | T01 |
| T03 | S1 | [IR diff and semver](T03-ir-diff.md) | T00 |
| T04 | S1 | [Surface kit and REST/OpenAPI](T04-surface-rest.md) | T00 |
| T05 | S2 | [Vault](T05-vault.md) | T00 |
| T06 | S2 | [Gateway core](T06-gateway-core.md) | T02, T04 |
| T07 | S2 | [Interactions and tasks](T07-interactions.md) | T05, T06 |
| T08 | S3 | [GraphQL surface](T08-graphql.md) | T04, T06 |
| T09 | S3 | [Lens runtime and Executor lens](T09-lens-executor.md) | T02 |
| T10 | S4 | [Control plane](T10-control.md) | T05 |
| T11 | S4 | [Self-host server](T11-server.md) | T06, T10 |
| T12 | S4 | [Cloud on Workers](T12-cloud.md) | T06, T10 |
| T13 | S5 | [Dashboard](T13-dashboard.md) | T10 |
| T14 | S5 | [CLI and agent setup](T14-cli.md) | T10, T11 |
| T15 | S5 | [Marketing, docs, hero demo](T15-site.md) | T12 |
| T16 | S5 | [Events out and service ports](T16-events-ports.md) | T06, T10 |
| T17 | S6 | [Accounts and sign-in](T17-accounts.md) | T10, T11, T13 |
| T18 | S6 | [Hosted control plane and dashboard on staging](T18-hosted-control-plane.md) | T12, T17 |
| T19 | S6 | [Serve GraphQL from the gateway](T19-graphql-serving.md) | T08 |
| T20 | S6 | [Upstream OAuth credentials](T20-upstream-credentials.md) | T10, T17 |

## Status (2026-12-04)

Merged to `main`: T00 to T15 (T08 compiles GraphQL artifacts; serving is T19; T10 has no Better Auth yet, that is T17;
T12 runs the gateway and `/v1/try` on Workers + KV; T13 is built but not deployed, that is T18) and the release tooling.
Not started: T16, T17, T18, T19, T20. Order for the next session: T17 → T18, with T19 and T16 in parallel.
