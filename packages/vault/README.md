# @mcptoapi/vault

Symmetric-only envelope encryption with no RSA or ECC: XChaCha20-Poly1305, HKDF-SHA-384 and versioned ciphertexts.

Design decisions: ADR-0010 in [docs/adr](../../docs/adr).

## Formats and runtime choices

- Payload ciphertexts are `mta1|alg|kid|nonce|ct`; nonce and ciphertext are unpadded base64url. This is the pipe-separated
  form specified by ADR-0010. (The T05 brief's dotted example conflicts with the ADR and the tasking text.)
- Payload AAD is exactly UTF-8 `org|project|secret|version`. Identifiers may not contain `|`.
- A 256-bit root key derives an org epoch KEK with HKDF-SHA-384. Each secret gets a random 256-bit DEK, wrapped under
  that KEK with XChaCha20-Poly1305. Rotation changes the wrapped DEK only; payloads are not re-encrypted.
- Sealed interaction tokens are `mtas1|alg|kid|exp|nonce|ct`; `exp` is plaintext for lookup-free handling and is also part
  of the AAD.
- API tokens are `mta_live_<base64url 32 bytes>`. WebCrypto and `effect/crypto` 4.2.0 do not expose SHA-3, so storage
  hashes use HMAC-SHA-384 under a separate 256-bit pepper key, as the brief's fallback allows. The hash format is
  `mtah1|hmac-sha384|<digest>`.

The runtime path uses WebCrypto plus `effect/crypto`'s pure TypeScript XChaCha20-Poly1305. It imports no `node:crypto`,
RSA or classical ECC primitives, so it runs on Cloudflare Workers and Node 26.

Rules: see [AGENTS.md](../../AGENTS.md). Tests live in `test/` and reach this package only through its public exports.
