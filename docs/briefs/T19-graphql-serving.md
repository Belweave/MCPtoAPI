# T19: Serve GraphQL from the gateway

Stage S6 · Depends on: T08 · Budget: about 90K tokens

## Goal
`surface-graphql` compiles executable artifacts, but neither gateway serves them. Serve `POST /graphql` (and GraphiQL at
`/graphiql`) per project on self-host and cloud, with the same auth, allowlists, guard scopes, rate limits, interactions
(202 → `inputRequired` errors with continuation hrefs) and problem mapping as REST.

## Read first
AGENTS.md, ADR-0005, ADR-0007, `packages/surface-graphql`, `packages/gateway/src/gateway.ts`.

## Acceptance
REST ≡ GraphQL ≡ IR property test over the fixture zoo through HTTP. A key without the code-mode scope cannot reach a
guarded tool through GraphQL (break: skip the guard on the GraphQL path). Overhead bench still passes. Breaks proven.
