import { DurableObject, env } from "cloudflare:workers";
import { Effect, Layer, Result } from "effect";
import { Base64Url } from "effect/encoding";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import { McpUpstreamLive } from "@mcptoapi/connector";
import { GatewayLive } from "@mcptoapi/gateway";
import { deriveTokenPepper, rootKeyFromBytes, type TokenPepper } from "@mcptoapi/vault";
import { CloudCryptoLive, cloudPortsLayer, type KvLike, type RateLimitLike } from "./ports.ts";
import { tryRouteLayer, type TryOptions } from "./try.ts";

export * from "./ports.ts";
export * from "./try.ts";

export class OrgDO extends DurableObject {}
export class HeldCallDO extends DurableObject {}

const regionOf = (source: object): string => {
  const cf = (source as { readonly cf?: { readonly region?: unknown } }).cf;
  return typeof cf?.region === "string" && cf.region.length > 0 ? cf.region : "local";
};

const health = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return HttpServerResponse.jsonUnsafe({
    ok: true,
    buildSha: env.BUILD_SHA ?? "dev",
    region: regionOf(request.source),
  });
});

export interface CloudAppConfig {
  readonly keys: KvLike;
  readonly snapshots: KvLike;
  readonly rateLimiter?: RateLimitLike;
  readonly tryLimiter?: RateLimitLike;
  readonly pepper: TokenPepper;
  readonly rootKey: import("@mcptoapi/vault").RootKey;
  readonly try?: TryOptions;
}

/** Health, `/v1/try` and the gateway over KV-backed ports, as one HttpRouter layer. */
export const makeAppLayer = (config: CloudAppConfig) => {
  const bindings = {
    keys: config.keys,
    snapshots: config.snapshots,
    pepper: config.pepper,
    rootKey: config.rootKey,
    ...(config.rateLimiter === undefined ? {} : { rateLimiter: config.rateLimiter }),
    ...(config.tryLimiter === undefined ? {} : { tryLimiter: config.tryLimiter }),
  };
  const ports = cloudPortsLayer(bindings);
  return Layer.mergeAll(
    HttpRouter.add("GET", "/health", health),
    tryRouteLayer(bindings, config.try ?? {}),
    GatewayLive,
  ).pipe(Layer.provide(Layer.mergeAll(ports, McpUpstreamLive)), Layer.provide(HttpServer.layerServices));
};

/** Decodes a base64url 256-bit vault root key. */
export const vaultRootKeyFromEncoded = (encoded: string) =>
  Effect.gen(function* () {
    const decoded = Base64Url.decode(encoded.trim());
    if (!Result.isSuccess(decoded)) return yield* Effect.die(new Error("ROOT_KEY must be base64url"));
    return yield* rootKeyFromBytes(decoded.success);
  }).pipe(Effect.provide(CloudCryptoLive), Effect.orDie, Effect.runPromise);

/** Derives the API-token pepper from a base64url 256-bit root key. */
export const pepperFromRootKey = async (encoded: string) => deriveTokenPepper(await vaultRootKeyFromEncoded(encoded)).pipe(
  Effect.provide(CloudCryptoLive),
  Effect.orDie,
  Effect.runPromise,
);

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, accept, idempotency-key",
  "access-control-expose-headers": "link, retry-after, x-idempotent-replay",
  "access-control-max-age": "86400",
} as const;

/**
 * Wraps an app layer as a Worker. Bearer keys travel in a header, never cookies, so any origin may call the API:
 * CORS is `*` and preflights are answered before routing.
 */
export const makeWorker = (appLayer: Layer.Layer<never, never, HttpRouter.HttpRouter>) => {
  const app = HttpRouter.toWebHandler(appLayer, { disableLogger: true });
  return {
    fetch: async (request: Request): Promise<Response> => {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
      const response = await app.handler(request);
      const headers = new Headers(response.headers);
      for (const [name, value] of Object.entries(corsHeaders)) headers.set(name, value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    },
    ready: app.ready,
    dispose: app.dispose,
  };
};

interface Env {
  readonly KEYS: KvLike;
  readonly SNAPSHOTS: KvLike;
  readonly RATE_LIMITER?: RateLimitLike;
  readonly TRY_LIMITER?: RateLimitLike;
  readonly ROOT_KEY?: string;
}

let worker: ReturnType<typeof makeWorker> | undefined;
const workerFor = async (bindings: Env) => {
  if (worker !== undefined) return worker;
  if (bindings.ROOT_KEY === undefined) throw new Error("ROOT_KEY is not bound");
  const rootKey = await vaultRootKeyFromEncoded(bindings.ROOT_KEY);
  const pepper = await pepperFromRootKey(bindings.ROOT_KEY);
  worker = makeWorker(makeAppLayer({
    rootKey,
    keys: bindings.KEYS,
    snapshots: bindings.SNAPSHOTS,
    pepper,
    ...(bindings.RATE_LIMITER === undefined ? {} : { rateLimiter: bindings.RATE_LIMITER }),
    ...(bindings.TRY_LIMITER === undefined ? {} : { tryLimiter: bindings.TRY_LIMITER }),
  }));
  return worker;
};

export default {
  fetch: async (request: Request) => (await workerFor(env as unknown as Env)).fetch(request),
};
