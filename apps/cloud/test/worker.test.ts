import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { fixtureSpecs, startFixture } from "@mcptoapi/testing";
import { makeAppLayer, makeWorker, pepperFromRootKey, type KvLike, type RateLimitLike } from "@mcptoapi/cloud";

/** A KV whose contents the test can inspect. */
const inspectableKv = () => {
  const entries = new Map<string, string>();
  const kv: KvLike = {
    get: async (key) => entries.get(key) ?? null,
    put: async (key, value) => {
      entries.set(key, value);
    },
  };
  return { kv, entries };
};

// 32 zero bytes, base64url: a fixed test root key.
const testRootKey = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const makeRig = (options: { readonly allowLoopbackUpstreams?: boolean; readonly tryLimiter?: RateLimitLike } = {}) =>
  Effect.gen(function* () {
    const keys = inspectableKv();
    const snapshots = inspectableKv();
    const pepper = yield* Effect.promise(() => pepperFromRootKey(testRootKey));
    const worker = makeWorker(makeAppLayer({
      keys: keys.kv,
      snapshots: snapshots.kv,
      pepper,
      rootKey: { bytes: new Uint8Array(32) },
      try: { allowLoopbackUpstreams: options.allowLoopbackUpstreams ?? true },
      ...(options.tryLimiter === undefined ? {} : { tryLimiter: options.tryLimiter }),
    }));
    yield* Effect.addFinalizer(() => Effect.promise(() => worker.dispose()));
    const call = (path: string, init: RequestInit = {}) =>
      Effect.promise(() => worker.fetch(new Request(`http://api.test${path}`, init)));
    const tryUrl = (url: string) =>
      call("/v1/try", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
    return { keys, snapshots, call, tryUrl };
  });

interface TryBody {
  readonly project: string;
  readonly server: string;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly openapi: string;
  readonly tools: number;
}

const json = <A>(response: Response) => Effect.promise(() => response.json() as Promise<A>);
const bearer = (key: string) => ({ headers: { authorization: `Bearer ${key}` } });

describe("cloud worker", () => {
  it.effect("serves health as JSON with build sha and region", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig();
      const response = yield* rig.call("/health");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(yield* json(response)).toEqual({ ok: true, buildSha: "dev", region: "local" });
    })));

  it.effect("turns a pasted MCP server URL into a live REST API whose minted key calls its tools", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const rig = yield* makeRig();
      const created = yield* rig.tryUrl(fixture.url);
      expect(created.status).toBe(201);
      expect(created.headers.get("cache-control")).toBe("no-store");
      const body = yield* json<TryBody>(created);
      expect(body.apiKey).toMatch(/^mta_live_[A-Za-z0-9_-]{43}$/u);
      expect(body.project).toMatch(/^try-[a-z2-7]{10}$/u);
      expect(body.baseUrl).toBe(`http://api.test/p/${body.project}`);
      expect(body.tools).toBeGreaterThan(0);

      const openapi = yield* rig.call(`/p/${body.project}/openapi.json`);
      expect(openapi.status).toBe(200);
      const document = yield* json<{ readonly openapi: string; readonly paths: Record<string, unknown> }>(openapi);
      expect(document.openapi).toMatch(/^3\.1/u);
      expect(Object.keys(document.paths).some((path) => path.includes(`/v1/${body.server}/`))).toBe(true);

      const result = yield* rig.call(`/p/${body.project}/v1/${body.server}/read_file?path=a.txt`, bearer(body.apiKey));
      expect(result.status).toBe(200);
      expect(yield* json(result)).toEqual({ path: "a.txt", text: "fixture contents for a.txt" });
    })));

  it.effect("stores the minted key only as its peppered hash", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const rig = yield* makeRig();
      const body = yield* json<TryBody>(yield* rig.tryUrl(fixture.url));
      const stored = [...rig.keys.entries].flat().join("\n");
      expect(stored).not.toContain(body.apiKey);
      expect(stored).not.toContain(body.apiKey.slice("mta_live_".length));
      expect([...rig.keys.entries.keys()].some((key) => key.startsWith("key:mtah1|hmac-sha384|"))).toBe(true);
    })));

  it.effect("keeps one try project's key out of another try project", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const rig = yield* makeRig();
      const first = yield* json<TryBody>(yield* rig.tryUrl(fixture.url));
      const second = yield* json<TryBody>(yield* rig.tryUrl(fixture.url));
      expect(first.project).not.toBe(second.project);
      const crossed = yield* rig.call(`/p/${second.project}/v1/${second.server}/read_file?path=a.txt`, bearer(first.apiKey));
      expect(crossed.status).toBe(403);
      const unknown = yield* rig.call(`/p/${first.project}/v1/${first.server}/read_file?path=a.txt`, bearer(`mta_live_${"A".repeat(43)}`));
      expect(unknown.status).toBe(401);
    })));

  it.effect("refuses plain-http, IP-literal and private upstream URLs in the hosted cloud", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig({ allowLoopbackUpstreams: false });
      for (const url of [
        "http://example.com/mcp",
        "http://127.0.0.1:9/mcp",
        "https://127.0.0.1/mcp",
        "https://10.0.0.8/mcp",
        "https://[::1]/mcp",
        "https://localhost/mcp",
        "https://printer.local/mcp",
        "https://user:pass@example.com/mcp",
        "not a url",
      ]) {
        const response = yield* rig.tryUrl(url);
        expect(response.status, url).toBe(400);
        expect(yield* json<{ readonly type: string }>(response)).toMatchObject({
          type: "https://mcptoapi.com/problems/invalid-upstream-url",
        });
      }
      expect(rig.snapshots.entries.size).toBe(0);
    })));

  it.effect("rate limits /v1/try per client address before dialing the upstream", () =>
    Effect.scoped(Effect.gen(function* () {
      const seen: Array<string> = [];
      const rig = yield* makeRig({
        tryLimiter: { limit: async ({ key }) => (seen.push(key), { success: false }) },
      });
      const response = yield* rig.call("/v1/try", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7" },
        body: JSON.stringify({ url: "http://127.0.0.1:9/mcp" }),
      });
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("60");
      expect(seen).toEqual(["try:203.0.113.7"]);
      expect(rig.snapshots.entries.size).toBe(0);
    })));

  it.effect("answers CORS preflights and lets any origin read responses, since keys never ride in cookies", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig();
      const preflight = yield* rig.call("/v1/try", {
        method: "OPTIONS",
        headers: { origin: "https://staging.mcptoapi.com", "access-control-request-method": "POST" },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
      expect(preflight.headers.get("access-control-allow-headers")).toContain("authorization");
      const health = yield* rig.call("/health", { headers: { origin: "https://staging.mcptoapi.com" } });
      expect(health.headers.get("access-control-allow-origin")).toBe("*");
      expect(health.headers.get("access-control-allow-credentials")).toBeNull();
    })));
});
