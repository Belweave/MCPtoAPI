import { describe, expect, it } from "@effect/vitest";
import { validate } from "@scalar/openapi-parser";
import { Effect } from "effect";
import { Digest } from "effect/crypto";
import { decodeServerSnapshot, snapshotDigest } from "@mcptoapi/ir";
import type { ServerSnapshot } from "@mcptoapi/ir";
import { checkSurfaceConformance, SurfaceCompileError } from "@mcptoapi/surface-kit";
import { compileRest, openApiProjectedFacets, restSurfaceCompiler } from "@mcptoapi/surface-rest";
import type { OpenApiDocument } from "@mcptoapi/surface-rest";

const richSnapshotJson = {
  ir: "mcptoapi.ir/v0",
  server: { name: "linear", version: "1.0.0", instructions: "Project tracking" },
  protocolVersion: "2026-07-28",
  capabilities: {
    tools: { listChanged: true },
    resources: { subscribe: true },
    prompts: {},
    completions: {},
  },
  tools: [
    {
      name: "list_issues",
      title: "List issues",
      description: "List issues in a team",
      inputSchema: {
        type: "object",
        properties: { team: { type: "string" }, limit: { type: "integer" } },
        required: ["team"],
        additionalProperties: false,
      },
      outputSchema: { type: "object", properties: { issues: { type: "array" } }, required: ["issues"] },
      annotations: { readOnlyHint: true },
      _meta: { upstream: { keep: true } },
    },
    {
      name: "search_issues",
      inputSchema: {
        type: "object",
        properties: { filter: { type: "object", properties: { text: { type: "string" } } } },
        required: ["filter"],
      },
      annotations: { readOnlyHint: true },
    },
    {
      name: "update_issue",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      annotations: { idempotentHint: true, destructiveHint: false },
    },
    {
      name: "delete_issue",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      annotations: { idempotentHint: true, destructiveHint: true },
    },
    {
      name: "create_issue",
      inputSchema: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        title: "Create issue input",
        $defs: { issue: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } },
        properties: { issue: { $ref: "#/$defs/issue" }, notify: { type: "boolean" } },
        required: ["issue"],
        additionalProperties: false,
      },
      outputSchema: {
        type: "object",
        $defs: { issue: { type: "object", properties: { id: { type: "string" } } } },
        properties: { issue: { $ref: "#/$defs/issue" } },
      },
    },
  ],
  resources: [
    {
      uri: "linear://teams",
      name: "teams",
      description: "All teams",
      mimeType: "application/json",
      _meta: { preserved: "yes" },
    },
  ],
  resourceTemplates: [
    { uriTemplate: "linear://teams/{team}/issues/{issue}", name: "issue", description: "One issue" },
    { uriTemplate: "linear://files/{+path}", name: "file", description: "One file by path" },
  ],
  prompts: [
    {
      name: "triage",
      description: "Triage a ticket",
      arguments: [{ name: "ticket", description: "Ticket text", required: true }],
    },
  ],
  events: [],
};

const emptySnapshotJson = {
  ir: "mcptoapi.ir/v0",
  server: { name: "empty", version: "1.0.0" },
  protocolVersion: "2025-11-25",
  capabilities: {},
  tools: [],
  resources: [],
  resourceTemplates: [],
  prompts: [],
  events: [],
};

const decodeRich = decodeServerSnapshot(richSnapshotJson);
const mount = (snapshot: ServerSnapshot) => ({ slug: snapshot.server.name, snapshot });
const compile = (snapshot: ServerSnapshot, overrides?: Parameters<typeof compileRest>[0]["overrides"]) =>
  compileRest({ servers: [mount(snapshot)], ...(overrides === undefined ? {} : { overrides }) }).pipe(Effect.provide(Digest.layerWebCrypto));

const asRecord = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;
const operation = (artifact: OpenApiDocument, path: string, method: string): Record<string, unknown> => {
  const value = artifact.paths[path]?.[method];
  expect(value, `${method} ${path}`).toBeDefined();
  return asRecord(value);
};
const parameters = (op: Record<string, unknown>): Array<Record<string, unknown>> =>
  (op.parameters ?? []) as Array<Record<string, unknown>>;
const content = (value: Record<string, unknown>, mediaType: string): Record<string, unknown> =>
  asRecord(asRecord(value.content)[mediaType]);

describe("REST/OpenAPI surface", () => {
  it.effect("compiles tools, resources, templates, prompts and completions to the typed route table", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const { routes } = yield* compile(snapshot);
      const byName = (kind: string, name: string) => routes.find((route) => route.kind === kind && route.name === name);

      expect(byName("tool", "list_issues")).toMatchObject({
        method: "GET",
        path: "/v1/linear/list_issues",
        server: "linear",
        semantics: { method: "GET", safe: true, idempotent: true, graphql: "query" },
      });
      expect(byName("tool", "update_issue")?.method).toBe("PUT");
      expect(byName("tool", "delete_issue")?.method).toBe("DELETE");
      expect(byName("tool", "create_issue")?.method).toBe("POST");
      expect(byName("resource", "linear://teams")?.path).toBe("/v1/linear/resources/linear://teams");
      expect(byName("resourceTemplate", "linear://teams/{team}/issues/{issue}")?.path).toBe(
        "/v1/linear/resources/linear://teams/{team}/issues/{issue}",
      );
      expect(byName("resourceTemplate", "linear://files/{+path}")?.inputSchema?.properties).toMatchObject({
        path: { type: "string", "x-mcptoapi-allowReserved": true },
      });
      expect(byName("prompt", "triage")?.path).toBe("/v1/linear/prompts/triage");
      expect(byName("complete", "complete")?.path).toBe("/v1/linear/complete");
      expect(routes.every((route) => route.server === "linear" && typeof route.path === "string")).toBe(true);
      expect(byName("tool", "create_issue")?.inputSchema).toEqual(snapshot.tools[4]?.inputSchema);
      expect(byName("tool", "list_issues")?.outputSchema).toEqual(snapshot.tools[0]?.outputSchema);
    }),
  );

  it.effect("uses flat scalar query parameters for simple GETs and ?input=<json> for nested GETs", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const { artifact } = yield* compile(snapshot);

      const flatParameters = parameters(operation(artifact, "/v1/linear/list_issues", "get"));
      expect(flatParameters[0]).toMatchObject({ name: "team", in: "query", required: true, schema: { type: "string" } });
      expect(flatParameters[1]).toMatchObject({ name: "limit", in: "query", required: false, schema: { type: "integer" } });
      expect(flatParameters.some((parameter) => parameter.name === "input")).toBe(false);

      const nestedParameters = parameters(operation(artifact, "/v1/linear/search_issues", "get"));
      expect(nestedParameters[0]).toMatchObject({ name: "input", in: "query", required: true });
      expect(asRecord(asRecord(nestedParameters[0]).content)["application/json"]).toBeDefined();

      const post = operation(artifact, "/v1/linear/create_issue", "post");
      expect(content(asRecord(post.requestBody), "application/json").schema).toBeDefined();
    }),
  );

  it.effect("lifts local JSON Schema references into components without rewriting other schema keywords", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const original = snapshot.tools[4]!.inputSchema;
      const { artifact, routes } = yield* compile(snapshot);
      const post = operation(artifact, "/v1/linear/create_issue", "post");
      const schema = content(asRecord(post.requestBody), "application/json").schema;
      const ref = asRecord(schema).$ref;
      expect(ref).toMatch(/^#\/components\/schemas\/linear_tool_create_issue_input/u);

      const componentName = String(ref).slice("#/components/schemas/".length);
      const schemas = asRecord(artifact.components.schemas);
      const component = asRecord(schemas[componentName]);
      expect(component.title).toBe(original.title);
      expect(component.additionalProperties).toBe(false);
      expect(component.$defs).toEqual(original.$defs);
      expect(asRecord(asRecord(component.properties).issue).$ref).toBe(
        `#/components/schemas/${componentName}/$defs/issue`,
      );
      expect(routes.find((route) => route.name === "create_issue")?.inputSchema).toEqual(original);
    }),
  );

  it.effect("emits problem details, input_required, SSE, idempotency, pagination and vendor extensions", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const { artifact } = yield* compile(snapshot);
      const post = operation(artifact, "/v1/linear/create_issue", "post");
      const responses = asRecord(post.responses);
      expect(asRecord(responses["202"]).$ref).toBe("#/components/responses/InputRequired");
      expect(asRecord(asRecord(asRecord(artifact.components.responses).InputRequired).description)).toContain("input_required");

      const ok = asRecord(responses["200"]);
      expect(asRecord(asRecord(ok.content)["text/event-stream"])).toBeDefined();
      expect(asRecord(asRecord(ok.headers).Link).$ref).toBe("#/components/headers/Link");
      expect(parameters(post)).toContainEqual({ $ref: "#/components/parameters/IdempotencyKey" });
      expect(parameters(post)).toContainEqual({ $ref: "#/components/parameters/Cursor" });

      const problem = asRecord(asRecord(artifact.components.responses).Problem);
      expect(asRecord(asRecord(problem.content)["application/problem+json"])).toBeDefined();
      expect(post["x-mcptoapi-snapshot-digest"]).toMatch(/^sha256:[0-9a-f]{64}$/u);
      expect(post["x-mcptoapi-facets"]).toEqual(
        ["annotations", "completions", "interactions", "prompts", "resourceTemplates", "resources", "structuredOutput", "tools"].sort(),
      );
      expect(post["x-mcptoapi-meta"]).toBeUndefined();
      expect(operation(artifact, "/v1/linear/list_issues", "get")["x-mcptoapi-meta"]).toEqual({ upstream: { keep: true } });
    }),
  );

  it.effect("validates as an OpenAPI 3.1 document", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const { artifact } = yield* compile(snapshot);
      const result = yield* Effect.tryPromise(() => validate(artifact));
      expect(result.errors).toEqual([]);
      expect(result.valid).toBe(true);
      expect(artifact.openapi).toBe("3.1.0");
      expect(artifact.jsonSchemaDialect).toBe("https://json-schema.org/draft/2020-12/schema");
    }),
  );

  it.effect("passes the surface conformance kit and projects no absent facet", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const compiled = yield* restSurfaceCompiler.compile({ servers: [mount(snapshot)] }).pipe(Effect.provide(Digest.layerWebCrypto));
      const report = checkSurfaceConformance({
        snapshot,
        artifact: compiled.artifact,
        routes: compiled.routes,
        artifactFacets: openApiProjectedFacets,
      });
      expect(report).toMatchObject({ missing: [], unexpected: [], mismatched: [], ok: true });

      const empty = yield* decodeServerSnapshot(emptySnapshotJson);
      const emptyCompiled = yield* compile(empty);
      expect(emptyCompiled.routes).toEqual([]);
      expect(
        checkSurfaceConformance({
          snapshot: empty,
          artifact: emptyCompiled.artifact,
          routes: emptyCompiled.routes,
          artifactFacets: openApiProjectedFacets,
        }).ok,
      ).toBe(true);
    }),
  );

  it.effect("keeps multiple servers separate and percent-encodes path segments", () =>
    Effect.gen(function* () {
      const first = yield* decodeRich;
      const second = yield* decodeServerSnapshot({
        ...emptySnapshotJson,
        server: { name: "weather api", version: "1.0.0" },
        capabilities: { tools: {} },
        tools: [{ name: "get/temperature", inputSchema: { type: "object", properties: {} } }],
      });
      const compiled = yield* compileRest({ servers: [mount(first), mount(second)] }).pipe(Effect.provide(Digest.layerWebCrypto));
      expect(compiled.artifact["x-mcptoapi-project"].snapshots.map((snapshot) => snapshot.server)).toEqual([
        "linear",
        "weather api",
      ]);
      expect(
        compiled.routes.find((route) => route.server === "weather api" && route.name === "get/temperature")?.path,
      ).toBe("/v1/weather%20api/get%2Ftemperature");
      expect(operation(compiled.artifact, "/v1/weather%20api/get%2Ftemperature", "post")["x-mcptoapi-server"]).toBe(
        "weather api",
      );
    }),
  );

  it.effect("applies per-tool method, path, rename and hide overrides", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const { artifact, routes } = yield* compile(snapshot, {
        tools: {
          linear: {
            create_issue: { method: "PUT", path: "/custom/issues", rename: "make_issue" },
            delete_issue: { hide: true },
          },
        },
      });
      const overridden = routes.find((route) => route.kind === "tool" && route.name === "create_issue");
      expect(overridden).toMatchObject({ method: "PUT", path: "/custom/issues" });
      expect(operation(artifact, "/custom/issues", "put")["x-mcptoapi-name"]).toBe("create_issue");
      expect(routes.some((route) => route.name === "delete_issue")).toBe(false);
      expect(artifact.paths["/v1/linear/delete_issue"]).toBeUndefined();
    }),
  );

  it.effect("rejects duplicate routes and overrides for unknown tools", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const duplicate = yield* Effect.flip(
        compile(snapshot, {
          tools: {
            linear: {
              update_issue: { method: "POST", path: "/same" },
              delete_issue: { method: "POST", path: "/same" },
            },
          },
        }),
      );
      expect(duplicate).toBeInstanceOf(SurfaceCompileError);
      expect(duplicate.reason).toBe("duplicate-route");

      const unknown = yield* Effect.flip(compile(snapshot, { tools: { linear: { missing_tool: { hide: true } } } }));
      expect(unknown).toBeInstanceOf(SurfaceCompileError);
      expect(unknown.reason).toBe("invalid-override");
    }),
  );

  it("compiles a 500-tool snapshot in under 50 ms with headroom", async () => {
    const tools = Array.from({ length: 500 }, (_, index) => {
      const readOnly = index % 3 === 0;
      return {
        name: `tool_${index}`,
        inputSchema: {
          type: "object",
          properties: { q: { type: "string" }, limit: { type: "integer" } },
          required: ["q"],
        },
        ...(index % 2 === 0 ? { outputSchema: { type: "object", properties: { ok: { type: "boolean" } } } } : {}),
        ...(readOnly ? { annotations: { readOnlyHint: true } } : {}),
      };
    });
    const snapshot = await Effect.runPromise(
      decodeServerSnapshot({
        ...emptySnapshotJson,
        server: { name: "bench", version: "1.0.0" },
        capabilities: { tools: {} },
        tools,
      }),
    );
    const run = () => Effect.runPromise(compileRest({ servers: [mount(snapshot)] }).pipe(Effect.provide(Digest.layerWebCrypto)));
    await run();
    const times: number[] = [];
    for (let index = 0; index < 7; index++) {
      const started = performance.now();
      const compiled = await run();
      expect(compiled.routes).toHaveLength(500);
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    const median = times[3]!;
    console.log(
      `compile benchmark: 500 tools median=${median.toFixed(2)}ms runs=[${times.map((time) => time.toFixed(2)).join(", ")}]ms`,
    );
    expect(median).toBeLessThan(25);
  });

  it.effect("routes use the project's mount slug, and two servers reporting the same name can both be mounted", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const compiled = yield* compileRest({
        servers: [
          { slug: "crm", snapshot },
          { slug: "crm-eu", snapshot },
        ],
      }).pipe(Effect.provide(Digest.layerWebCrypto));
      const servers = new Set(compiled.routes.map((route) => route.server));
      expect([...servers].sort()).toEqual(["crm", "crm-eu"]);
      expect(compiled.routes.every((route) => route.path.startsWith(`/v1/${route.server}/`))).toBe(true);
      const digest = yield* snapshotDigest(snapshot).pipe(Effect.provide(Digest.layerWebCrypto));
      expect(compiled.artifact["x-mcptoapi-project"].snapshots.map((s) => s.digest)).toEqual([digest, digest]);
    }),
  );
});
