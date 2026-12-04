import { Schema } from "effect";

/** Machine-readable reasons the vault can reject input or ciphertext. */
export const VaultErrorReason = Schema.Literals([
  "invalid-key",
  "invalid-context",
  "malformed-ciphertext",
  "unsupported-algorithm",
  "decryption-failed",
  "expired",
  "invalid-token",
]);
export type VaultErrorReason = typeof VaultErrorReason.Type;

/** Vault-domain failure. Cryptographic authentication failures carry no detail that could become an oracle. */
export class VaultError extends Schema.TaggedError<VaultError>()("VaultError", {
  reason: VaultErrorReason,
  message: Schema.String,
}) {}
