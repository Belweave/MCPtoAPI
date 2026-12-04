/**
 * Pattern 1: a service is a `Context.Service` class plus one or more `Layer`s.
 * Code depends on the service key; the program picks the implementation by providing a layer.
 * Tests swap the layer, never the import.
 */
import { Context, Effect, Layer } from "effect";

export class BlobStore extends Context.Service<
  BlobStore,
  {
    readonly get: (key: string) => Effect.Effect<Uint8Array | undefined>;
    readonly put: (key: string, value: Uint8Array) => Effect.Effect<void>;
  }
>()("@mcptoapi/pattern-kit/BlobStore") {}

/** In-memory implementation. Production layers (R2, KV, SQLite) have the same shape. */
export const BlobStoreMemory: Layer.Layer<BlobStore> = Layer.sync(BlobStore, () => {
  const map = new Map<string, Uint8Array>();
  return BlobStore.of({
    get: (key) => Effect.sync(() => map.get(key)),
    put: (key, value) => Effect.sync(() => void map.set(key, value)),
  });
});

/** A consumer: depends on `BlobStore` in its type, not on any implementation. */
export const putIfAbsent = (key: string, value: Uint8Array) =>
  Effect.gen(function* () {
    const store = yield* BlobStore;
    const existing = yield* store.get(key);
    if (existing !== undefined) return false;
    yield* store.put(key, value);
    return true;
  });
