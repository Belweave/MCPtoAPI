import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { decodeServerSnapshot, httpSemantics } from "@mcptoapi/ir";
import type { Facet } from "@mcptoapi/ir";
import { checkSurfaceConformance } from "@mcptoapi/surface-kit";
import type { RouteTableEntry } from "@mcptoapi/surface-kit";

const snapshotJson = {
  ir: "mcptoapi.ir/v0",
  server: { name: "zoo", version: "1.0.0" },
  protocolVersion: "2026-07-28",
  capabilities: { tools: {}, resources: {}, prompts: {}, completions: {} },
  tools: [
    {
      name: "list",
      inputSchema: { type: "object", properties: { q: { type: "string" } } },
      outputSchema: { type: "object" },
      annotations: { readOnlyHint: true },
    },
  ],
  resources: [{ uri: "zoo://animals", name: "animals" }],
  resourceTemplates: [{ uriTemplate: "zoo://animals/{id}", name: "animal" }],
  prompts: [{ name: "describe", arguments: [{ name: "animal", required: true }] }],
  events: [],
};

const read = { method: "GET", safe: true, idempotent: true, graphql: "query" } as const;

const conformingRoutes = (): RouteTableEntry[] => [
  {
    method: "GET",
    path: "/v1/zoo/list",
    server: "zoo",
    kind: "tool",
    name: "list",
    inputSchema: { type: "object", properties: { q: { type: "string" } } },
    outputSchema: { type: "object" },
    semantics: httpSemantics({ readOnlyHint: true }),
  },
  {
    method: "GET",
    path: "/v1/zoo/resources/zoo://animals",
    server: "zoo",
    kind: "resource",
    name: "zoo://animals",
    semantics: read,
  },
  {
    method: "GET",
    path: "/v1/zoo/resources/zoo://animals/{id}",
    server: "zoo",
    kind: "resourceTemplate",
    name: "zoo://animals/{id}",
    semantics: read,
  },
  {
    method: "GET",
    path: "/v1/zoo/prompts/describe",
    server: "zoo",
    kind: "prompt",
    name: "describe",
    semantics: read,
  },
  {
    method: "GET",
    path: "/v1/zoo/complete",
    server: "zoo",
    kind: "complete",
    name: "complete",
    semantics: read,
  },
];

describe("surface conformance kit", () => {
  it.effect("passes when every advertised facet has a projection and no absent facet does", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeServerSnapshot(snapshotJson);
      const projected = new Set<Facet>(["interactions", "structuredOutput"]);
      const report = checkSurfaceConformance({
        snapshot,
        artifact: projected,
        routes: conformingRoutes(),
        artifactFacets: (artifact) => artifact,
      });
      expect(report).toMatchObject({ server: "zoo", missing: [], unexpected: [], mismatched: [], ok: true });
    }),
  );

  it.effect("reports missing, unexpected and mismatched projections", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeServerSnapshot(snapshotJson);
      const routes = conformingRoutes().filter((route) => route.kind !== "resource");
      routes[0] = { ...routes[0]!, semantics: httpSemantics(undefined), outputSchema: { type: "string" } };
      const report = checkSurfaceConformance({
        snapshot,
        artifact: new Set<Facet>(["interactions"]),
        routes,
        artifactFacets: (artifact) => artifact,
      });
      expect(report.ok).toBe(false);
      expect(report.missing).toEqual(["resources:zoo://animals", "structuredOutput"]);
      expect(report.unexpected).toEqual([]);
      expect(report.mismatched).toEqual([
        'annotations:list: expected {"graphql":"query","idempotent":true,"method":"GET","safe":true}, got {"graphql":"mutation","idempotent":false,"method":"POST","safe":false}',
        "structuredOutput:list: output schema is not the IR schema",
      ]);
    }),
  );
});
