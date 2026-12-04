import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { fixtureSpecs, startFixture } from "@mcptoapi/testing";
import { createGateway } from "@mcptoapi/sdk";

describe("mcptoapi sdk", () => {
  it.effect("discovers servers and serves gateway fetches without Effect types at the edge", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const gateway = createGateway({ servers: [{ slug: "fixture", url: fixture.url }] });
      yield* Effect.promise(() => gateway.ready());
      const response = yield* Effect.promise(() =>
        gateway.fetch(new Request("http://local.test/v1/fixture/read_file?path=sdk.txt")),
      );
      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => response.json())).toEqual({ path: "sdk.txt", text: "fixture contents for sdk.txt" });
      const openapi = yield* Effect.promise(() => gateway.fetch(new Request("http://local.test/openapi.json")));
      expect(openapi.status).toBe(200);
    })),
  );

  it.effect("forwards POST bodies through the Promise fetch edge", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const gateway = createGateway({ servers: [{ slug: "fixture", url: fixture.url }] });
      yield* Effect.promise(() => gateway.ready());
      const response = yield* Effect.promise(() =>
        gateway.fetch(new Request("http://local.test/v1/fixture/write_file", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path: "sdk-out.txt", text: "x" }),
        })),
      );
      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => response.json())).toBe("wrote sdk-out.txt");
    })),
  );
});
