import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Layer } from "effect";
import { TestClock } from "effect/testing";
import {
  BlobStore,
  BlobStoreMemory,
  compileValidator,
  connect,
  InvalidInput,
  makeTtlCache,
  makeWebHandler,
  putIfAbsent,
  toProblem,
  ToolNotFound,
} from "@mcptoapi/pattern-kit";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("pattern kit", () => {
  it.effect("service: consumers see whichever layer is provided", () =>
    Effect.gen(function* () {
      expect(yield* putIfAbsent("k", bytes("a"))).toBe(true);
      expect(yield* putIfAbsent("k", bytes("b"))).toBe(false);
      const store = yield* BlobStore;
      expect(new TextDecoder().decode(yield* store.get("k"))).toBe("a");
    }).pipe(Effect.provide(BlobStoreMemory)),
  );

  it.effect("service: a test layer swaps the implementation without touching the consumer", () =>
    Effect.gen(function* () {
      const full = Layer.succeed(BlobStore, BlobStore.of({ get: () => Effect.succeed(bytes("x")), put: () => Effect.void }));
      expect(yield* putIfAbsent("k", bytes("a")).pipe(Effect.provide(full))).toBe(false);
    }),
  );

  it("errors: every domain error maps to a problem+json status", () => {
    expect(toProblem(new InvalidInput({ issues: ["x"] })).status).toBe(400);
    expect(toProblem(new ToolNotFound({ server: "s", tool: "t" })).status).toBe(404);
  });

  it.effect("json schema: rejects invalid input without eval, accepts valid input", () =>
    Effect.gen(function* () {
      const v = compileValidator({ type: "object", properties: { n: { type: "integer" } }, required: ["n"] });
      expect(v.mode).toBe("strict");
      expect(yield* v.validate({ n: 3 })).toEqual({ n: 3 });
      const bad = yield* Effect.exit(v.validate({ n: "three" }));
      expect(Exit.isFailure(bad)).toBe(true);
    }),
  );

  it.effect("json schema: draft-07 definitions are normalized, not rejected", () =>
    Effect.gen(function* () {
      // Draft-07 tuple `items` means positional types; read as 2020-12 it would silently accept anything.
      const v = compileValidator({
        $schema: "http://json-schema.org/draft-07/schema#",
        type: "object",
        properties: { pair: { $ref: "#/definitions/Pair" } },
        definitions: { Pair: { type: "array", items: [{ type: "string" }, { type: "number" }] } },
      });
      expect(v.mode).toBe("strict");
      expect(yield* v.validate({ pair: ["a", 1] })).toEqual({ pair: ["a", 1] });
      expect(Exit.isFailure(yield* Effect.exit(v.validate({ pair: ["a", "b"] })))).toBe(true);
    }),
  );

  it.effect("json schema: patterns are never executed and overlapping oneOf passes through", () =>
    Effect.gen(function* () {
      const v = compileValidator({ oneOf: [{ type: "string", pattern: "^(a+)+$" }, { type: "string" }] });
      expect(v.mode).toBe("passthrough");
      expect(yield* v.validate("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!")).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!");
    }),
  );

  it.effect("ttl cache: entries expire exactly at ttlMs on the owned clock", () =>
    Effect.gen(function* () {
      const cache = makeTtlCache<string>();
      yield* cache.set("k", "v", 1000);
      yield* TestClock.adjust("999 millis");
      expect(yield* cache.get("k")).toBe("v");
      yield* TestClock.adjust("1 millis");
      expect(yield* cache.get("k")).toBeUndefined();
    }),
  );

  it.effect("scope: a connection is closed on success and on failure", () =>
    Effect.gen(function* () {
      const log: Array<string> = [];
      yield* Effect.scoped(Effect.flatMap(connect("a", log), (c) => c.send("hi")));
      yield* Effect.exit(Effect.scoped(Effect.flatMap(connect("b", log), () => Effect.fail("boom"))));
      expect(log).toEqual(["open a", "send hi", "close a", "open b", "close b"]);
    }),
  );

  it("http: the same app answers web Requests (Workers and tests) with problem+json errors", async () => {
    const app = makeWebHandler();
    try {
      const ok = await app.handler(
        new Request("http://x/v1/demo/echo", { method: "POST", body: JSON.stringify({ text: "hi" }) }),
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ result: { text: "hi" } });

      const invalid = await app.handler(new Request("http://x/v1/demo/echo", { method: "POST", body: "{}" }));
      expect(invalid.status).toBe(400);
      expect(invalid.headers.get("content-type")).toContain("application/problem+json");

      const missing = await app.handler(new Request("http://x/v1/demo/nope", { method: "POST", body: "{}" }));
      expect(missing.status).toBe(404);
    } finally {
      await app.dispose();
    }
  });
});
