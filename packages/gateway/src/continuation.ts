/** Vault-backed continuation token sealing (ADR-0007, ADR-0010). */
import { Effect, Layer } from "effect";
import { Aead, Kdf, SecureRandom } from "effect/crypto";
import { open, seal, VaultError, type RootKey } from "@mcptoapi/vault";
import { ContinuationSealer } from "./ports.ts";

const vaultCrypto = Layer.mergeAll(
  SecureRandom.layerWebCrypto,
  Aead.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto)),
  Kdf.layerWebCrypto,
);

const asVaultError = (error: { readonly _tag: string; readonly message?: string }) =>
  error._tag === "CryptoError"
    ? new VaultError({ reason: "malformed-ciphertext", message: error.message ?? "continuation sealing failed" })
    : (error as VaultError);

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

/** A continuation sealer bound to one 256-bit vault root key. `keyId` names the public sealing key set. */
export const vaultContinuationSealer = (rootKey: RootKey, keyId = "continuation") =>
  Layer.succeed(
    ContinuationSealer,
    ContinuationSealer.of({
      seal: (org, project, payload, expiresAtMillis) =>
        seal(rootKey, { org, project, keyId, expiresAtMillis }, utf8.encode(JSON.stringify(payload))).pipe(
          Effect.mapError(asVaultError),
          Effect.provide(vaultCrypto),
        ),
      open: (org, project, token) =>
        Effect.gen(function* () {
          // The vault opens any token sealed under this root for the org and project. Only tokens sealed in the
          // continuation domain are continuations, so a sealed credential or OAuth state is never accepted here.
          if (token.split("|")[2] !== keyId) {
            return yield* new VaultError({ reason: "malformed-ciphertext", message: "the token is not a continuation" });
          }
          const bytes = yield* open(rootKey, org, project, token);
          try {
            return JSON.parse(utf8Decoder.decode(bytes)) as unknown;
          } catch {
            return yield* Effect.fail({
              _tag: "VaultError" as const,
              reason: "malformed-ciphertext" as const,
              message: "sealed continuation plaintext is not JSON",
            });
          }
        }).pipe(
          Effect.mapError(asVaultError),
          Effect.provide(vaultCrypto),
        ),
    }),
  );
