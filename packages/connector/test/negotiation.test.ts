import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { McpUpstream, McpUpstreamLive } from "@mcptoapi/connector";
import { startLegacySseFixture, startModernFixture, type LegacyFixture, type RunningFixture } from "./support/fixtures.ts";

let modern: RunningFixture;
let legacy: LegacyFixture;

beforeAll(async () => {
  modern = await startModernFixture();
  legacy = await startLegacySseFixture();
});

afterAll(async () => {
  await modern.close();
  await legacy.close();
});

describe("connector protocol negotiation", () => {
  it.effect("uses initialize for a pinned 2025 streamable HTTP server", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const snapshot = yield* upstream.discover({ url: modern.url, protocolVersion: "2025-11-25" });
      expect(snapshot.protocolVersion).toBe("2025-11-25");
      expect(snapshot.server.name).toBe("fixture-2026");
      expect(snapshot.tools.some((tool) => tool.name === "echo")).toBe(true);
    }).pipe(Effect.provide(McpUpstreamLive)),
  );

  it.effect("uses initialize for a pinned 2025-06-18 streamable HTTP server", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const snapshot = yield* upstream.discover({ url: modern.url, protocolVersion: "2025-06-18" });
      expect(snapshot.protocolVersion).toBe("2025-06-18");
      expect(snapshot.tools.some((tool) => tool.name === "echo")).toBe(true);
    }).pipe(Effect.provide(McpUpstreamLive)),
  );

  it.effect("uses legacy HTTP plus SSE for a 2024 server", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const snapshot = yield* upstream.discover({ url: legacy.ssePath, transport: "sse" });
      expect(snapshot.protocolVersion).toBe("2024-11-05");
      expect(snapshot.server.name).toBe("fixture-legacy");
      expect(snapshot.tools[0]?.name).toBe("legacy_echo");
      expect(snapshot.tools[0]?._meta).toEqual({ "fixture/origin": "legacy-sse" });
      const outcome = yield* upstream.callTool({ url: legacy.ssePath, transport: "sse" }, "legacy_echo", { text: "ok" });
      expect(outcome._tag).toBe("Complete");
    }).pipe(Effect.provide(McpUpstreamLive)),
  );
});
