/**
 * `POST /v1/try`: paste an MCP server URL, get a live REST API. Discovers the server, pins its snapshot, and mints a
 * 24-hour project with one API key. The key is returned once and stored only as its peppered hash.
 */
import { Clock, DateTime, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpRouter, HttpServerRequest, HttpServerResponse, ProblemDetails } from "effect/http";
import { McpUpstream } from "@mcptoapi/connector";
import { SnapshotStore, type Principal, type Project } from "@mcptoapi/gateway";
import { generateApiToken } from "@mcptoapi/vault";
import {
  CloudCryptoLive,
  keyRecordKey,
  kvPut,
  projectRecordKey,
  slugRecordKey,
  type CloudBindings,
} from "./ports.ts";

export const tryTtlMs = 24 * 60 * 60 * 1000;
const discoverTimeoutMs = 20_000;
const tryOrg = "org-try";

export interface TryOptions {
  /** Tests run loopback fixtures over plain HTTP. Production accepts only public https URLs. */
  readonly allowLoopbackUpstreams?: boolean;
}

const problem = (status: number, slug: string, title: string, detail: string) =>
  ProblemDetails.toResponse({ type: `https://mcptoapi.com/problems/${slug}`, status, title, detail });

const loopbackHost = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/iu;
const ipLiteral = /^(\d+\.\d+\.\d+\.\d+|\[[0-9a-f:.]+\])$/iu;

/** Returns a reason when the URL must not be dialed from the hosted cloud. */
export const upstreamUrlRejection = (raw: unknown, options: TryOptions): string | undefined => {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return "url must be a string of at most 2048 characters";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "url is not a valid absolute URL";
  }
  if (url.username !== "" || url.password !== "") return "url must not embed credentials";
  if (options.allowLoopbackUpstreams === true && url.protocol === "http:" && loopbackHost.test(url.hostname)) return undefined;
  if (url.protocol !== "https:") return "url must use https";
  if (ipLiteral.test(url.hostname) || loopbackHost.test(url.hostname) || url.hostname.endsWith(".local") || url.hostname.endsWith(".internal")) {
    return "url must name a public host, not an IP literal or private name";
  }
  return undefined;
};

const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
const randomSlug = (bytes: Uint8Array) => Array.from(bytes, (byte) => alphabet[byte & 31]).join("");

/** A URL-safe mount slug from the server's self-reported name. */
export const serverSlugOf = (name: unknown): string => {
  const slug = (typeof name === "string" ? name : "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 40)
    .replace(/-+$/u, "");
  return slug.length > 0 ? slug : "server";
};

const clientAddress = (request: HttpServerRequest.HttpServerRequest) =>
  request.headers["cf-connecting-ip"] ?? request.remoteAddress.pipe(Option.getOrElse(() => "unknown"));

const tryHandler = (
  bindings: CloudBindings,
  options: TryOptions,
  upstream: McpUpstream["Service"],
  snapshots: SnapshotStore["Service"],
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (bindings.tryLimiter !== undefined) {
      const outcome = yield* Effect.promise(() => bindings.tryLimiter!.limit({ key: `try:${clientAddress(request)}` }));
      if (!outcome.success) {
        return problem(429, "rate-limited", "Too many requests", "Try again in a minute.").pipe(
          HttpServerResponse.setHeader("retry-after", "60"),
        );
      }
    }

    const body = yield* request.json.pipe(Effect.option);
    const raw = Option.isSome(body) && typeof body.value === "object" && body.value !== null
      ? (body.value as Record<string, unknown>).url
      : undefined;
    const rejection = upstreamUrlRejection(raw, options);
    if (rejection !== undefined) return problem(400, "invalid-upstream-url", "Invalid MCP server URL", rejection);
    const url = raw as string;

    const discovered = yield* upstream.discover({ url }).pipe(
      Effect.timeout(discoverTimeoutMs),
      Effect.result,
    );
    if (discovered._tag === "Failure") {
      const error = discovered.failure as { readonly _tag?: string; readonly reason?: string; readonly message?: string };
      if (error._tag === "AuthRequired") {
        return problem(422, "upstream-auth-required", "This MCP server needs sign-in",
          "Servers behind OAuth can be connected from the dashboard. /v1/try accepts servers that answer without credentials.");
      }
      return problem(502, "upstream-unreachable", "Could not discover the MCP server",
        error.reason ?? error.message ?? error._tag ?? "discovery failed");
    }
    const snapshot = discovered.success;

    const digest = yield* snapshots.put(snapshot);
    const random = yield* SecureRandom.SecureRandom;
    const projectId = `prj_try_${randomSlug(yield* random.randomBytes(16))}`;
    const slug = `try-${randomSlug(yield* random.randomBytes(10))}`;
    const serverSlug = serverSlugOf(snapshot.server.name);
    const generated = yield* generateApiToken(bindings.pepper).pipe(Effect.orDie);
    const keyId = `key_try_${randomSlug(yield* random.randomBytes(12))}`;
    const now = yield* Clock.currentTimeMillis;
    const ttl = Math.ceil(tryTtlMs / 1000);

    const project: Project = {
      id: projectId,
      orgId: tryOrg,
      slug,
      publicDocs: true,
      servers: [{ slug: serverSlug, target: { url }, snapshotDigest: digest, credentialMode: "none" }],
    };
    const principal: Principal = { keyId, orgId: tryOrg, projectId };
    yield* kvPut(bindings.keys, projectRecordKey(projectId), JSON.stringify(project), ttl);
    yield* kvPut(bindings.keys, slugRecordKey(slug), projectId, ttl);
    yield* kvPut(bindings.keys, keyRecordKey(generated.hash), JSON.stringify(principal), ttl);

    const origin = new URL(request.originalUrl).origin;
    const baseUrl = `${origin}/p/${slug}`;
    const firstTool = snapshot.tools[0]?.name;
    return yield* HttpServerResponse.json(
      {
        project: slug,
        server: serverSlug,
        protocolVersion: snapshot.protocolVersion,
        tools: snapshot.tools.length,
        resources: snapshot.resources.length,
        prompts: snapshot.prompts.length,
        apiKey: generated.token,
        baseUrl,
        openapi: `${baseUrl}/openapi.json`,
        docs: `${baseUrl}/docs`,
        expiresAt: DateTime.formatIso(DateTime.makeUnsafe(now + tryTtlMs)),
        ...(firstTool === undefined ? {} : { firstTool }),
      },
      { status: 201, headers: { "cache-control": "no-store" } },
    ).pipe(Effect.orDie);
  }).pipe(Effect.provide(CloudCryptoLive));

/** The `/v1/try` route. Its services are captured when the layer builds, like the gateway's. */
export const tryRouteLayer = (bindings: CloudBindings, options: TryOptions) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const snapshots = yield* SnapshotStore;
      return HttpRouter.add("POST", "/v1/try", tryHandler(bindings, options, upstream, snapshots));
    }),
  );
