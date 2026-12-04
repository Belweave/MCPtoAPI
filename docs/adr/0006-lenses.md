# ADR-0006: Lenses are declarative, with a sandboxed escape hatch

- Status: accepted · Date: 2026-12-03

## Decision
- A lens is data: meta-tool expansion rules, URI scheme maps, renames and argument transforms in a small pure expression
  language. The rare code lens runs in an isolated Dynamic Worker (Workers) or V8 isolate (self-host), and its only
  network access is through the gateway.
- The built-in Executor lens expands `search`/`describe`/`call` into one endpoint per app tool, maps `app://`, `skill://` and
  `ui://`, maps `resume` onto interactions, and exposes `execute` as a guarded code-mode endpoint (off by default,
  needs an API-key scope). It connects with MCP OAuth and an Executor scoped connection.
- The lens-synthesis agent (ADR-0015) drafts lenses. A lens is accepted only if it passes recorded-transcript conformance.

## Verification
Golden transcripts of Executor (hosted + local fixture) replay through the lens. The expanded endpoints must equal the
paths that `search` returns.
