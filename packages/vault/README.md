# @mcptoapi/vault

Symmetric-only envelope encryption with no RSA or ECC: XChaCha20-Poly1305 / AES-256-GCM-SIV, HKDF-SHA-384 and versioned ciphertexts.

Design decisions: ADR-0010 in [docs/adr](../../docs/adr).

Rules: see [AGENTS.md](../../AGENTS.md). Tests live in `test/` and reach this package only through its public exports.
