/** Validation and byte encodings for tenant context and authenticated additional data. */
import { Effect } from "effect";
import { VaultError } from "./errors.ts";
import type { SealContext, SecretContext, SecretPath } from "./model.ts";

const encoder = new TextEncoder();

export const utf8 = (value: string): Uint8Array => encoder.encode(value);

const invalidContext = (message: string) => new VaultError({ reason: "invalid-context", message });

const checkComponent = (name: string, value: string) =>
  value.length === 0
    ? Effect.fail(invalidContext(`${name} must not be empty`))
    : value.includes("|")
      ? Effect.fail(invalidContext(`${name} must not contain the AAD separator |`))
      : Effect.void;

export const validateSecretPath = Effect.fnUntraced(function* (path: SecretPath) {
  yield* checkComponent("org", path.org);
  yield* checkComponent("project", path.project);
  yield* checkComponent("secretId", path.secretId);
});

export const validateSecretContext = Effect.fnUntraced(function* (context: SecretContext) {
  if (!Number.isSafeInteger(context.version) || context.version <= 0) {
    return yield* invalidContext("version must be a positive safe integer");
  }
  yield* validateSecretPath(context);
});

export const validateKeyId = (keyId: string) =>
  /^[A-Za-z0-9_-]+$/u.test(keyId)
    ? Effect.void
    : Effect.fail(invalidContext("keyId must contain only URL-safe base64 characters"));

export const validateSealContext = Effect.fnUntraced(function* (context: SealContext) {
  yield* checkComponent("org", context.org);
  yield* checkComponent("project", context.project);
  yield* validateKeyId(context.keyId);
  if (!Number.isSafeInteger(context.expiresAtMillis) || context.expiresAtMillis <= 0) {
    return yield* invalidContext("expiresAtMillis must be a positive safe integer");
  }
});

/** ADR-0010 payload AAD, exactly `org|project|secret|version` before UTF-8 encoding. */
export const payloadAad = (context: SecretContext): Uint8Array =>
  utf8(`${context.org}|${context.project}|${context.secretId}|${context.version}`);

/** DEK wrapping uses a different purpose string so a wrap ciphertext can never be confused with a payload. */
export const dekWrapAad = (path: SecretPath): Uint8Array => utf8(`${path.org}|${path.project}|${path.secretId}|dek`);

/** Sealed-token AAD. The expiry is authenticated here and carried in plaintext in the token header. */
export const sealAad = (context: SealContext): Uint8Array =>
  utf8(`${context.org}|${context.project}|${context.keyId}|${context.expiresAtMillis}`);
