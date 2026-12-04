# ADR-0008: Deployment and tenancy, efficiency first

- Status: accepted · Date: 2026-12-03

## Decision
- **Hosted**: Cloudflare Workers, with infrastructure as code via Alchemy. One shared gateway Worker. Immutable
  snapshots live in R2/KV with an isolate LRU. Each org's data is in its own SQLite-in-Durable-Object, touched only on
  cache miss or writes. DOs also handle legacy sessions, event streams, strict quotas and legacy interactions.
  Durable work runs on Workflows + Queues + DO alarms. The 2026-protocol hot path touches no DO, so an idle tenant costs
  storage only.
- **EU jurisdiction** option (DO jurisdiction + location hints). **Zero-retention** mode per project.
- **Self-host**: one Docker image (`ghcr.io/belweave/mcptoapi`). SQLite by default, Postgres opt-in, in-process job
  runner. Community-supported, with no LTS.
- **Deploy button**: deploy your own instance to your Cloudflare account.
- DNS: the domain is registered at Porkbun with Cloudflare nameservers. `{project}.mcptoapi.com` is served by a wildcard route.

## Verification
The gateway bundle budget and overhead benchmark (ADR-0016). A staging deploy journey.
