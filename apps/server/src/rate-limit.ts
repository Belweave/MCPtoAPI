/** In-process token-bucket rate limiting for the single self-host process. */
import { Clock, Effect, Layer } from "effect";
import { RateLimiter } from "@mcptoapi/gateway";

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const policyFor = (key: string) =>
  key.startsWith("try:") || key.startsWith("device:")
    ? { capacity: 10, windowMs: 60_000 }
    : { capacity: 600, windowMs: 60_000 };

/** One token bucket per key. Process restart resets buckets, which is acceptable for the single-process host. */
export const SelfHostRateLimiterLive = Layer.succeed(
  RateLimiter,
  (() => {
    const buckets = new Map<string, Bucket>();
    return RateLimiter.of({
      allow: (key) =>
        Effect.gen(function* () {
          const policy = policyFor(key);
          const now = yield* Clock.currentTimeMillis;
          const current = buckets.get(key) ?? { tokens: policy.capacity, updatedAt: now };
          const elapsed = Math.max(0, now - current.updatedAt);
          current.tokens = Math.min(policy.capacity, current.tokens + elapsed * policy.capacity / policy.windowMs);
          current.updatedAt = now;
          if (current.tokens < 1) {
            buckets.set(key, current);
            return false;
          }
          current.tokens -= 1;
          buckets.set(key, current);
          return true;
        }),
    });
  })(),
);
