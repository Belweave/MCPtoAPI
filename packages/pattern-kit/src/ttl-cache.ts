/**
 * Pattern 5: anything time-dependent reads time from Effect's `Clock`, never `Date.now()`, so tests drive it with
 * `TestClock` and never sleep. Example: a cache honoring MCP `CacheableResult.ttlMs`.
 */
import { Clock, Effect } from "effect";

export const makeTtlCache = <A>() => {
  const entries = new Map<string, { readonly value: A; readonly expiresAt: number }>();
  return {
    get: (key: string) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const entry = entries.get(key);
        if (entry === undefined) return undefined;
        if (now >= entry.expiresAt) {
          entries.delete(key);
          return undefined;
        }
        return entry.value;
      }),
    set: (key: string, value: A, ttlMs: number) =>
      Effect.gen(function* () {
        if (ttlMs <= 0) return;
        const now = yield* Clock.currentTimeMillis;
        entries.set(key, { value, expiresAt: now + ttlMs });
      }),
  };
};
