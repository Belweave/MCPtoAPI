/**
 * Isolate-level compilation cache. The outer LRU is keyed by immutable snapshot digest; entries are keyed by
 * mount slug inside that digest because REST paths contain the project's mount name.
 */
import { Effect } from "effect";
import { Digest } from "effect/crypto";
import type { ServerSnapshot } from "@mcptoapi/ir";
import { compileRest, type OpenApiDocument } from "@mcptoapi/surface-rest";
import type { CompiledSurface, SurfaceCompileError } from "@mcptoapi/surface-kit";

type Compiled = CompiledSurface<OpenApiDocument>;
type CompiledEffect = Effect.Effect<Compiled, SurfaceCompileError>;

export interface CompileCache {
  readonly compile: (digest: string, slug: string, snapshot: ServerSnapshot) => CompiledEffect;
  readonly size: () => number;
}

export const makeCompileCache = (capacity = 256): CompileCache => {
  const entries = new Map<string, Map<string, CompiledEffect>>();
  return {
    compile: (digest, slug, snapshot) =>
      Effect.gen(function* () {
        let bySlug = entries.get(digest);
        if (bySlug === undefined) {
          bySlug = new Map();
          entries.set(digest, bySlug);
        } else {
          entries.delete(digest);
          entries.set(digest, bySlug);
        }
        let compiled = bySlug.get(slug);
        if (compiled === undefined) {
          compiled = yield* Effect.cached(
            compileRest({ servers: [{ slug, snapshot }] }).pipe(Effect.provide(Digest.layerWebCrypto)),
          );
          bySlug.set(slug, compiled);
          if (entries.size > capacity) entries.delete(entries.keys().next().value as string);
        }
        return yield* compiled;
      }),
    size: () => entries.size,
  };
};
