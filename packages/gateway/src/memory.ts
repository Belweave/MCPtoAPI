/**
 * In-memory gateway ports for tests, local development and the public hero demo. Time-dependent stores read
 * Effect's Clock, so tests own time with TestClock.
 */
import { Clock, Effect, Layer, Option } from "effect";
import { Digest } from "effect/crypto";
import { snapshotDigest, type ServerSnapshot } from "@mcptoapi/ir";
import { vaultContinuationSealer } from "./continuation.ts";
import {
  CredentialResolver,
  IdempotencyStore,
  KeyStore,
  ProjectStore,
  RateLimiter,
  SnapshotStore,
  type Principal,
  type Project,
  type StoredResponse,
} from "./ports.ts";

export interface MemoryKeySeed {
  readonly key: string;
  readonly projectId: string;
  readonly keyId?: string;
  readonly orgId?: string;
  readonly subject?: string;
  readonly allow?: ReadonlyArray<string>;
  readonly scopes?: ReadonlyArray<string>;
}

export interface MemoryRateLimitSeed {
  readonly limit: number;
  readonly windowMs: number;
}

export interface MemoryPortsSeed {
  readonly projects: ReadonlyArray<Project>;
  readonly keys: ReadonlyArray<MemoryKeySeed>;
  readonly snapshots?: ReadonlyArray<ServerSnapshot>;
  /** Test/local deterministic continuation root. Production hosts must pass their own vault root instead. */
  readonly continuationRootKey?: Uint8Array;
  /** Keyed as `${projectId}/${serverSlug}` or `${projectId}/${serverSlug}/${subject}`. */
  readonly credentials?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Omit for unlimited. A function is useful for focused tests; the object form is a fixed-window limiter. */
  readonly rateLimit?: MemoryRateLimitSeed | ((key: string) => boolean);
}

const keyLayer = (seed: MemoryPortsSeed) =>
  Layer.succeed(
    KeyStore,
    KeyStore.of({
      verify: (presented) => {
        const found = seed.keys.find((entry) => entry.key === presented);
        if (found === undefined) return Effect.succeed(Option.none());
        const project = seed.projects.find((candidate) => candidate.id === found.projectId);
        const principal: Principal = {
          keyId: found.keyId ?? `key-${found.projectId}`,
          orgId: found.orgId ?? project?.orgId ?? "org-memory",
          projectId: found.projectId,
          ...(found.subject === undefined ? {} : { subject: found.subject }),
          ...(found.allow === undefined ? {} : { allow: found.allow }),
          ...(found.scopes === undefined ? {} : { scopes: found.scopes }),
        };
        return Effect.succeed(Option.some(principal));
      },
    }),
  );

const projectLayer = (seed: MemoryPortsSeed) =>
  Layer.succeed(
    ProjectStore,
    ProjectStore.of({
      byId: (projectId) => Effect.succeed(Option.fromNullishOr(seed.projects.find((project) => project.id === projectId))),
      bySlug: (slug) => Effect.succeed(Option.fromNullishOr(seed.projects.find((project) => project.slug === slug))),
    }),
  );

const snapshotLayer = (seed: MemoryPortsSeed) =>
  Layer.effect(
    SnapshotStore,
    Effect.gen(function* () {
      const snapshots = new Map<string, ServerSnapshot>();
      const putSnapshot = (snapshot: ServerSnapshot) =>
        snapshotDigest(snapshot).pipe(
          Effect.provide(Digest.layerWebCrypto),
          Effect.map((digest) => {
            snapshots.set(digest, snapshot);
            return digest;
          }),
        );
      for (const snapshot of seed.snapshots ?? []) yield* putSnapshot(snapshot);
      return SnapshotStore.of({
        get: (digest) => Effect.succeed(Option.fromNullishOr(snapshots.get(digest))),
        put: putSnapshot,
      });
    }),
  );

const credentialLayer = (seed: MemoryPortsSeed) =>
  Layer.succeed(
    CredentialResolver,
    CredentialResolver.of({
      headersFor: (project, server, principal) => {
        if (server.credentialMode === "none") return Effect.succeed({});
        const scoped = principal.subject === undefined
          ? undefined
          : seed.credentials?.[`${project.id}/${server.slug}/${principal.subject}`];
        const shared = seed.credentials?.[`${project.id}/${server.slug}`];
        const headers = server.credentialMode === "per-consumer" ? scoped : shared;
        if (headers !== undefined) return Effect.succeed(headers);
        return Effect.fail({
          _tag: "CredentialMissing" as const,
          connectUrl: `/connect/${encodeURIComponent(project.slug)}/${encodeURIComponent(server.slug)}`,
        });
      },
    }),
  );

const idempotencyLayer = () =>
  Layer.succeed(
    IdempotencyStore,
    (() => {
      const entries = new Map<string, { readonly response: StoredResponse; readonly expiresAt: number }>();
      const id = (scope: string, key: string) => `${scope}\0${key}`;
      return IdempotencyStore.of({
        get: (scope, key) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const entry = entries.get(id(scope, key));
            if (entry === undefined) return Option.none();
            if (now >= entry.expiresAt) {
              entries.delete(id(scope, key));
              return Option.none();
            }
            return Option.some(entry.response);
          }),
        put: (scope, key, response, ttlMs) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            entries.set(id(scope, key), { response, expiresAt: now + ttlMs });
          }),
      });
    })(),
  );

const rateLayer = (seed: MemoryPortsSeed) =>
  Layer.succeed(
    RateLimiter,
    (() => {
      const windows = new Map<string, { readonly startedAt: number; count: number }>();
      return RateLimiter.of({
        allow: (key) =>
          Effect.gen(function* () {
            const configured = seed.rateLimit;
            if (configured === undefined) return true;
            if (typeof configured === "function") return configured(key);
            const now = yield* Clock.currentTimeMillis;
            const current = windows.get(key);
            if (current === undefined || now - current.startedAt >= configured.windowMs) {
              windows.set(key, { startedAt: now, count: 1 });
              return true;
            }
            current.count += 1;
            return current.count <= configured.limit;
          }),
      });
    })(),
  );

export const makeMemoryPorts = (seed: MemoryPortsSeed) => ({
  layer: Layer.mergeAll(
    keyLayer(seed),
    projectLayer(seed),
    snapshotLayer(seed),
    credentialLayer(seed),
    idempotencyLayer(),
    rateLayer(seed),
    vaultContinuationSealer({ bytes: seed.continuationRootKey === undefined ? crypto.getRandomValues(new Uint8Array(32)) : new Uint8Array(seed.continuationRootKey) }),
  ),
  seed,
});

/** In-memory implementations of every gateway port, seeded for tests/local development. */
export const GatewayMemoryLive = (seed: MemoryPortsSeed) => makeMemoryPorts(seed).layer;
