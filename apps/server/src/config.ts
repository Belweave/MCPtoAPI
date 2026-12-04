/** Self-host process configuration. SQLite is the default; DATABASE_URL opts in to Postgres. */
import { Effect, Result } from "effect";
import { Base64Url } from "effect/encoding";
import { rootKeyFromBytes, type RootKey } from "@mcptoapi/vault";

export interface SelfHostConfig {
  readonly host: string;
  readonly port: number;
  readonly rootKey: RootKey;
  /** Bootstrap management-API token. When absent the management API remains closed and `/v1/try` is the onboarding path. */
  readonly adminToken?: string;
  /** PostgreSQL connection URL. Any other database URL scheme is rejected. */
  readonly databaseUrl?: string;
  readonly sqliteFilename: string;
  /** Trust `x-forwarded-*` headers (client address, host, scheme). Only behind a proxy that overwrites them. */
  readonly trustProxy: boolean;
  /** Let unauthenticated `/v1/try` dial loopback, private and link-local addresses. Off by default: SSRF. */
  readonly tryAllowPrivate: boolean;
}

export const decodeRootKey = (encoded: string) =>
  Effect.gen(function* () {
    const decoded = Base64Url.decode(encoded.trim());
    if (!Result.isSuccess(decoded)) return yield* Effect.die(new Error("MCPTOAPI_ROOT_KEY must be base64url"));
    return yield* rootKeyFromBytes(decoded.success).pipe(Effect.orDie);
  });

const integerPort = (raw: string | undefined) => {
  if (raw === undefined || raw.length === 0) return 3000;
  const port = Number(raw);
  return Number.isInteger(port) && port >= 0 && port <= 65535 ? port : undefined;
};

/** Reads process configuration. Missing or malformed required values are startup defects. */
export const loadSelfHostConfig = (env: Readonly<Record<string, string | undefined>> = process.env) =>
  Effect.gen(function* () {
    const encodedRootKey = env.MCPTOAPI_ROOT_KEY;
    if (encodedRootKey === undefined || encodedRootKey.trim().length === 0) {
      return yield* Effect.die(new Error("MCPTOAPI_ROOT_KEY is required (base64url-encoded 32 bytes)"));
    }
    const port = integerPort(env.PORT);
    if (port === undefined) return yield* Effect.die(new Error("PORT must be an integer from 0 to 65535"));
    const databaseUrl = env.DATABASE_URL?.trim();
    if (databaseUrl !== undefined && databaseUrl.length > 0 && !/^postgres(?:ql)?:\/\//iu.test(databaseUrl)) {
      return yield* Effect.die(new Error("DATABASE_URL must be a postgres:// or postgresql:// URL"));
    }
    return {
      host: env.HOST ?? "0.0.0.0",
      port,
      rootKey: yield* decodeRootKey(encodedRootKey),
      ...(env.MCPTOAPI_ADMIN_TOKEN === undefined || env.MCPTOAPI_ADMIN_TOKEN.length === 0
        ? {}
        : { adminToken: env.MCPTOAPI_ADMIN_TOKEN }),
      ...(databaseUrl === undefined || databaseUrl.length === 0 ? {} : { databaseUrl }),
      sqliteFilename: env.MCPTOAPI_SQLITE ?? "./mcptoapi.sqlite",
      trustProxy: env.MCPTOAPI_TRUST_PROXY === "1",
      tryAllowPrivate: env.MCPTOAPI_TRY_ALLOW_PRIVATE === "1",
    } satisfies SelfHostConfig;
  });
