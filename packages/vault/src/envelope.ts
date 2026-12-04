/** Versioned vault ciphertexts: `mta1|alg|kid|nonce|ct`, with nonce and ciphertext in unpadded base64url. */
import { Effect, Result } from "effect";
import { Base64Url } from "effect/encoding";
import { VaultError } from "./errors.ts";

export const envelopeVersion = "mta1" as const;
export const xchacha20Poly1305Wire = "xchacha20poly1305" as const;
export const xchacha20NonceLength = 24 as const;
export const xchacha20TagLength = 16 as const;

export interface EnvelopeParts {
  readonly keyId: string;
  readonly nonce: Uint8Array;
  readonly ciphertext: Uint8Array;
}

export const serializeEnvelope = (parts: EnvelopeParts): string =>
  [
    envelopeVersion,
    xchacha20Poly1305Wire,
    parts.keyId,
    Base64Url.encode(parts.nonce),
    Base64Url.encode(parts.ciphertext),
  ].join("|");

const malformed = (message: string) => new VaultError({ reason: "malformed-ciphertext", message });

const decodePart = (input: string, field: string) => {
  const decoded = Base64Url.decode(input);
  if (!Result.isSuccess(decoded) || Base64Url.encode(decoded.success) !== input) {
    return Effect.fail(malformed(`${field} is not canonical unpadded base64url`));
  }
  return Effect.succeed(decoded.success);
};

/** Parses and validates a vault ciphertext without decrypting it. */
export const parseEnvelope = Effect.fnUntraced(function* (serialized: string) {
  const parts = serialized.split("|");
  if (parts.length !== 5 || parts[0] !== envelopeVersion) {
    return yield* malformed("ciphertext must have the form mta1|alg|kid|nonce|ct");
  }
  if (parts[1] !== xchacha20Poly1305Wire) {
    return yield* new VaultError({ reason: "unsupported-algorithm", message: `unsupported ciphertext algorithm ${parts[1]}` });
  }
  const keyId = parts[2]!;
  if (!/^[A-Za-z0-9_-]+$/u.test(keyId)) {
    return yield* malformed("kid must contain only URL-safe base64 characters");
  }
  const nonce = yield* decodePart(parts[3]!, "nonce");
  if (nonce.length !== xchacha20NonceLength) {
    return yield* malformed("nonce must decode to 24 bytes");
  }
  const ciphertext = yield* decodePart(parts[4]!, "ciphertext");
  if (ciphertext.length < xchacha20TagLength) {
    return yield* malformed("ciphertext is shorter than the authentication tag");
  }
  return { keyId, nonce, ciphertext } satisfies EnvelopeParts;
});
