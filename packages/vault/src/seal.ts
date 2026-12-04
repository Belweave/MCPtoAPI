/** Sealed small tokens: encrypted, authenticated, expiring and safe to hand to clients. */
import { Clock, Effect, Result } from "effect";
import { Aead, Kdf, SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { sealAad, utf8, validateKeyId, validateSealContext } from "./context.ts";
import { xchacha20NonceLength, xchacha20Poly1305Wire, xchacha20TagLength } from "./envelope.ts";
import { VaultError } from "./errors.ts";
import type { RootKey, SealContext } from "./model.ts";

const algorithm = Aead.xchacha20Poly1305;
const sealVersion = "mtas1" as const;

const invalidKey = (message: string) => new VaultError({ reason: "invalid-key", message });
const malformed = (message: string) => new VaultError({ reason: "malformed-ciphertext", message });
const decryptionFailed = () =>
  new VaultError({ reason: "decryption-failed", message: "sealed token authentication failed" });

const validateRootKey = (rootKey: RootKey) =>
  rootKey.bytes.length === 32
    ? Effect.void
    : Effect.fail(invalidKey("root key must be exactly 32 bytes (256 bits)"));

/**
 * Derives the sealing key with HKDF-SHA-384. It is separate from every KEK and DEK because
 * its info string is in the `mcptoapi/vault/seal/v1` domain.
 */
export const deriveSealingKey = Effect.fnUntraced(function* (
  rootKey: RootKey,
  org: string,
  project: string,
  keyId: string,
) {
  yield* validateRootKey(rootKey);
  if (org.length === 0 || org.includes("|")) return yield* invalidKey("org must be non-empty and must not contain |");
  if (project.length === 0 || project.includes("|")) {
    return yield* invalidKey("project must be non-empty and must not contain |");
  }
  yield* validateKeyId(keyId);
  const kdf = yield* Kdf.Kdf;
  const bytes = yield* kdf.derive(Kdf.hkdfSha384, rootKey.bytes, {
    salt: utf8(org),
    info: utf8(`mcptoapi/vault/seal/v1|${project}|${keyId}`),
    length: 32,
  });
  return yield* Aead.key(algorithm, bytes);
});

export const serializeSealedToken = (parts: {
  readonly keyId: string;
  readonly expiresAtMillis: number;
  readonly nonce: Uint8Array;
  readonly ciphertext: Uint8Array;
}): string =>
  [
    sealVersion,
    xchacha20Poly1305Wire,
    parts.keyId,
    String(parts.expiresAtMillis),
    Base64Url.encode(parts.nonce),
    Base64Url.encode(parts.ciphertext),
  ].join("|");

const decodePart = (input: string, field: string) => {
  const decoded = Base64Url.decode(input);
  if (!Result.isSuccess(decoded) || Base64Url.encode(decoded.success) !== input) {
    return Effect.fail(malformed(`${field} is not canonical unpadded base64url`));
  }
  return Effect.succeed(decoded.success);
};

/** Encrypts a small token payload. The plaintext expiry in the header is also part of the AAD. */
export const seal = Effect.fnUntraced(function* (rootKey: RootKey, context: SealContext, plaintext: Uint8Array) {
  yield* validateSealContext(context);
  const random = yield* SecureRandom.SecureRandom;
  const aead = yield* Aead.Aead;
  const key = yield* deriveSealingKey(rootKey, context.org, context.project, context.keyId);
  const nonce = yield* random.randomBytes(algorithm.nonceLength);
  const ciphertext = yield* aead.encrypt(key, plaintext, { nonce, aad: sealAad(context) });
  return serializeSealedToken({
    keyId: context.keyId,
    expiresAtMillis: context.expiresAtMillis,
    nonce,
    ciphertext,
  });
});

/** Opens a sealed token, authenticating it before reporting whether its expiry has passed. */
export const open = Effect.fnUntraced(function* (rootKey: RootKey, org: string, project: string, token: string) {
  yield* validateRootKey(rootKey);
  const parts = token.split("|");
  if (parts.length !== 6 || parts[0] !== sealVersion) {
    return yield* malformed("sealed token must have the form mtas1|alg|kid|exp|nonce|ct");
  }
  if (parts[1] !== xchacha20Poly1305Wire) {
    return yield* new VaultError({ reason: "unsupported-algorithm", message: `unsupported sealed-token algorithm ${parts[1]}` });
  }
  const keyId = parts[2]!;
  yield* validateKeyId(keyId);
  if (!/^[0-9]+$/u.test(parts[3]!)) return yield* malformed("expiry must be decimal milliseconds");
  const expiresAtMillis = Number(parts[3]);
  if (!Number.isSafeInteger(expiresAtMillis) || expiresAtMillis <= 0) {
    return yield* malformed("expiry must be a positive safe integer");
  }
  const nonce = yield* decodePart(parts[4]!, "nonce");
  if (nonce.length !== xchacha20NonceLength) return yield* malformed("nonce must decode to 24 bytes");
  const ciphertext = yield* decodePart(parts[5]!, "ciphertext");
  if (ciphertext.length < xchacha20TagLength) {
    return yield* malformed("ciphertext is shorter than the authentication tag");
  }

  const context = { org, project, keyId, expiresAtMillis } satisfies SealContext;
  yield* validateSealContext(context);
  const aead = yield* Aead.Aead;
  const key = yield* deriveSealingKey(rootKey, org, project, keyId);
  const plaintext = yield* aead.decrypt(key, ciphertext, { nonce, aad: sealAad(context) }).pipe(
    Effect.mapError(decryptionFailed),
  );
  const now = yield* Clock.currentTimeMillis;
  if (now >= expiresAtMillis) {
    return yield* new VaultError({ reason: "expired", message: "sealed token has expired" });
  }
  return plaintext;
});
