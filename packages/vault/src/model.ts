/** Domain types shared by the vault's envelope, token-sealing and API-key operations. */

/** A 256-bit root key, normally supplied by a secrets store as `MCPTOAPI_ROOT_KEY`. */
export interface RootKey {
  readonly bytes: Uint8Array;
}

/** The tenant-scoped identity of one secret. A DEK is minted for this triple, not for one version. */
export interface SecretPath {
  readonly org: string;
  readonly project: string;
  readonly secretId: string;
}

/** The exact context bound into every payload ciphertext as `org|project|secret|version`. */
export interface SecretContext extends SecretPath {
  readonly version: number;
}

/** A DEK encrypted under the org's epoch KEK. `wrappedDek` is the only form durable storage may persist. */
export interface DekEnvelope {
  /** Stable random identifier of the plaintext DEK. Payload ciphertexts name this in their `kid` field. */
  readonly keyId: string;
  /** Versioned ciphertext of the DEK under the epoch KEK. Its `kid` is `e<epoch>`. */
  readonly wrappedDek: string;
}

/** Context for a small sealed token such as an MRTR requestState. */
export interface SealContext {
  readonly org: string;
  readonly project: string;
  /** Public key-set identifier carried in the token header. URL-safe base64 characters only. */
  readonly keyId: string;
  /** Unix time in milliseconds at and after which the token is invalid. */
  readonly expiresAtMillis: number;
}
