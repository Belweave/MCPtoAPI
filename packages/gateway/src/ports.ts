/**
 * Gateway ports (ADR-0007, ADR-0008). Owned by the orchestrator. The gateway depends only on these services;
 * each host provides them: Workers (KV/R2/DO), self-host (SQLite), tests (in-memory, see `memory.ts` once built).
 *
 * Request identity: an API key belongs to exactly one project, so the project comes from the key. A host may also
 * name the project (`{project}.mcptoapi.com` or `/p/{project}`) for unauthenticated docs; a mismatch is 403.
 */
import { Context } from "effect";
import type { Effect, Option } from "effect";
import type { UpstreamTarget } from "@mcptoapi/connector";
import type { ServerSnapshot } from "@mcptoapi/ir";

/** One upstream MCP server mounted in a project under `slug` (`/v1/{slug}/...`, GraphQL namespace `slug`). */
export interface ProjectServer {
  readonly slug: string;
  /** Target without secrets. Secret headers come from `CredentialResolver` per request. */
  readonly target: UpstreamTarget;
  /** The pinned, content-addressed snapshot this project serves (`sha256:...`). */
  readonly snapshotDigest: string;
  /** shared: one credential for every consumer. per-consumer: each end user connects their own (ADR-0011). */
  readonly credentialMode: "none" | "shared" | "per-consumer";
}

export interface Project {
  readonly id: string;
  readonly orgId: string;
  readonly slug: string;
  readonly servers: ReadonlyArray<ProjectServer>;
  /** Unauthenticated read access to docs/OpenAPI (true for the public hero demo and public projects). */
  readonly publicDocs: boolean;
}

/** The result of verifying an API key. Keys are opaque and stored hashed (ADR-0010). */
export interface Principal {
  readonly keyId: string;
  readonly orgId: string;
  readonly projectId: string;
  /** End-user subject for per-consumer credentials (OAuth `sub`), when the caller is an end user. */
  readonly subject?: string;
  /** `server/tool` patterns; `*` wildcards. Absent means every tool in the project. */
  readonly allow?: ReadonlyArray<string>;
  /** Capability scopes carried by the key (for example `code-mode`). Absent means no extra scopes. */
  readonly scopes?: ReadonlyArray<string>;
}

export class KeyStore extends Context.Service<
  KeyStore,
  { readonly verify: (presented: string) => Effect.Effect<Option.Option<Principal>> }
>()("@mcptoapi/gateway/KeyStore") {}

export class ProjectStore extends Context.Service<
  ProjectStore,
  {
    readonly byId: (projectId: string) => Effect.Effect<Option.Option<Project>>;
    readonly bySlug: (slug: string) => Effect.Effect<Option.Option<Project>>;
  }
>()("@mcptoapi/gateway/ProjectStore") {}

/** Immutable, content-addressed. Hosts layer it: isolate LRU -> KV -> R2 (Workers) or SQLite (self-host). */
export class SnapshotStore extends Context.Service<
  SnapshotStore,
  {
    readonly get: (digest: string) => Effect.Effect<Option.Option<ServerSnapshot>>;
    /** Stores and returns the digest (`snapshotDigest` from `@mcptoapi/ir`). Idempotent. */
    readonly put: (snapshot: ServerSnapshot) => Effect.Effect<string>;
  }
>()("@mcptoapi/gateway/SnapshotStore") {}

/** Decrypts (via the vault) and returns the upstream headers for this call. Empty when credentialMode is none. */
export class CredentialResolver extends Context.Service<
  CredentialResolver,
  {
    readonly headersFor: (
      project: Project,
      server: ProjectServer,
      principal: Principal,
    ) => Effect.Effect<Readonly<Record<string, string>>, CredentialMissing>;
  }
>()("@mcptoapi/gateway/CredentialResolver") {}

/** per-consumer mode and the end user has not connected yet: surfaces as 401 with a connect link. */
export interface CredentialMissing {
  readonly _tag: "CredentialMissing";
  readonly connectUrl: string;
}

export interface StoredResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

/** `Idempotency-Key` replay for 24h, scoped by key id. */
export class IdempotencyStore extends Context.Service<
  IdempotencyStore,
  {
    readonly get: (scope: string, key: string) => Effect.Effect<Option.Option<StoredResponse>>;
    readonly put: (scope: string, key: string, response: StoredResponse, ttlMs: number) => Effect.Effect<void>;
  }
>()("@mcptoapi/gateway/IdempotencyStore") {}

/** Workers Rate Limiting binding on Cloudflare; a token bucket in self-host. `false` means reject with 429. */
export class RateLimiter extends Context.Service<
  RateLimiter,
  { readonly allow: (key: string) => Effect.Effect<boolean> }
>()("@mcptoapi/gateway/RateLimiter") {}

/** Seals and opens interaction continuation tokens. Hosts bind this to the vault root key. */
export class ContinuationSealer extends Context.Service<
  ContinuationSealer,
  {
    readonly seal: (
      org: string,
      project: string,
      payload: unknown,
      expiresAtMillis: number,
    ) => Effect.Effect<string, import("@mcptoapi/vault").VaultError>;
    readonly open: (org: string, project: string, token: string) => Effect.Effect<unknown, import("@mcptoapi/vault").VaultError>;
  }
>()("@mcptoapi/gateway/ContinuationSealer") {}

/** Opt-in org model endpoint for legacy sampling. No model is bound by default (ADR-0004, ADR-0015). */
export class Model extends Context.Service<
  Model,
  { readonly createMessage: (params: Readonly<Record<string, unknown>>) => Effect.Effect<Readonly<Record<string, unknown>>, unknown> }
>()("@mcptoapi/gateway/Model") {}
