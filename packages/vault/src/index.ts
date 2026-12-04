/**
 * @mcptoapi/vault: symmetric-only envelope encryption (ADR-0010).
 *
 * Wire format note: ADR-0010 and the implementation use `|` separators:
 * `mta1|alg|kid|nonce|ct`. SHA-3 is not exposed by WebCrypto or effect/crypto 4.2.0,
 * so API-token storage hashes are HMAC-SHA-384 under a separate pepper key.
 */
export * from "./api-token.ts";
export * from "./envelope.ts";
export * from "./errors.ts";
export * from "./keys.ts";
export * from "./model.ts";
export * from "./seal.ts";
