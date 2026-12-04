import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Digest } from "effect/crypto";
import { expectedSnapshot, fixtureSpecs } from "@mcptoapi/testing";
import { compileTsClient, renderTypeScriptClient, typeScriptTypeOf } from "@mcptoapi/surface-ts";

describe("surface-ts", () => {
  it.effect("compiles typed clients whose methods and schema types come from the IR", () =>
    Effect.gen(function* () {
      const snapshot = expectedSnapshot(fixtureSpecs.modern);
      const compiled = yield* compileTsClient({ servers: [{ slug: "fixture", snapshot }] }).pipe(
        Effect.provide(Digest.layerWebCrypto),
      );
      expect(compiled.routes.some((route) => route.method === "GET" && route.path === "/v1/fixture/read_file")).toBe(true);
      expect(compiled.artifact).toContain("export type FixtureReadFileInput = { path: string }");
      expect(compiled.artifact).toContain("fixtureReadFile(input: FixtureReadFileInput");
      expect(compiled.artifact).toContain('"fixture/read_file"');
      expect(compiled.artifact).toContain("sha256:");
    }),
  );

  it("projects objects unions arrays and scalars without rewriting unknown schemas", () => {
    expect(typeScriptTypeOf({
      type: "object",
      properties: {
        name: { type: "string" },
        count: { type: "integer" },
        tags: { type: "array", items: { type: "string" } },
        state: { enum: ["open", "closed"] },
      },
      required: ["name"],
    })).toBe("{ name: string; count?: number; tags?: ReadonlyArray<string>; state?: \"open\" | \"closed\" }");
    expect(typeScriptTypeOf({ type: "object", properties: {}, additionalProperties: true })).toBe("Record<string, unknown>");
  });

  it("renders a dependency-free client artifact", () => {
    const artifact = renderTypeScriptClient({
      servers: [{ slug: "fixture", snapshot: expectedSnapshot(fixtureSpecs.modern) }],
    }, { fixture: "sha256:test" });
    expect(artifact).toContain("export class McpToApiClient");
    expect(artifact).toContain("createClient");
    expect(artifact).not.toContain("from \"");
  });
});
