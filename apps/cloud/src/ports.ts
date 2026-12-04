/**
 * Gateway ports over Workers KV (ADR-0008 hot path). Keys are stored only as peppered HMAC-SHA-384 hashes, snapshots
 * are content-addressed by digest with an isolate-local cache in front of KV.
 */
import { Effect, Layer, Option, Result } from "effect";
import { Digest, Kdf, Mac, SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { snapshotDigest, type ServerSnapshot } from "@mcptoapi/ir";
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
  vaultContinuationSealer,
} from "@mcptoapi/gateway";
import { hashApiToken, isApiToken, type RootKey, type TokenPepper } from "@mcptoapi/vault";

/** The subset of a Workers KV namespace the cloud uses. */
export interface KvLike {
  readonly get: (key: string) => Promise<string | null>;
  readonly put: (key: string, value: string, options?: { readonly expirationTtl?: number }) => Promise<void>;
}

/** The Workers Rate Limiting binding. */
export interface RateLimitLike {
  readonly limit: (options: { readonly key: string }) => Promise<{ readonly success: boolean }>;
}

export interface CloudBindings {
  /** Keys, projects and idempotency records. */
  readonly keys: KvLike;
  readonly snapshots: KvLike;
  /** Per-key gateway limit. */
  readonly rateLimiter?: RateLimitLike;
  /** Per-client-address limit on `/v1/try`, which dials arbitrary upstreams. */
  readonly tryLimiter?: RateLimitLike;
  readonly pepper: TokenPepper;
  readonly rootKey: RootKey;
}

/** KV in memory for tests and `wrangler dev`-less local runs. Expiry is not modelled. */
export const memoryKv = (): KvLike => {
  const entries = new Map<string, string>();
  return {
    get: async (key) => entries.get(key) ?? null,
    put: async (key, value) => {
      entries.set(key, value);
    },
  };
};

/** Web Crypto for every primitive the cloud uses (Workers and Node share the same implementation). */
export const CloudCryptoLive = Layer.mergeAll(Mac.layerWebCrypto, Kdf.layerWebCrypto, Digest.layerWebCrypto).pipe(
  Layer.provideMerge(SecureRandom.layerWebCrypto),
);

/** KV's minimum expirationTtl. */
const minTtlSeconds = 60;
const ttlSeconds = (ms: number) => Math.max(minTtlSeconds, Math.ceil(ms / 1000));

const kvGet = (kv: KvLike, key: string) => Effect.promise(() => kv.get(key));
const kvPut = (kv: KvLike, key: string, value: string, ttl?: number) =>
  Effect.promise(() => kv.put(key, value, ttl === undefined ? undefined : { expirationTtl: ttl }));

const parse = <A>(raw: string | null): Option.Option<A> => (raw === null ? Option.none() : Option.some(JSON.parse(raw) as A));

export const keyRecordKey = (hash: string) => `key:${hash}`;
export const projectRecordKey = (id: string) => `project:${id}`;
export const slugRecordKey = (slug: string) => `slug:${slug}`;

/** Hashes a presented token for lookup; anything that is not an `mta_live_` token never reaches KV. */
export const tokenLookupKey = (pepper: TokenPepper, token: string) =>
  isApiToken(token)
    ? hashApiToken(pepper, token).pipe(Effect.provide(CloudCryptoLive), Effect.map((hash) => Option.some(keyRecordKey(hash))), Effect.orDie)
    : Effect.succeed(Option.none<string>());

interface StoredResponseJson {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** Base64url, so binary bodies (images, audio) replay byte for byte. */
  readonly body: string;
}

const decodeBody = (body: string): Uint8Array => {
  const decoded = Base64Url.decode(body);
  return Result.isSuccess(decoded) ? decoded.success : new Uint8Array();
};

export const cloudPortsLayer = (bindings: CloudBindings) => {
  const snapshotCache = new Map<string, ServerSnapshot>();
  const snapshotCacheCapacity = 256;

  const keys = KeyStore.of({
    verify: (presented) =>
      Effect.gen(function* () {
        const lookup = yield* tokenLookupKey(bindings.pepper, presented);
        if (Option.isNone(lookup)) return Option.none();
        return parse<Principal>(yield* kvGet(bindings.keys, lookup.value));
      }),
  });

  const projects = ProjectStore.of({
    byId: (id) => kvGet(bindings.keys, projectRecordKey(id)).pipe(Effect.map(parse<Project>)),
    bySlug: (slug) =>
      Effect.gen(function* () {
        const id = yield* kvGet(bindings.keys, slugRecordKey(slug));
        if (id === null) return Option.none();
        return parse<Project>(yield* kvGet(bindings.keys, projectRecordKey(id)));
      }),
  });

  const remember = (digest: string, snapshot: ServerSnapshot) => {
    if (snapshotCache.size >= snapshotCacheCapacity) {
      const oldest = snapshotCache.keys().next();
      if (oldest.done !== true) snapshotCache.delete(oldest.value);
    }
    snapshotCache.set(digest, snapshot);
  };

  const snapshots = SnapshotStore.of({
    get: (digest) =>
      Effect.gen(function* () {
        const cached = snapshotCache.get(digest);
        if (cached !== undefined) return Option.some(cached);
        const found = parse<ServerSnapshot>(yield* kvGet(bindings.snapshots, `snapshot:${digest}`));
        if (Option.isSome(found)) remember(digest, found.value);
        return found;
      }),
    put: (snapshot) =>
      Effect.gen(function* () {
        const digest = yield* snapshotDigest(snapshot).pipe(Effect.provide(Digest.layerWebCrypto));
        yield* kvPut(bindings.snapshots, `snapshot:${digest}`, JSON.stringify(snapshot));
        remember(digest, snapshot);
        return digest;
      }),
  });

  // Hosted credentials (vault ciphertext in the org DO) land with T10b; until then only credential-free servers run.
  const credentials = CredentialResolver.of({
    headersFor: (project, server) =>
      server.credentialMode === "none"
        ? Effect.succeed({})
        : Effect.fail({
            _tag: "CredentialMissing" as const,
            connectUrl: `/connect/${encodeURIComponent(project.slug)}/${encodeURIComponent(server.slug)}`,
          }),
  });

  const idempotency = IdempotencyStore.of({
    get: (scope, key) =>
      kvGet(bindings.keys, `idem:${scope}:${key}`).pipe(
        Effect.map(parse<StoredResponseJson>),
        Effect.map(Option.map((stored): StoredResponse => ({
          status: stored.status,
          headers: stored.headers,
          body: decodeBody(stored.body),
        }))),
      ),
    put: (scope, key, response, ttlMs) =>
      kvPut(
        bindings.keys,
        `idem:${scope}:${key}`,
        JSON.stringify({ status: response.status, headers: response.headers, body: Base64Url.encode(response.body) }),
        ttlSeconds(ttlMs),
      ),
  });

  const rateLimiter = RateLimiter.of({
    allow: (key) =>
      bindings.rateLimiter === undefined
        ? Effect.succeed(true)
        : Effect.promise(() => bindings.rateLimiter!.limit({ key })).pipe(Effect.map((outcome) => outcome.success)),
  });

  return Layer.mergeAll(
    Layer.succeed(KeyStore, keys),
    Layer.succeed(ProjectStore, projects),
    Layer.succeed(SnapshotStore, snapshots),
    Layer.succeed(CredentialResolver, credentials),
    Layer.succeed(IdempotencyStore, idempotency),
    Layer.succeed(RateLimiter, rateLimiter),
    vaultContinuationSealer(bindings.rootKey),
  );
};

export { kvPut, ttlSeconds };
