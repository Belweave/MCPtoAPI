/** Root-key derivation, DEK lifecycle and tenant-scoped payload encryption. */
import { Effect } from "effect";
import { Aead, Kdf, SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { dekWrapAad, payloadAad, utf8, validateSecretContext, validateSecretPath } from "./context.ts";
import { parseEnvelope, serializeEnvelope } from "./envelope.ts";
import { VaultError } from "./errors.ts";
import type { DekEnvelope, RootKey, SecretContext, SecretPath } from "./model.ts";

const algorithm = Aead.xchacha20Poly1305;
const dekKidPrefix = "k";

const invalidKey = (message: string) => new VaultError({ reason: "invalid-key", message });
const decryptionFailed = () =>
  new VaultError({ reason: "decryption-failed", message: "ciphertext authentication failed" });

const validateRootKey = (rootKey: RootKey) =>
  rootKey.bytes.length === 32
    ? Effect.void
    : Effect.fail(invalidKey("root key must be exactly 32 bytes (256 bits)"));

/** Builds a root key object from 32 bytes, copying the input. */
export const rootKeyFromBytes = (bytes: Uint8Array) =>
  bytes.length === 32
    ? Effect.succeed({ bytes: new Uint8Array(bytes) } satisfies RootKey)
    : Effect.fail(invalidKey("root key must be exactly 32 bytes (256 bits)"));

/** Generates a fresh 256-bit root key. Production deployment normally loads one from a secrets store instead. */
export const generateRootKey = Effect.fnUntraced(function* () {
  const random = yield* SecureRandom.SecureRandom;
  return { bytes: yield* random.randomBytes(32) } satisfies RootKey;
});

const kekKid = (epoch: number) => `e${epoch}`;

const validateEpoch = (epoch: number) =>
  Number.isSafeInteger(epoch) && epoch > 0
    ? Effect.void
    : Effect.fail(invalidKey("epoch must be a positive safe integer"));

/**
 * Derives the org epoch KEK with HKDF-SHA-384.
 * Salt is the UTF-8 org id; info is `mcptoapi/vault/kek/v1|<epoch>`.
 */
export const deriveKek = Effect.fnUntraced(function* (rootKey: RootKey, org: string, epoch: number) {
  yield* validateRootKey(rootKey);
  yield* validateEpoch(epoch);
  if (org.length === 0 || org.includes("|")) {
    return yield* invalidKey("org must be non-empty and must not contain |");
  }
  const kdf = yield* Kdf.Kdf;
  const bytes = yield* kdf.derive(Kdf.hkdfSha384, rootKey.bytes, {
    salt: utf8(org),
    info: utf8(`mcptoapi/vault/kek/v1|${epoch}`),
    length: 32,
  });
  return yield* Aead.key(algorithm, bytes);
});

const wrapDekBytes = Effect.fnUntraced(function* (
  rootKey: RootKey,
  path: SecretPath,
  epoch: number,
  dekBytes: Uint8Array,
) {
  yield* validateSecretPath(path);
  const random = yield* SecureRandom.SecureRandom;
  const aead = yield* Aead.Aead;
  const kek = yield* deriveKek(rootKey, path.org, epoch);
  const nonce = yield* random.randomBytes(algorithm.nonceLength);
  const ciphertext = yield* aead.encrypt(kek, dekBytes, { nonce, aad: dekWrapAad(path) });
  return serializeEnvelope({ keyId: kekKid(epoch), nonce, ciphertext });
});

/** Creates a random 256-bit DEK for one secret and returns only its wrapped form for storage. */
export const createDek = Effect.fnUntraced(function* (rootKey: RootKey, path: SecretPath, epoch: number) {
  yield* validateEpoch(epoch);
  const random = yield* SecureRandom.SecureRandom;
  const dekBytes = yield* random.randomBytes(algorithm.keyLength);
  const keyIdBytes = yield* random.randomBytes(16);
  const keyId = `${dekKidPrefix}${Base64Url.encode(keyIdBytes)}`;
  const wrappedDek = yield* wrapDekBytes(rootKey, path, epoch, dekBytes);
  return { keyId, wrappedDek } satisfies DekEnvelope;
});


const parseEpochKid = (keyId: string) => {
  if (!/^e[1-9][0-9]*$/u.test(keyId)) return undefined;
  const epoch = Number(keyId.slice(1));
  return Number.isSafeInteger(epoch) ? epoch : undefined;
};

const unwrapDekBytes = Effect.fnUntraced(function* (rootKey: RootKey, path: SecretPath, envelope: DekEnvelope) {
  yield* validateSecretPath(path);
  const parsed = yield* parseEnvelope(envelope.wrappedDek);
  const epoch = parseEpochKid(parsed.keyId);
  if (epoch === undefined) {
    return yield* new VaultError({ reason: "malformed-ciphertext", message: "wrapped DEK kid must be e<epoch>" });
  }
  const aead = yield* Aead.Aead;
  const kek = yield* deriveKek(rootKey, path.org, epoch);
  const opened = yield* aead.decrypt(kek, parsed.ciphertext, {
    nonce: parsed.nonce,
    aad: dekWrapAad(path),
  }).pipe(Effect.mapError(decryptionFailed));
  if (opened.length !== algorithm.keyLength) {
    return yield* new VaultError({ reason: "malformed-ciphertext", message: "wrapped DEK must decrypt to 32 bytes" });
  }
  return opened;
});

/** Unwraps a stored DEK into an opaque AEAD key. The epoch is read from the wrapped DEK's own `kid`. */
export const unwrapDek = Effect.fnUntraced(function* (rootKey: RootKey, path: SecretPath, envelope: DekEnvelope) {
  const bytes = yield* unwrapDekBytes(rootKey, path, envelope);
  return yield* Aead.key(algorithm, bytes);
});

/** Rotates the org KEK epoch by re-wrapping the same DEK. Payload ciphertexts are not touched. */
export const rotateDek = Effect.fnUntraced(function* (
  rootKey: RootKey,
  path: SecretPath,
  envelope: DekEnvelope,
  newEpoch: number,
) {
  yield* validateEpoch(newEpoch);
  const dekBytes = yield* unwrapDekBytes(rootKey, path, envelope);
  const wrappedDek = yield* wrapDekBytes(rootKey, path, newEpoch, dekBytes);
  return { ...envelope, wrappedDek } satisfies DekEnvelope;
});

/** Encrypts with an already unwrapped DEK. Callers that encrypt many versions can unwrap once and reuse the key. */
export const encryptSecretWithDek = Effect.fnUntraced(function* (
  dek: Aead.Key,
  keyId: string,
  context: SecretContext,
  plaintext: Uint8Array,
) {
  yield* validateSecretContext(context);
  const random = yield* SecureRandom.SecureRandom;
  const aead = yield* Aead.Aead;
  const nonce = yield* random.randomBytes(algorithm.nonceLength);
  const ciphertext = yield* aead.encrypt(dek, plaintext, { nonce, aad: payloadAad(context) });
  return serializeEnvelope({ keyId, nonce, ciphertext });
});

/** Decrypts with an already unwrapped DEK after checking that the ciphertext `kid` names it. */
export const decryptSecretWithDek = Effect.fnUntraced(function* (
  dek: Aead.Key,
  keyId: string,
  context: SecretContext,
  serialized: string,
) {
  yield* validateSecretContext(context);
  const parsed = yield* parseEnvelope(serialized);
  if (parsed.keyId !== keyId) {
    return yield* decryptionFailed();
  }
  const aead = yield* Aead.Aead;
  return yield* aead.decrypt(dek, parsed.ciphertext, {
    nonce: parsed.nonce,
    aad: payloadAad(context),
  }).pipe(Effect.mapError(decryptionFailed));
});

/** Encrypts one secret payload under its wrapped DEK. The AAD is exactly org|project|secret|version. */
export const encryptSecret = Effect.fnUntraced(function* (
  rootKey: RootKey,
  envelope: DekEnvelope,
  context: SecretContext,
  plaintext: Uint8Array,
) {
  const dek = yield* unwrapDek(rootKey, context, envelope);
  return yield* encryptSecretWithDek(dek, envelope.keyId, context, plaintext);
});

/** Decrypts one secret payload under its wrapped DEK. */
export const decryptSecret = Effect.fnUntraced(function* (
  rootKey: RootKey,
  envelope: DekEnvelope,
  context: SecretContext,
  serialized: string,
) {
  const dek = yield* unwrapDek(rootKey, context, envelope);
  return yield* decryptSecretWithDek(dek, envelope.keyId, context, serialized);
});
