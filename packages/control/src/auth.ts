/** Bootstrap admin authentication behind the single `Authn` seam. */
import { Context, Effect, Layer, Redacted, Result, Schema } from "effect";
import { Mac } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { HttpApiMiddleware, HttpApiSecurity } from "effect/http-api";
import { deriveTokenPepper, type RootKey } from "@mcptoapi/vault";
import { ControlConfig, VaultRootKey } from "./config.ts";
import { ControlCryptoLive } from "./crypto.ts";

const encoder = new TextEncoder();
const hashVersion = "mtah1" as const;
const hashAlgorithm = "hmac-sha384" as const;

/** Hashes any opaque bootstrap admin token with the vault's keyed HMAC domain. */
export const hashAdminToken = Effect.fnUntraced(function* (rootKey: RootKey, token: string) {
  const pepper = yield* deriveTokenPepper(rootKey);
  const mac = yield* Mac.Mac;
  const digest = yield* mac.sign(pepper.key, encoder.encode(token));
  return `${hashVersion}|${hashAlgorithm}|${Base64Url.encode(digest)}`;
});

/** Constant-time verification of an opaque bootstrap admin token against its stored HMAC. */
export const verifyAdminToken = Effect.fnUntraced(function* (rootKey: RootKey, token: string, storedHash: string) {
  const parts = storedHash.split("|");
  if (parts.length !== 3 || parts[0] !== hashVersion || parts[1] !== hashAlgorithm) return false;
  const decoded = Base64Url.decode(parts[2]!);
  if (!Result.isSuccess(decoded) || Base64Url.encode(decoded.success) !== parts[2]) return false;
  const pepper = yield* deriveTokenPepper(rootKey);
  const mac = yield* Mac.Mac;
  return yield* mac.verify(pepper.key, decoded.success, encoder.encode(token));
});

/** The authentication seam. Better Auth replaces the implementation, not the consumers. */
export class Authn extends Context.Service<Authn, {
  readonly verify: (token: string) => Effect.Effect<boolean>;
}>()("@mcptoapi/control/Authn") {}

/** Bootstrap implementation for `MCPTOAPI_ADMIN_TOKEN`, stored only as a keyed hash in config. */
export const BootstrapAuthnLive = Layer.effect(
  Authn,
  Effect.gen(function* () {
    const config = yield* ControlConfig;
    const rootKey = yield* VaultRootKey;
    const pepper = yield* deriveTokenPepper(rootKey);
    const mac = yield* Mac.Mac;
    return Authn.of({
      verify: (token) => {
        const parts = config.adminTokenHash.split("|");
        if (parts.length !== 3 || parts[0] !== hashVersion || parts[1] !== hashAlgorithm) return Effect.succeed(false);
        const decoded = Base64Url.decode(parts[2]!);
        if (!Result.isSuccess(decoded) || Base64Url.encode(decoded.success) !== parts[2]) return Effect.succeed(false);
        return mac.verify(pepper.key, decoded.success, encoder.encode(token)).pipe(
          Effect.catch(() => Effect.succeed(false)),
        );
      },
    });
  }),
).pipe(Layer.provide(ControlCryptoLive));

export class CurrentAdmin extends Context.Service<CurrentAdmin, { readonly subject: string }>()(
  "@mcptoapi/control/CurrentAdmin",
) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {}

/** Bearer auth middleware for the management API. */
export class ControlAuthorization extends HttpApiMiddleware.Service<ControlAuthorization, {
  provides: CurrentAdmin;
  requires: never;
}>()("@mcptoapi/control/ControlAuthorization", {
  requiredForClient: true,
  security: { bearer: HttpApiSecurity.bearer },
  error: Unauthorized,
}) {}

export const ControlAuthorizationLive = Layer.effect(
  ControlAuthorization,
  Effect.gen(function* () {
    const authn = yield* Authn;
    return ControlAuthorization.of({
      bearer: Effect.fnUntraced(function* (httpEffect, { credential }) {
        const token = Redacted.value(credential);
        if (!(yield* authn.verify(token))) {
          return yield* new Unauthorized({ message: "Missing or invalid bearer token" });
        }
        return yield* Effect.provideService(httpEffect, CurrentAdmin, { subject: "bootstrap-admin" });
      }),
    });
  }),
);
