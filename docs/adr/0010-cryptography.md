# ADR-0010: Cryptography, post-quantum conservative

- Status: accepted · Date: 2026-12-03

## Context
On 2026-12-02/03 the NSA advised an immediate move to PQC, citing disclosures from frontier AI labs. Anthropic papers
lowered long-run confidence in the lattice math under ML-KEM and ML-DSA (NIST and the NCSC say those remain secure).
Mozilla assumes at least one widely deployed public-key system may be within reach of state actors.

## Decision
- **Vault**: symmetric-only envelope encryption. A 256-bit root key (Secrets Store / `MCPTOAPI_ROOT_KEY`) → per-org KEK via
  HKDF-SHA-384 (with an epoch) → a random 256-bit DEK per secret. AEAD is XChaCha20-Poly1305 (`effect/crypto` Aead) or
  AES-256-GCM-SIV. The AAD binds org, project, secret id and version. The ciphertext header is versioned
  (`mta1|alg|kid|nonce|ct`) for crypto agility, and rotation re-wraps DEKs.
- **No RSA or classical ECC** in our own code. Any unavoidable public-key step uses hybrid ML-KEM-1024 + X25519 and
  SLH-DSA or ML-DSA-87 (Workers `webcrypto_modern_algorithms`, `@noble/post-quantum` elsewhere).
- **Identity protocols we verify, not design** (amended 2026-12-04): verifying signatures that external identity systems
  produce is allowed even when they are classical: OIDC/OAuth ID tokens (RS256/ES256/EdDSA), SAML assertions (RSA) and
  WebAuthn passkey assertions (ES256/EdDSA). We never generate classical key pairs for our own use, and every such algorithm
  is listed in the CBOM. We move to PQ variants as IdPs and authenticators ship them. Everything we design and store
  (vault, sessions, tokens, webhooks) stays symmetric or hybrid-PQ. Sessions and auth secrets derive from the root key via
  HKDF-SHA-384 under their own info string. See ADR-0017.
- **Tokens**: opaque 256-bit random values (`mta_live_…`), stored as keyed SHA3-256/HMAC hashes. Revocation is instant.
- **Webhooks**: HMAC-SHA256 Standard Webhooks.
- **Transport**: prefer X25519MLKEM768, allow classical TLS and log it. Each upstream gets a PQ readiness badge.

## Verification
Known-answer tests for the vault format. Break patches that drop the AAD or reuse nonces must fail tests. A CBOM of the
algorithms in use is generated in CI.
