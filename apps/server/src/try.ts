/**
 * Self-host `POST /v1/try`: paste an MCP server URL, get a live REST API. Projects are real rows in the local
 * control plane and expire after 24h through the in-process cleanup runner.
 */
import { Clock, DateTime, Effect, Layer, Option } from "effect";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { SecureRandom } from "effect/crypto";
import { HttpRouter, HttpServerRequest, HttpServerResponse, ProblemDetails } from "effect/http";
import { McpUpstream } from "@mcptoapi/connector";
import { Authn, ControlCryptoLive, ControlPlane } from "@mcptoapi/control";
import { RateLimiter } from "@mcptoapi/gateway";

export const tryTtlMs = 24 * 60 * 60 * 1000;
const discoverTimeoutMs = 20_000;
const tryActor = "v1-try";
const tryOrgPrefix = "try-";

const problem = (status: number, slug: string, title: string, detail: string) =>
  ProblemDetails.toResponse({ type: `https://mcptoapi.com/problems/${slug}`, status, title, detail });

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

/** Self-host upstreams may be private or loopback, but credentials are never allowed in the URL itself. */
export const upstreamUrlRejection = (raw: unknown): string | undefined => {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return "url must be a string of at most 2048 characters";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "url is not a valid absolute URL";
  }
  if (url.username !== "" || url.password !== "") return "url must not embed credentials";
  if (url.protocol !== "http:" && url.protocol !== "https:") return "url must use http or https";
  return undefined;
};

export interface TryRouteOptions {
  /** Trust `x-forwarded-*` headers. Without a proxy that overwrites them, any client can forge them. */
  readonly trustProxy: boolean;
  /** Let unauthenticated callers reach loopback, private and link-local upstreams. */
  readonly allowPrivate: boolean;
}

export const clientAddress = (request: HttpServerRequest.HttpServerRequest, options: { readonly trustProxy: boolean }) =>
  (options.trustProxy ? request.headers["x-forwarded-for"]?.split(",")[0]?.trim() : undefined) ??
    request.remoteAddress.pipe(Option.getOrElse(() => "unknown"));

const ipv4Private = (address: string) => {
  const [a = 0, b = 0] = address.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
};

/** True for loopback, private, link-local (cloud metadata), CGNAT, multicast and unspecified addresses. */
export const isPrivateAddress = (address: string): boolean => {
  const bare = address.replace(/^\[|\]$/gu, "").toLowerCase();
  const family = isIP(bare);
  if (family === 4) return ipv4Private(bare);
  if (family === 6) {
    const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/u.exec(bare)?.[1];
    if (dotted !== undefined) return ipv4Private(dotted);
    // URL parsing rewrites ::ffff:127.0.0.1 as ::ffff:7f00:1.
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(bare);
    if (hex !== null) {
      const high = Number.parseInt(hex[1]!, 16);
      const low = Number.parseInt(hex[2]!, 16);
      return ipv4Private(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    return bare === "::" || bare === "::1" || /^f[cd]/u.test(bare) || /^fe[89ab]/u.test(bare) || bare.startsWith("ff");
  }
  return false;
};

/**
 * Whether an upstream URL reaches this host's own network. Names are resolved and every address checked, so a
 * public-looking name that points inward is caught too (a name that changes its answer between this check and the
 * connection is still possible; the admin gate, not this check, is the boundary for trusted callers).
 */
const reachesPrivateNetwork = (raw: string) =>
  Effect.promise(async () => {
    const host = new URL(raw).hostname.replace(/^\[|\]$/gu, "");
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
    if (isIP(host) !== 0) return isPrivateAddress(host);
    try {
      const addresses = await lookup(host, { all: true, verbatim: true });
      return addresses.some((entry) => isPrivateAddress(entry.address));
    } catch {
      return false;
    }
  });

const bearerToken = (value: string | undefined) => /^Bearer\s+(.+)$/iu.exec(value?.trim() ?? "")?.[1];

const validCommand = (value: unknown): value is readonly [string, ...Array<string>] =>
  Array.isArray(value) && value.length > 0 && value.length <= 64 &&
  value.every((part) => typeof part === "string" && part.length > 0 && part.length <= 4096);

const tryHandler = (
  options: TryRouteOptions,
  control: ControlPlane["Service"],
  upstream: McpUpstream["Service"],
  rateLimiter: RateLimiter["Service"],
  authn: Authn["Service"],
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const token = bearerToken(request.headers.authorization);
    const admin = token !== undefined && (yield* authn.verify(token));
    if (!admin && !(yield* rateLimiter.allow(`try:${clientAddress(request, options)}`))) {
      return problem(429, "rate-limited", "Too many requests", "Try again in a minute.").pipe(
        HttpServerResponse.setHeader("retry-after", "60"),
      );
    }

    const body = yield* request.json.pipe(Effect.option);
    const object = Option.isSome(body) && typeof body.value === "object" && body.value !== null
      ? body.value as Record<string, unknown>
      : {};
    const command = validCommand(object.command) ? object.command : undefined;
    if (object.command !== undefined && command === undefined) {
      return problem(400, "invalid-stdio-command", "Invalid stdio command", "command must be a non-empty array of strings");
    }
    if (command !== undefined) {
      if (!admin) {
        return problem(401, "stdio-admin-required", "Administrator authentication is required",
          "stdio upstreams execute local commands, so POST /v1/try accepts command only with the admin bearer token.");
      }
    }
    const raw = object.url;
    const rejection = command === undefined ? upstreamUrlRejection(raw) : undefined;
    if (rejection !== undefined) return problem(400, "invalid-upstream-url", "Invalid MCP server URL", rejection);
    if (command === undefined && !admin && !options.allowPrivate && (yield* reachesPrivateNetwork(raw as string))) {
      return problem(403, "private-upstream-admin-required", "This MCP server is on a private network",
        "Unauthenticated /v1/try only reaches public hosts. Send the admin bearer token, or set MCPTOAPI_TRY_ALLOW_PRIVATE=1 on a server only you can reach.");
    }
    const url = command === undefined ? raw as string : `stdio:${command[0]}`;
    const target = command === undefined ? { url } : { url, transport: "stdio" as const, command };

    const discovered = yield* upstream.discover(target).pipe(
      Effect.timeout(discoverTimeoutMs),
      Effect.result,
    );
    if (discovered._tag === "Failure") {
      const error = discovered.failure as { readonly _tag?: string; readonly reason?: string; readonly message?: string };
      if (error._tag === "AuthRequired") {
        return problem(422, "upstream-auth-required", "This MCP server needs sign-in",
          "Attach the server through the authenticated control API with a vaulted shared credential instead.");
      }
      return problem(502, "upstream-unreachable", "Could not discover the MCP server",
        error.reason ?? error.message ?? error._tag ?? "discovery failed");
    }
    const snapshot = discovered.success;

    const random = yield* SecureRandom.SecureRandom;
    const suffix = randomSlug(yield* random.randomBytes(10));
    const orgSlug = `${tryOrgPrefix}${suffix}`;
    const org = yield* control.createOrg({ slug: orgSlug, name: "Try project" }, tryActor).pipe(Effect.orDie);
    const snapshotRef = yield* control.putSnapshot(org.id, snapshot, tryActor).pipe(Effect.orDie);
    const project = yield* control.createProject(org.id, {
      slug: "api",
      publicSlug: orgSlug,
      name: "Try API",
      publicDocs: true,
    }, tryActor).pipe(Effect.orDie);
    const serverSlug = serverSlugOf(snapshot.server.name);
    yield* control.attachServer(org.id, project.id, {
      slug: serverSlug,
      url,
      ...(command === undefined ? {} : { transport: "stdio" as const, command }),
      snapshotDigest: snapshotRef.digest,
      credentialMode: "none",
    }, tryActor).pipe(Effect.orDie);
    const key = yield* control.createApiKey(org.id, project.id, { name: "try key" }, tryActor).pipe(Effect.orDie);

    const now = yield* Clock.currentTimeMillis;
    const host = (options.trustProxy ? request.headers["x-forwarded-host"] : undefined) ?? request.headers.host ?? "localhost";
    const proto = (options.trustProxy ? request.headers["x-forwarded-proto"] : undefined) ?? "http";
    const baseUrl = `${proto}://${host}/p/${project.publicSlug}`;
    const firstTool = snapshot.tools[0]?.name;
    return yield* HttpServerResponse.json(
      {
        project: project.publicSlug,
        server: serverSlug,
        protocolVersion: snapshot.protocolVersion,
        tools: snapshot.tools.length,
        resources: snapshot.resources.length,
        prompts: snapshot.prompts.length,
        apiKey: key.token,
        baseUrl,
        openapi: `${baseUrl}/openapi.json`,
        docs: `${baseUrl}/docs`,
        expiresAt: DateTime.formatIso(DateTime.makeUnsafe(now + tryTtlMs)),
        ...(firstTool === undefined ? {} : { firstTool }),
      },
      { status: 201, headers: { "cache-control": "no-store" } },
    ).pipe(Effect.orDie);
  }).pipe(Effect.provide(ControlCryptoLive));

/** The `/v1/try` route. Its services are captured when the layer builds, like the gateway's. */
export const selfHostTryRouteLayer = (options: TryRouteOptions) => Layer.unwrap(
  Effect.gen(function* () {
    const control = yield* ControlPlane;
    const upstream = yield* McpUpstream;
    const rateLimiter = yield* RateLimiter;
    const authn = yield* Authn;
    return HttpRouter.add("POST", "/v1/try", tryHandler(options, control, upstream, rateLimiter, authn));
  }),
);

/** Deletes expired try organizations once. Exported so the job runner and focused verification share one rule. */
export const cleanupExpiredTryOrgs = Effect.gen(function* () {
  const control = yield* ControlPlane;
  const now = yield* Clock.currentTimeMillis;
  const orgs = yield* control.listOrgs();
  for (const org of orgs) {
    if (org.slug.startsWith(tryOrgPrefix) && now - org.createdAt >= tryTtlMs) {
      yield* control.deleteOrg(org.id, "try-cleanup").pipe(Effect.ignore);
    }
  }
});

/** The self-host job runner: an in-process, scoped loop. SQLite rows have no TTL, so this supplies expiry. */
export const TryJobRunnerLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const loop = Effect.gen(function* () {
      yield* cleanupExpiredTryOrgs.pipe(Effect.ignore);
      yield* Effect.sleep("10 minutes");
    }).pipe(Effect.forever);
    yield* Effect.forkScoped(loop);
  }),
);
