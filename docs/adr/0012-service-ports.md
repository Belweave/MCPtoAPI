# ADR-0012: Bring-your-own services through ports

- Status: accepted · Date: 2026-12-03

## Decision
Platform services are Effect service ports: `Email`, `Model`, `Telemetry`, `Storage`. Each has native adapters
(AgentMail as our default email, Nightmail, SMTP for self-host, any OpenAI-compatible or Anthropic model) plus
`McpToolAdapter`, which binds a port to any MCP server's tool, so MCPtoAPI dogfoods its own IR. In v1 orgs can bring
model keys, an email provider and an OTLP export. The goal is that we only operate MCPtoAPI.com.

## Verification
Each adapter passes the port's contract test. The MCP-backed adapter is tested against fixture servers.
