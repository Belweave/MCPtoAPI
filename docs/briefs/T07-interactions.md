# T07: Interactions (MRTR) and tasks

Stage S2 · Depends on: T05, T06 · Budget: about 100K tokens

## Goal
Implement ADR-0007's interaction flow: `202 {status:"input_required", inputRequests, continue}`, continued with POSTed
`inputResponses`. It is stateless for 2026 servers (a sealed token) and held for legacy servers.

## Deliverables
- 2026-07-28: seal `{requestState, route, keyId, exp}` with vault `seal`. `POST /v1/interactions/{token}` retries the
  original call with `inputResponses`.
- Legacy: a `HeldCall` port (an in-memory implementation now, a Durable Object in T12) keeps the session open until it is answered or times
  out (`TestClock`).
- Tasks: `/v1/{server}/tasks/{id}` (GET polls, POST is `tasks/update`, DELETE cancels) over `io.modelcontextprotocol/tasks`.
- Sampling: 501 `problem+json` unless a `Model` port is bound (ADR-0004, ADR-0015).

## Acceptance
Flows against the T01 MRTR, legacy-elicitation and tasks fixtures. A tampered or expired token gets 401 (that's a break). Breaks are proven.
