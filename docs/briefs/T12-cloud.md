# T12: Cloud on Cloudflare Workers (`apps/cloud`)

Stage S4 · Depends on: T06, T10 · Budget: about 150K tokens

## Goal
ADR-0008's stateless hot path on Workers, deployed with Alchemy 2.0.0-beta.88. A 2026-protocol call touches **no**
Durable Object (proven by a test that counts DO invocations).

## Read first
AGENTS.md, ADR-0008, ADR-0010, ADR-0016. Executor reference (grep only): `apps/hosted/cloud/src/infrastructure/*`.

## Deliverables
- A gateway Worker with `{project}.mcptoapi.com` wildcard routing. Snapshots are cached isolate LRU → KV → R2 by digest.
  Keys are in KV (hashed). Credentials are KV ciphertext. Rate limiting uses the Workers Rate Limiting binding.
- An org DO (SQLite) as the tenant DB. DOs for legacy sessions (`HeldCall`), event streams and strict quotas.
- Workflows (recompile on listChanged, snapshot diff notifications), Queues (webhook delivery), DO alarms (TTL refresh).
- Code-lens sandbox via Dynamic Worker Loader. `webcrypto_modern_algorithms` compatibility flag. EU jurisdiction option.
- Alchemy stacks: `dev`, `staging`, `prod`. Secrets go in Secrets Store and never in the repo.

## Acceptance
Workers tests (vitest pool for Workers) for the hot path. The bundle-size budget is enforced. A staging deploy is done **only** with the owner's go-ahead.
