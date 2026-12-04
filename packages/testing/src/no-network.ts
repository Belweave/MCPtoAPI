import { Effect } from "effect";

export const isLoopbackHost = (host: string): boolean => {
  const normalized = host.replace(/^\[|\]$/gu, "").toLowerCase();
  return normalized === "localhost" || normalized.endsWith(".localhost") || normalized === "127.0.0.1" || normalized === "::1";
};

export const assertLoopbackUrl = (url: string | URL): URL => {
  const parsed = typeof url === "string" ? new URL(url) : url;
  if (!isLoopbackHost(parsed.hostname)) throw new Error(`no-network guard blocked non-loopback connection to ${parsed.hostname}`);
  return parsed;
};

type Fetch = typeof globalThis.fetch;

export const noNetworkGuard = Effect.acquireRelease(
  Effect.sync(() => {
    const original = globalThis.fetch;
    const guarded: Fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : input instanceof URL ? input : String(input);
      assertLoopbackUrl(url);
      return original(input, init);
    };
    globalThis.fetch = guarded;
    return original;
  }),
  (original) => Effect.sync(() => {
    globalThis.fetch = original;
  }),
);
