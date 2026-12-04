# T16: Events out and service ports (`gateway` events, `@mcptoapi/ports`)

Stage S5 · Depends on: T06, T10 · Budget: about 110K tokens

## Goal
Upstream `io.modelcontextprotocol/events` are delivered to consumers as Standard Webhooks and SSE, and the BYO service ports (ADR-0012) work.

## Deliverables
- Subscriptions API: MCPtoAPI holds the upstream subscription (poll, push or webhook, whichever the event type supports), refreshes the TTL,
  re-signs deliveries with HMAC-SHA256 (Standard Webhooks), retries with backoff, and dedupes by event id. Plus an SSE stream endpoint.
- Ports: `Email` (AgentMail default, Nightmail, SMTP, `McpToolAdapter`), `Model` (`@effect/ai` Anthropic and
  OpenAI-compatible), `Telemetry` (OTLP export per org). Each port has a contract test.

## Acceptance
An event fixture delivers to a loopback receiver with a valid signature. Retry and dedupe are proven with `TestClock`. Port contract tests pass.
