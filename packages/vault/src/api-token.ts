/** Opaque consumer API tokens and their peppered, keyed storage hashes. */
import { Effect, Result } from "effect";
import { Kdf, Mac, SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { utf8 } from "./context.ts";
import { VaultError } from "./errors.ts";
import type { RootKey } from "./model.ts";

const tokenPrefix = "mta_live_" as const;
const hashVersion = "mtah1" as const;
const hashAlgorithm = "hmac-sha384" as const;

/** A 256-bit pepper key dedicated to API-token hashes. It never participates in encryption. */
export interface TokenPepper {
  readonly key: Mac.Key;
}

const invalidKey = (message: string) => new VaultError({ reason: "invalid-key", message });
const invalidToken = (message: string) => new VaultError({ reason: "invalid-token", message });

/** Builds a pepper from exactly 32 bytes, copying them into an opaque HMAC key. */
export const tokenPepperFromBytes = (bytes: Uint8Array) =>
  bytes.length === 32
    ? Effect.map(Mac.key(Mac.hmacSha384, bytes), (key) => ({ key }) satisfies TokenPepper)
    : Effect.fail(invalidKey("token pepper must be exactly 32 bytes (256 bits)"));

/**
 * Derives the token pepper from the root key with HKDF-SHA-384 in a domain separated from KEKs and sealing keys.
 * Deployments with a separate pepper secret can use `tokenPepperFromBytes` instead.
 */
export const deriveTokenPepper = Effect.fnUntraced(function* (rootKey: RootKey) {
  if (rootKey.bytes.length !== 32) return yield* invalidKey("root key must be exactly 32 bytes (256 bits)");
  const kdf = yield* Kdf.Kdf;
  const bytes = yield* kdf.derive(Kdf.hkdfSha384, rootKey.bytes, {
    salt: utf8("mcptoapi/vault/token-pepper/salt/v1"),
    info: utf8("mcptoapi/vault/token-pepper/v1"),
    length: 32,
  });
  return yield* tokenPepperFromBytes(bytes);
});

export const isApiToken = (token: string): boolean => /^mta_live_[A-Za-z0-9_-]{43}$/u.test(token);

/** Generates an opaque 256-bit API token and the only value durable storage may persist for it. */
export const generateApiToken = Effect.fnUntraced(function* (pepper: TokenPepper) {
  const random = yield* SecureRandom.SecureRandom;
  const token = `${tokenPrefix}${Base64Url.encode(yield* random.randomBytes(32))}`;
  const hash = yield* hashApiToken(pepper, token);
  return { token, hash } as const;
});

/** Hashes an API token with HMAC-SHA-384 under the pepper for storage. */
export const hashApiToken = Effect.fnUntraced(function* (pepper: TokenPepper, token: string) {
  if (!isApiToken(token)) return yield* invalidToken("API token must be mta_live_<base64url 32 bytes>");
  const mac = yield* Mac.Mac;
  const digest = yield* mac.sign(pepper.key, utf8(token));
  return `${hashVersion}|${hashAlgorithm}|${Base64Url.encode(digest)}`;
});

/** Verifies a presented token against a stored hash in constant time through effect/crypto Mac. */
export const verifyApiToken = Effect.fnUntraced(function* (pepper: TokenPepper, token: string, storedHash: string) {
  if (!isApiToken(token)) return false;
  const parts = storedHash.split("|");
  if (parts.length !== 3 || parts[0] !== hashVersion || parts[1] !== hashAlgorithm) return false;
  const decoded = Base64Url.decode(parts[2]!);
  if (!Result.isSuccess(decoded) || Base64Url.encode(decoded.success) !== parts[2]) return false;
  const mac = yield* Mac.Mac;
  return yield* mac.verify(pepper.key, decoded.success, utf8(token));
});
