/** WebCrypto implementations used by the vault and token hashes. */
import { Layer } from "effect";
import { Aead, Digest, Kdf, Mac, SecureRandom } from "effect/crypto";

const random = SecureRandom.layerWebCrypto;

/** Platform-independent WebCrypto layer: Workers, Node 26 and Bun all provide these primitives. */
export const ControlCryptoLive = Layer.mergeAll(
  random,
  Digest.layerWebCrypto,
  Kdf.layerWebCrypto,
  Mac.layerWebCrypto.pipe(Layer.provide(random)),
  Aead.layerWebCrypto.pipe(Layer.provide(random)),
);
