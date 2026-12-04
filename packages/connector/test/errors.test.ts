import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { AuthRequired, McpUpstream, McpUpstreamLive } from "@mcptoapi/connector";
import { startModernFixture, type RunningFixture } from "./support/fixtures.ts";

let fixture: RunningFixture;

beforeAll(async () => {
  fixture = await startModernFixture({ requireAuth: true });
});

afterAll(async () => {
  await fixture.close();
});

describe("connector errors", () => {
  it.effect("maps HTTP 401 to AuthRequired preserving resource_metadata", () =>
    Effect.gen(function* () {
      const upstream = yield* McpUpstream;
      const error = yield* Effect.flip(upstream.discover({ url: fixture.url }));
      expect(error).toBeInstanceOf(AuthRequired);
      if (error instanceof AuthRequired) {
        expect(error.resourceMetadata).toBe("https://auth.example/.well-known/oauth-protected-resource");
      }
    }).pipe(Effect.provide(McpUpstreamLive)),
  );
});
