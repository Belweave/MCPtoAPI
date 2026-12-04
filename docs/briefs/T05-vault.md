# T05: Vault (`@mcptoapi/vault`)

Stage S2 · Depends on: T00 · Budget: about 70K tokens

## Goal
Implement ADR-0010 exactly: symmetric-only envelope encryption with versioned ciphertexts, built on `effect/crypto`.

## Read first
AGENTS.md, ADR-0010, ADR-0013, `node_modules/effect/dist/crypto/{Aead,Kdf,Digest}.d.ts`.

## Deliverables
- `RootKey` → `Kek(org, epoch)` via HKDF-SHA-384 → a random 256-bit DEK per secret, wrapped by the KEK.
- AEAD XChaCha20-Poly1305 (`effect/crypto` Aead). AAD = `org|project|secret|version`. Format
  `mta1.<alg>.<kid>.<nonce>.<ct>` (base64url).
- `seal`/`open` for small tokens (the MRTR `requestState`, T07) using the same primitives, with an expiry inside the AAD.
- Rotation: a new epoch re-wraps DEKs without re-encrypting payloads.
- Opaque API tokens: `mta_live_<base64url 32 bytes>`, stored as HMAC-SHA3-256 (or SHA-384 if SHA3 is unavailable on the
  runtime; document which) under a separate pepper key.

## Acceptance
Known-answer tests. The following breaks must each fail a test: an AAD that omits `org`, a nonce reused across seals, and DEKs left
unwrapped. No RSA or ECC imports (a grep test). `bun run check` is green.
