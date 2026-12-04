import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { McpUpstream, McpUpstreamLive, type UpstreamTarget } from "@mcptoapi/connector";
import { startModernFixture, startPagedModernFixture, type RunningFixture } from "./support/fixtures.ts";

let fixture: RunningFixture;
let paged: RunningFixture;

beforeAll(async () => {
  fixture = await startModernFixture();
  paged = await startPagedModernFixture();
});

afterAll(async () => {
  await fixture.close();
  await paged.close();
});

const target = (): UpstreamTarget => ({ url: fixture.url });

describe("connector discovery", () => {
  it.effect("discovers a 2026 server losslessly in under 300ms", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      // Order is shuffled, so the first discovery in a worker can also pay one-time module loading and JIT warm-up.
      // The budget is for discovery over loopback, so time a second, warm discovery.
      yield* upstream.discover(target());
      const started = performance.now();
      const snapshot = yield* upstream.discover(target());
      expect(performance.now() - started).toBeLessThan(300);
      expect(snapshot.protocolVersion).toBe("2026-07-28");
      expect(snapshot.server).toMatchObject({ name: "fixture-2026", version: "1.2.3", title: "Fixture 2026" });
      expect(snapshot.capabilities.tools).toEqual({ listChanged: true });
      const echo = snapshot.tools.find((tool) => tool.name === "echo")!;
      expect(echo._meta).toEqual({ "fixture/origin": "modern" });
      expect(echo.annotations).toEqual({ readOnlyHint: true });
      expect(echo.inputSchema["x-document-extension"]).toEqual({ preserved: true });
      expect((echo.inputSchema.properties as Record<string, Record<string, unknown>>).text?.["x-fixture"]).toBe(true);
      expect(snapshot.resources[0]?._meta).toEqual({ "fixture/resource": true });
      expect(snapshot.resourceTemplates[0]?.uriTemplate).toBe("fixture://items/{id}");
      expect(snapshot.prompts[0]?._meta).toEqual({ "fixture/prompt": true });
    }).pipe(Effect.provide(McpUpstreamLive)),
  );

  it.effect("paginates discovery lists completely", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const snapshot = yield* upstream.discover({ url: paged.url });
      expect(snapshot.tools).toHaveLength(130);
      expect(snapshot.tools[0]?.name).toBe("paged_000");
      expect(snapshot.tools[129]?.name).toBe("paged_129");
    }).pipe(Effect.provide(McpUpstreamLive)),
  );

  it.effect("fails discovery for an unreachable upstream as UpstreamUnreachable", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const exit = yield* Effect.exit(upstream.discover({ url: "http://127.0.0.1:9" }));
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        expect(String(exit.cause)).toContain("UpstreamUnreachable");
      }
    }).pipe(Effect.provide(McpUpstreamLive)),
  );
});
