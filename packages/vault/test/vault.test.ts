import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Layer } from "effect";
import { Aead, Kdf, Mac, SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  createDek,
  decryptSecret,
  decryptSecretWithDek,
  deriveTokenPepper,
  encryptSecret,
  generateApiToken,
  open,
  parseEnvelope,
  rootKeyFromBytes,
  rotateDek,
  unwrapDek,
  seal,
  verifyApiToken,
} from "@mcptoapi/vault";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const rootBytes = new Uint8Array(32).fill(7);
const path = { org: "org-a", project: "proj-b", secretId: "secret-c" } as const;
const context = { ...path, version: 1 } as const;

const counterRandom = () => {
  let next = 0;
  return SecureRandom.make((size) => {
    const out = new Uint8Array(size);
    for (let i = 0; i < size; i++) out[i] = (next + i) % 256;
    next += size;
    return out;
  });
};

const cryptoLayer = (random: SecureRandom.SecureRandom["Service"]) => {
  const randomLayer = Layer.succeed(SecureRandom.SecureRandom, random);
  const aead = Aead.layerWebCrypto.pipe(Layer.provide(randomLayer));
  const mac = Mac.layerWebCrypto.pipe(Layer.provide(randomLayer));
  return Layer.mergeAll(aead, mac, Kdf.layerWebCrypto, randomLayer);
};

const hexToBytes = (hex: string) => Uint8Array.from(hex.match(/[0-9a-f]{2}/gu)!.map((byte) => Number.parseInt(byte, 16)));
const bytesToHex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const tamper = (serialized: string) => {
  const parts = serialized.split("|");
  const last = parts.at(-1)!;
  parts[parts.length - 1] = `${last.startsWith("A") ? "B" : "A"}${last.slice(1)}`;
  return parts.join("|");
};

describe("vault envelope encryption", () => {
  it.effect("encrypts and decrypts a secret with the versioned envelope", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const dek = yield* createDek(root, path, 1);
      const ciphertext = yield* encryptSecret(root, dek, context, encoder.encode("hello vault"));
      expect(ciphertext.split("|")).toHaveLength(5);
      expect(ciphertext.startsWith("mta1|xchacha20poly1305|")).toBe(true);
      const parsed = yield* parseEnvelope(ciphertext);
      expect(parsed.keyId).toBe(dek.keyId);
      const opened = yield* decryptSecret(root, dek, context, ciphertext);
      expect(decoder.decode(opened)).toBe("hello vault");
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("pins the vault envelope known answer", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const dek = yield* createDek(root, path, 1);
      const ciphertext = yield* encryptSecret(root, dek, context, encoder.encode("known answer"));
      expect(dek).toEqual({
        keyId: "kICEiIyQlJicoKSorLC0uLw",
        wrappedDek:
          "mta1|xchacha20poly1305|e1|MDEyMzQ1Njc4OTo7PD0-P0BBQkNERUZH|jDXxDITR51dHz7iWSUye0GgDyy6sxzx3T_WY1ZHsPYG-kmjoiPwGWdvSPZNtf49A",
      });
      expect(ciphertext).toBe(
        "mta1|xchacha20poly1305|kICEiIyQlJicoKSorLC0uLw|SElKS0xNTk9QUVJTVFVWV1hZWltcXV5f|yxUSkJ0Ir-ytkpqBTesaXkk2eAGl_wBw8w1B9g",
      );
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("matches the draft XChaCha20-Poly1305 known answer", () =>
    Effect.gen(function* () {
      const plaintext = hexToBytes(
        "4c616469657320616e642047656e746c656d656e206f662074686520636c6173" +
          "73206f66202739393a204966204920636f756c64206f6666657220796f75206f" +
          "6e6c79206f6e652074697020666f7220746865206675747572652c2073756e73" +
          "637265656e20776f756c642062652069742e",
      );
      const key = yield* Aead.key(
        Aead.xchacha20Poly1305,
        hexToBytes("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f"),
      );
      const aead = yield* Aead.Aead;
      const encrypted = yield* aead.encrypt(key, plaintext, {
        nonce: hexToBytes("404142434445464748494a4b4c4d4e4f5051525354555657"),
        aad: hexToBytes("50515253c0c1c2c3c4c5c6c7"),
      });
      expect(bytesToHex(encrypted)).toBe(
        "bd6d179d3e83d43b9576579493c0e939572a1700252bfaccbed2902c21396cbb" +
          "731c7f1b0b4aa6440bf3a82f4eda7e39ae64c6708c54c216cb96b72e1213b452" +
          "2f8c9ba40db5d945b11b69b982c1bb9e3f3fac2bc369488f76b2383565d3fff9" +
          "21f9664c97637da9768812f615c68b13b52e" +
          "c0875924c1c7987947deafd8780acf49",
      );
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("binds the full org project secret version AAD", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const dek = yield* createDek(root, path, 1);
      const ciphertext = yield* encryptSecret(root, dek, context, encoder.encode("tenant secret"));
      const dekKey = yield* unwrapDek(root, path, dek);
      const wrongContexts = [
        { ...context, org: "org-b" },
        { ...context, project: "proj-c" },
        { ...context, secretId: "secret-d" },
        { ...context, version: 2 },
      ];
      for (const wrong of wrongContexts) {
        const exit = yield* Effect.exit(decryptSecretWithDek(dekKey, dek.keyId, wrong, ciphertext));
        expect(Exit.isFailure(exit)).toBe(true);
      }
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("uses a fresh nonce for every seal", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const dek = yield* createDek(root, path, 1);
      const plaintext = encoder.encode("same input");
      const first = yield* encryptSecret(root, dek, context, plaintext);
      const second = yield* encryptSecret(root, dek, context, plaintext);
      const [a, b] = [yield* parseEnvelope(first), yield* parseEnvelope(second)];
      expect(bytesToHex(a.nonce)).not.toBe(bytesToHex(b.nonce));
      expect(first).not.toBe(second);
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("detects ciphertext tampering", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const dek = yield* createDek(root, path, 1);
      const ciphertext = yield* encryptSecret(root, dek, context, encoder.encode("authenticated"));
      const exit = yield* Effect.exit(decryptSecret(root, dek, context, tamper(ciphertext)));
      expect(Exit.isFailure(exit)).toBe(true);
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("keeps DEKs encrypted in their wrapped form", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const dek = yield* createDek(root, path, 1);
      const rawDekBase64Url = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
      expect(dek.wrappedDek).not.toContain(rawDekBase64Url);
      const wrapped = yield* parseEnvelope(dek.wrappedDek);
      expect(wrapped.keyId).toBe("e1");
      expect(wrapped.ciphertext.length).toBe(48);
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("rewraps a DEK on rotation without changing payload ciphertext", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const original = yield* createDek(root, path, 1);
      const ciphertext = yield* encryptSecret(root, original, context, encoder.encode(" survives rotation"));
      const rotated = yield* rotateDek(root, path, original, 2);
      expect(rotated.keyId).toBe(original.keyId);
      expect(rotated.wrappedDek).not.toBe(original.wrappedDek);
      expect((yield* parseEnvelope(rotated.wrappedDek)).keyId).toBe("e2");
      const opened = yield* decryptSecret(root, rotated, context, ciphertext);
      expect(decoder.decode(opened)).toBe(" survives rotation");
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );
});

describe("sealed tokens", () => {
  it.effect("seals and opens a small token until its expiry", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const token = yield* seal(root, {
        org: path.org,
        project: path.project,
        keyId: "root-e1",
        expiresAtMillis: 1_000,
      }, encoder.encode("request state"));
      expect(token.startsWith("mtas1|xchacha20poly1305|root-e1|1000|")).toBe(true);
      const opened = yield* open(root, path.org, path.project, token);
      expect(decoder.decode(opened)).toBe("request state");
      yield* TestClock.setTime(1_000);
      const expired = yield* Effect.exit(open(root, path.org, path.project, token));
      expect(Exit.isFailure(expired)).toBe(true);
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("authenticates the sealed token expiry", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const token = yield* seal(root, {
        org: path.org,
        project: path.project,
        keyId: "root-e1",
        expiresAtMillis: 1_000,
      }, encoder.encode("request state"));
      const extended = token.replace("|1000|", "|2000|");
      expect(extended).not.toBe(token);
      const exit = yield* Effect.exit(open(root, path.org, path.project, extended));
      expect(Exit.isFailure(exit)).toBe(true);
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );

  it.effect("rejects a tampered sealed token", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const token = yield* seal(root, {
        org: path.org,
        project: path.project,
        keyId: "root-e1",
        expiresAtMillis: 1_000,
      }, encoder.encode("request state"));
      const exit = yield* Effect.exit(open(root, path.org, path.project, tamper(token)));
      expect(Exit.isFailure(exit)).toBe(true);
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );
});

describe("opaque API tokens", () => {
  it.effect("generates and verifies opaque API tokens without storing plaintext", () =>
    Effect.gen(function* () {
      const root = yield* rootKeyFromBytes(rootBytes);
      const pepper = yield* deriveTokenPepper(root);
      const generated = yield* generateApiToken(pepper);
      expect(generated.token).toMatch(/^mta_live_[A-Za-z0-9_-]{43}$/u);
      expect(generated.hash).toMatch(/^mtah1\|hmac-sha384\|[A-Za-z0-9_-]{64}$/u);
      expect(generated.hash).not.toContain(generated.token);
      expect(yield* verifyApiToken(pepper, generated.token, generated.hash)).toBe(true);
      const other = yield* generateApiToken(pepper);
      expect(yield* verifyApiToken(pepper, other.token, generated.hash)).toBe(false);
      expect(yield* verifyApiToken(pepper, generated.token, tamper(generated.hash))).toBe(false);
    }).pipe(Effect.provide(cryptoLayer(counterRandom()))),
  );
});

describe("cryptographic boundary", () => {
  it("uses no RSA classical ECC or node crypto imports", () => {
    const src = fileURLToPath(new URL("../src/", import.meta.url));
    const importLines = readdirSync(src)
      .filter((file) => file.endsWith(".ts"))
      .flatMap((file) =>
        readFileSync(join(src, file), "utf8")
          .split("\n")
          .filter((line) => line.startsWith("import ")),
      );
    expect(importLines.join("\n")).not.toMatch(/node:crypto|rsa|ecc|ecdh|ecdsa|keyagreement|signature/iu);
  });
});
