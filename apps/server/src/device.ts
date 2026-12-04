/** RFC 8628 device authorization for the self-host server. Device access tokens are ordinary opaque
 * 256-bit tokens, stored only as keyed HMACs (ADR-0010/0011); the approval page requires a management credential. */
import { Clock, Effect, Layer, Option, Result } from "effect";
import { Digest, Kdf, Mac, SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { SqlClient } from "effect/sql";
import type { SqlError as SqlErrorModule } from "effect/sql";
import { Authn, ControlConfig } from "@mcptoapi/control";
import { VaultRootKey } from "@mcptoapi/control";
import { deriveTokenPepper, generateApiToken, hashApiToken, isApiToken } from "@mcptoapi/vault";
import { ControlCryptoLive } from "@mcptoapi/control";
import { RateLimiter } from "@mcptoapi/gateway";
import { clientAddress } from "./try.ts";

type SqlError = SqlErrorModule.SqlError;

const encoder = new TextEncoder();
/** Device access tokens carry management access, so they expire; `mcptoapi login` issues a fresh one. */
export const deviceTokenTtlMs = 30 * 24 * 60 * 60 * 1000;
const deviceGrant = "urn:ietf:params:oauth:grant-type:device_code";
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

interface DeviceRow {
  readonly device_code_hash: string;
  readonly user_code: string;
  readonly client_name: string;
  readonly status: string;
  readonly interval_seconds: number;
  readonly expires_at: number;
  readonly last_poll_at: number | null;
  readonly access_token_hash: string | null;
  readonly access_token_expires_at: number | null;
  readonly created_at: number;
  readonly updated_at: number;
}

const rowsAs = <A>(rows: ReadonlyArray<unknown>): ReadonlyArray<A> => rows as ReadonlyArray<A>;
const exec = <A>(effect: Effect.Effect<A, SqlError>): Effect.Effect<A> => effect.pipe(Effect.orDie);

const createDeviceSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* exec(sql`CREATE TABLE IF NOT EXISTS device_authorizations (
    device_code_hash TEXT PRIMARY KEY,
    user_code TEXT NOT NULL UNIQUE,
    client_name TEXT NOT NULL,
    status TEXT NOT NULL,
    interval_seconds INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_poll_at INTEGER,
    access_token_hash TEXT,
    access_token_expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`.withoutTransform);
  yield* exec(sql`CREATE INDEX IF NOT EXISTS device_authorizations_user_code_idx ON device_authorizations (user_code)`.withoutTransform);
});

const userCode = Effect.fnUntraced(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const bytes = yield* random.randomBytes(8);
  const raw = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
});

const hashDeviceValue = Effect.fnUntraced(function* (value: string) {
  const digest = yield* Digest.Digest;
  return `mtah1|sha384|${Base64Url.encode(yield* digest.digest(Digest.sha384, encoder.encode(value)))}`;
});

const readBody = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const contentType = request.headers["content-type"] ?? "";
  if (contentType.includes("application/json")) {
    const value = yield* request.json.pipe(Effect.orDie);
    return (name: string) => typeof value === "object" && value !== null && name in value && typeof (value as Record<string, unknown>)[name] === "string"
      ? Option.some((value as Record<string, string>)[name]!)
      : Option.none();
  }
  const params = yield* request.urlParamsBody.pipe(Effect.orDie);
  return (name: string) => {
    const found = params.params.find(([key]) => key === name);
    return found === undefined ? Option.none() : Option.some(String(found[1]));
  };
});

const oauthError = (error: string, description: string, status = 400) =>
  HttpServerResponse.jsonUnsafe({ error, error_description: description }, { status });

const rowByDeviceCode = Effect.fnUntraced(function* (deviceCode: string) {
  const sql = yield* SqlClient.SqlClient;
  const hash = yield* hashDeviceValue(deviceCode);
  const rows = yield* exec(sql`SELECT * FROM device_authorizations WHERE device_code_hash = ${hash}`.withoutTransform);
  return rowsAs<DeviceRow>(rows)[0];
});

const routeDeviceCode = (options: DeviceRouteOptions) => Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const sql = yield* SqlClient.SqlClient;
  const rateLimiter = yield* RateLimiter;
  // Unauthenticated and it writes a row, so it is limited per client address and expired codes are swept here.
  if (!(yield* rateLimiter.allow(`device:${clientAddress(request, options)}`))) {
    return oauthError("slow_down", "Too many device authorization requests", 429);
  }
  const body = yield* readBody(request);
  const clientName = Option.getOrElse(body("client_name"), () => "mcptoapi-cli").slice(0, 100);
  const now = yield* Clock.currentTimeMillis;
  yield* exec(sql`DELETE FROM device_authorizations WHERE expires_at <= ${now} AND access_token_hash IS NULL`.withoutTransform);
  const random = yield* SecureRandom.SecureRandom;
  const secret = Base64Url.encode(yield* random.randomBytes(32));
  const code = yield* userCode();
  const deviceHash = yield* hashDeviceValue(secret);
  const expiresAt = now + 10 * 60_000;
  yield* exec(sql`
    INSERT INTO device_authorizations (device_code_hash, user_code, client_name, status, interval_seconds, expires_at, last_poll_at, access_token_hash, created_at, updated_at)
    VALUES (${deviceHash}, ${code}, ${clientName}, ${"pending"}, ${0}, ${expiresAt}, ${null}, ${null}, ${now}, ${now})
  `.withoutTransform);
  const host = request.headers.host ?? "localhost";
  const verificationUri = `http://${host}/device`;
  return HttpServerResponse.jsonUnsafe({
    device_code: secret,
    user_code: code,
    verification_uri: verificationUri,
    verification_uri_complete: `${verificationUri}?user_code=${encodeURIComponent(code)}`,
    expires_in: 600,
    interval: 0,
  });
});

const routeToken = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const sql = yield* SqlClient.SqlClient;
  const rootKey = yield* VaultRootKey;
  const body = yield* readBody(request);
  if (Option.getOrElse(body("grant_type"), () => "") !== deviceGrant) {
    return oauthError("unsupported_grant_type", "Only the RFC 8628 device_code grant is supported");
  }
  const presented = body("device_code");
  if (Option.isNone(presented)) return oauthError("invalid_request", "device_code is required");
  const row = yield* rowByDeviceCode(presented.value);
  const now = yield* Clock.currentTimeMillis;
  if (row === undefined) return oauthError("invalid_grant", "device_code is unknown");
  if (row.expires_at <= now) return oauthError("expired_token", "The device code expired; run mcptoapi login again");
  if (row.status !== "approved") {
    if (row.last_poll_at !== null && now - row.last_poll_at < row.interval_seconds * 1000) {
      yield* exec(sql`UPDATE device_authorizations SET last_poll_at = ${now}, updated_at = ${now} WHERE device_code_hash = ${row.device_code_hash}`.withoutTransform);
      return oauthError("slow_down", "Poll less frequently");
    }
    yield* exec(sql`UPDATE device_authorizations SET last_poll_at = ${now}, updated_at = ${now} WHERE device_code_hash = ${row.device_code_hash}`.withoutTransform);
    return oauthError("authorization_pending", "The user has not approved this device yet");
  }
  if (row.access_token_hash !== null) return oauthError("invalid_grant", "This device code was already redeemed");
  const pepper = yield* deriveTokenPepper(rootKey);
  const generated = yield* generateApiToken(pepper).pipe(Effect.orDie);
  const expiresAt = now + deviceTokenTtlMs;
  yield* exec(sql`
    UPDATE device_authorizations SET status = ${"redeemed"}, access_token_hash = ${generated.hash},
      access_token_expires_at = ${expiresAt}, updated_at = ${now}
    WHERE device_code_hash = ${row.device_code_hash}
  `.withoutTransform);
  return HttpServerResponse.jsonUnsafe({
    access_token: generated.token,
    token_type: "Bearer",
    expires_in: Math.floor(deviceTokenTtlMs / 1000),
    scope: "control",
  });
});

/** RFC 7009 revocation. Presenting the token is the authorization to revoke it; unknown tokens also return 200. */
const routeRevoke = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const sql = yield* SqlClient.SqlClient;
  const rootKey = yield* VaultRootKey;
  const body = yield* readBody(request);
  const token = body("token");
  if (Option.isNone(token)) return oauthError("invalid_request", "token is required");
  if (isApiToken(token.value)) {
    const pepper = yield* deriveTokenPepper(rootKey);
    const hash = yield* hashApiToken(pepper, token.value).pipe(Effect.catch(() => Effect.succeed("")));
    if (hash.length > 0) {
      const now = yield* Clock.currentTimeMillis;
      yield* exec(sql`
        UPDATE device_authorizations SET status = ${"revoked"}, access_token_hash = ${null}, access_token_expires_at = ${null},
          updated_at = ${now}
        WHERE access_token_hash = ${hash}
      `.withoutTransform);
    }
  }
  return HttpServerResponse.jsonUnsafe({ revoked: true });
});

const approveRow = Effect.fnUntraced(function* (code: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* exec(sql`SELECT * FROM device_authorizations WHERE user_code = ${code}`.withoutTransform);
  const row = rowsAs<DeviceRow>(rows)[0];
  if (row === undefined || row.expires_at <= now) return false;
  yield* exec(sql`UPDATE device_authorizations SET status = ${"approved"}, updated_at = ${now} WHERE device_code_hash = ${row.device_code_hash}`.withoutTransform);
  return true;
});

const isAuthorized = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const authn = yield* Authn;
  const header = request.headers.authorization;
  if (header === undefined || !header.startsWith("Bearer ")) return false;
  return yield* authn.verify(header.slice("Bearer ".length));
});

const routeApprove = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(yield* isAuthorized(request))) return oauthError("access_denied", "A valid management bearer token is required", 403);
  const body = yield* readBody(request);
  const code = body("user_code");
  if (Option.isNone(code)) return oauthError("invalid_request", "user_code is required");
  if (!(yield* approveRow(code.value.toUpperCase()))) return oauthError("invalid_grant", "Unknown or expired user_code");
  return HttpServerResponse.jsonUnsafe({ approved: true });
});

const escapeHtml = (value: string) => value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");

const routePage = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = new URL(request.originalUrl, "http://local");
  const code = url.searchParams.get("user_code") ?? "";
  return HttpServerResponse.html(`<!doctype html><title>Approve MCPtoAPI CLI</title><main style="font-family:system-ui;max-width:42rem;margin:4rem auto"><h1>Approve MCPtoAPI CLI</h1><p>Device code <strong>${escapeHtml(code)}</strong> is requesting management access.</p><p>Approve it by posting a management bearer token to <code>/oauth/device/approve</code> with <code>{"user_code":"${escapeHtml(code)}"}</code>.</p><p>This page intentionally does not collect or store the admin token.</p></main>`);
});

/** Routes implementing RFC 8628 plus the explicit self-host approval endpoint. Services are captured when the
 * layer builds, matching the gateway and `/v1/try` composition pattern. */
export interface DeviceRouteOptions {
  /** Trust x-forwarded-for for the per-client limit on device authorization requests. */
  readonly trustProxy: boolean;
}

export const deviceRoutesLayer = (options: DeviceRouteOptions) => Layer.unwrap(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rootKey = yield* VaultRootKey;
    const digest = yield* Digest.Digest;
    const mac = yield* Mac.Mac;
    const random = yield* SecureRandom.SecureRandom;
    const kdf = yield* Kdf.Kdf;
    const authn = yield* Authn;
    const rateLimiter = yield* RateLimiter;
    const captured = Layer.mergeAll(
      Layer.succeed(RateLimiter, rateLimiter),
      Layer.succeed(SqlClient.SqlClient, sql),
      Layer.succeed(VaultRootKey, rootKey),
      Layer.succeed(Digest.Digest, digest),
      Layer.succeed(Mac.Mac, mac),
      Layer.succeed(SecureRandom.SecureRandom, random),
      Layer.succeed(Kdf.Kdf, kdf),
      Layer.succeed(Authn, authn),
    );
    const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.provide(captured), Effect.orDie);
    return Layer.mergeAll(
      HttpRouter.add("POST", "/oauth/device/code", provide(routeDeviceCode(options))),
      HttpRouter.add("POST", "/oauth/token", provide(routeToken)),
      HttpRouter.add("POST", "/oauth/revoke", provide(routeRevoke)),
      HttpRouter.add("POST", "/oauth/device/approve", provide(routeApprove)),
      HttpRouter.add("GET", "/device", provide(routePage)),
    );
  }),
);

/** Bootstrap admin or any device access token authenticates management calls. */
export const SelfHostAuthnLive = Layer.effect(
  Authn,
  Effect.gen(function* () {
    yield* createDeviceSchema;
    const config = yield* ControlConfig;
    const rootKey = yield* VaultRootKey;
    const sql = yield* SqlClient.SqlClient;
    const pepper = yield* deriveTokenPepper(rootKey);
    const mac = yield* Mac.Mac;
    return Authn.of({
      verify: Effect.fnUntraced(function* (token) {
        if (isApiToken(token)) {
          const hash = yield* hashApiToken(pepper, token).pipe(
            Effect.provideService(Mac.Mac, mac),
            Effect.catch(() => Effect.succeed("")),
          );
          if (hash.length > 0) {
            const now = yield* Clock.currentTimeMillis;
            const rows = yield* exec(sql`
              SELECT access_token_hash FROM device_authorizations
              WHERE access_token_hash = ${hash} AND access_token_expires_at > ${now}
            `.withoutTransform);
            if (rows.length > 0) return true;
          }
        }
        const parts = config.adminTokenHash.split("|");
        if (parts.length !== 3 || parts[0] !== "mtah1" || parts[1] !== "hmac-sha384") return false;
        const decoded = Base64Url.decode(parts[2]!);
        if (!Result.isSuccess(decoded) || Base64Url.encode(decoded.success) !== parts[2]) return false;
        return yield* mac.verify(pepper.key, decoded.success, encoder.encode(token)).pipe(
          Effect.catch(() => Effect.succeed(false)),
        );
      }),
    });
  }),
).pipe(Layer.provide(ControlCryptoLive));
