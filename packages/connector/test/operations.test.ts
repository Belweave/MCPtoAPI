import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { fixtureSpecs, startFixture } from "@mcptoapi/testing";
import { McpUpstream, McpUpstreamLive, type UpstreamTarget } from "@mcptoapi/connector";
import { startModernFixture, type RunningFixture } from "./support/fixtures.ts";

let fixture: RunningFixture;

beforeAll(async () => {
  fixture = await startModernFixture();
});

afterAll(async () => {
  await fixture.close();
});

const target = (): UpstreamTarget => ({ url: fixture.url });

describe("connector operations", () => {
  it.effect("calls a tool and returns the raw result as Complete", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const outcome = yield* upstream.callTool(target(), "echo", { text: "hello" });
      expect(outcome._tag).toBe("Complete");
      if (outcome._tag === "Complete") {
        expect(outcome.result.content).toEqual([{ type: "text", text: "echo:hello" }]);
      }
    }).pipe(Effect.provide(McpUpstreamLive)),
  );

  it.effect("surfaces MRTR input_required losslessly and completes its continuation", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const initial = yield* upstream.callTool(target(), "confirm", { text: "deploy" });
      expect(initial._tag).toBe("InputRequired");
      if (initial._tag !== "InputRequired") return;
      expect(initial.requestState).toBe("fixture-state-1");
      expect(initial.inputRequests.confirm).toMatchObject({ method: "elicitation/create" });
      const continued = yield* upstream.callTool(target(), "confirm", { text: "deploy" }, {
        requestState: initial.requestState,
        inputResponses: {
          confirm: { action: "accept", content: { accept: true } },
        },
      });
      expect(continued._tag).toBe("Complete");
      if (continued._tag === "Complete") {
        expect(continued.result.content).toEqual([{ type: "text", text: "confirmed:deploy" }]);
      }
    }).pipe(Effect.provide(McpUpstreamLive)),
  );


  it.effect("expires a legacy held elicitation on the owned clock", () =>
    Effect.scoped(Effect.gen(function* () {
      const legacy = yield* startFixture(fixtureSpecs.legacy2025);
      const upstream = yield* McpUpstream;
      const initial = yield* upstream.callTool({ url: legacy.url }, "confirm_action", { action: "deploy" });
      expect(initial._tag).toBe("InputRequired");
      if (initial._tag !== "InputRequired") return;
      yield* TestClock.adjust("6 minutes");
      const error = yield* Effect.flip(upstream.callTool({ url: legacy.url }, "confirm_action", { action: "deploy" }, {
        requestState: initial.requestState,
        inputResponses: { response: { action: "accept", content: { confirm: true } } },
      }));
      expect(error).toMatchObject({ _tag: "UpstreamError", message: "The continuation is unknown, already answered or expired" });
    })).pipe(Effect.provide(McpUpstreamLive)),
  );

  it.effect("reads resources gets prompts and completes arguments", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const resource = yield* upstream.readResource(target(), "fixture://readme");
      expect(resource.contents).toEqual([{ uri: "fixture://readme", mimeType: "text/plain", text: "fixture readme" }]);
      const prompt = yield* upstream.getPrompt(target(), "summarize", { text: "abc" });
      expect(prompt.messages).toEqual([
        { role: "user", content: { type: "text", text: "Summarize: abc" } },
      ]);
      const completion = yield* upstream.complete(
        target(),
        { type: "ref/resource", uri: "fixture://items/{id}" },
        { name: "id", value: "a" },
      );
      expect(completion.completion).toMatchObject({ values: ["a1", "a2"] });
    }).pipe(Effect.provide(McpUpstreamLive)),
  );
});
