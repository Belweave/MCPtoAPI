# T11: Self-host server (`apps/server`)

Stage S4 · Depends on: T06, T10 · Budget: about 90K tokens

## Goal
One Node 26 process (gateway + control + in-process job runner + SQLite) in one Docker image. `docker run` gets you a working
API from a fixture URL in under 3 s.

## Deliverables
A Node entry composing the Layers, the stdio upstream capability, a Dockerfile (distroless or alpine, non-root),
`ghcr.io/belweave/mcptoapi` build workflow (it builds, and pushes only from `main`), a `DATABASE_URL` Postgres opt-in, and `MCPTOAPI_ROOT_KEY` required.

## Acceptance
A journey test: start the container, register a fixture server, call a tool, and read the OpenAPI document. A time-to-API measurement is printed.
