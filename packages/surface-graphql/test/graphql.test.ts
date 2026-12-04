import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Digest } from "effect/crypto";
import { graphql, validateSchema } from "graphql";
import { decodeServerSnapshot, facetsOf } from "@mcptoapi/ir";
import type { ServerSnapshot } from "@mcptoapi/ir";
import { checkSurfaceConformance, SurfaceCompileError } from "@mcptoapi/surface-kit";
import type { RouteTableEntry } from "@mcptoapi/surface-kit";
import { compileRest } from "@mcptoapi/surface-rest";
import {
  compileGraphql,
  graphqlProjectedFacets,
  graphqlSurfaceCompiler,
} from "@mcptoapi/surface-graphql";
import type { GraphqlCallInvocation } from "@mcptoapi/surface-graphql";

const richSnapshotJson = {
  ir: "mcptoapi.ir/v0",
  server: { name: "linear", version: "1.0.0", instructions: "Project tracking" },
  protocolVersion: "2026-07-28",
  capabilities: {
    tools: { listChanged: true },
    resources: { subscribe: true },
    prompts: {},
    completions: {},
    extensions: { "io.modelcontextprotocol/events": {} },
  },
  tools: [
    {
      name: "list_issues",
      title: "List issues",
      description: "List issues in a team",
      inputSchema: {
        type: "object",
        properties: {
          team: { type: "string", description: "Team key" },
          limit: { type: "integer" },
          state: { type: "string", enum: ["todo", "in-progress", "done"] },
        },
        required: ["team"],
        additionalProperties: false,
      },
      outputSchema: {
        type: "object",
        properties: {
          issues: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                title: { type: "string" },
                state: { type: "string", enum: ["todo", "in-progress", "done"] },
              },
              required: ["id", "title"],
            },
          },
          nextCursor: { type: "string" },
        },
        required: ["issues"],
      },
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
      outputSchema: {
        oneOf: [
          { type: "object", properties: { issue: { type: "object", properties: { id: { type: "string" } } } }, required: ["issue"] },
          { type: "object", properties: { archived: { type: "boolean" } }, required: ["archived"] },
        ],
      },
      annotations: { idempotentHint: true, destructiveHint: false },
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
        $defs: { issue: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
        properties: { issue: { $ref: "#/$defs/issue" } },
        required: ["issue"],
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
    { uri: "linear://projects", name: "projects", description: "All projects", mimeType: "application/json" },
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
  events: [
    {
      name: "issue_updated",
      description: "An issue changed",
      inputSchema: { type: "object", properties: { team: { type: "string" } }, required: ["team"] },
      payloadSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      delivery: ["push"],
    },
  ],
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
const mount = (snapshot: ServerSnapshot, slug = snapshot.server.name) => ({ slug, snapshot });
const provideDigest = <A, E>(effect: Effect.Effect<A, E, Digest.Digest>) => effect.pipe(Effect.provide(Digest.layerWebCrypto));
const compile = (snapshot: ServerSnapshot, overrides?: Parameters<typeof compileGraphql>[0]["overrides"]) =>
  provideDigest(compileGraphql({ servers: [mount(snapshot)], ...(overrides === undefined ? {} : { overrides }) }));

const routeKey = (route: RouteTableEntry) => `${route.server}\0${route.kind}\0${route.name}`;
describe("GraphQL surface", () => {
  it.effect("compiles namespaced query, mutation and subscription operations with a valid schema and route table", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const { artifact, routes } = yield* compile(snapshot);

      expect(validateSchema(artifact.schema)).toEqual([]);
      expect(artifact.sdl).toContain("type Query");
      expect(artifact.sdl).toContain("linear: LinearQuery!");
      expect(artifact.sdl).toContain("type Mutation");
      expect(artifact.sdl).toContain("linear: LinearMutation!");
      expect(artifact.sdl).toContain("type Subscription");
      expect(artifact.sdl).toContain("issue_updated(");
      expect(artifact.sdl).toContain("list_issues(");
      expect(artifact.sdl).toContain("create_issue(");
      expect(artifact.sdl).toContain("union LinearListIssuesResult = LinearListIssuesOutput | InputRequired");
      expect(artifact.sdl).toContain("requestState: String!");
      expect(artifact.sdl).toContain("inputRequests: JSON!");
      expect(artifact.sdl).toContain("continue: ContinueInput");
      expect(artifact.sdl).toContain("type LinearResourceConnection");
      expect(artifact.sdl).toContain("pageInfo: PageInfo!");

      const byName = (kind: string, name: string) => routes.find((route) => route.kind === kind && route.name === name);
      expect(byName("tool", "list_issues")).toMatchObject({
        method: "GET",
        path: "query.linear.list_issues",
        server: "linear",
        semantics: { method: "GET", safe: true, idempotent: true, graphql: "query" },
      });
      expect(byName("tool", "search_issues")?.path).toBe("query.linear.search_issues");
      expect(byName("tool", "update_issue")?.path).toBe("mutation.linear.update_issue");
      expect(byName("tool", "create_issue")?.path).toBe("mutation.linear.create_issue");
      expect(byName("resource", "linear://teams")?.path).toBe("query.linear.resources.teams");
      expect(byName("resourceTemplate", "linear://teams/{team}/issues/{issue}")?.path).toBe(
        "query.linear.resources.resourceTemplates.issue",
      );
      expect(byName("prompt", "triage")?.path).toBe("query.linear.prompts.triage");
      expect(byName("complete", "complete")?.path).toBe("query.linear.complete");
      expect(byName("tool", "create_issue")?.inputSchema).toEqual(snapshot.tools[3]?.inputSchema);
      expect(byName("tool", "list_issues")?.outputSchema).toEqual(snapshot.tools[0]?.outputSchema);
    }),
  );

  it.effect("matches the SDL golden snapshot for a rich snapshot", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const { artifact } = yield* compile(snapshot);
      expect(artifact.sdl).toMatchSnapshot();
    }),
  );

  it.effect("maps input and output JSON Schemas with enums, refs, unions and a documented JSON fallback", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const { artifact } = yield* compile(snapshot);
      const sdl = artifact.sdl;

      expect(sdl).toContain("enum LinearListIssuesInputStateEnum");
      expect(sdl).toContain("IN_PROGRESS");
      expect(sdl).toContain("input LinearCreateIssueInput");
      expect(sdl).toContain("issue: LinearCreateIssueInputIssue!");
      expect(sdl).toContain("type LinearCreateIssueOutputIssue");
      expect(sdl).toContain("union LinearUpdateIssueResult = LinearUpdateIssueOutputVariant1 | LinearUpdateIssueOutputVariant2 | InputRequired");
      expect(sdl).toContain("type LinearSearchIssuesOutput");
      expect(sdl).toContain("value: JSON");
      expect(sdl).toContain("issues: [LinearListIssuesOutputIssuesItem!]!");
    }),
  );

  it("executes tool resolvers through the host call seam and restores original input property names", async () => {
    const snapshot = await Effect.runPromise(decodeRich);
    const { artifact } = await Effect.runPromise(compile(snapshot));
    const calls: GraphqlCallInvocation[] = [];
    const result = await graphql({
      schema: artifact.schema,
      source: `
        query {
          linear {
            list_issues(input: { team: "core", limit: 10, state: IN_PROGRESS }) {
              __typename
              ... on LinearListIssuesOutput {
                issues { id title state }
                nextCursor
              }
              ... on InputRequired {
                requestState
              }
            }
          }
        }
      `,
      contextValue: {
        mcptoapi: {
          call: (invocation: GraphqlCallInvocation) => {
            calls.push(invocation);
            return {
              _tag: "Complete",
              result: {
                structuredContent: {
                  issues: [{ id: "LIN-1", title: "Ship", state: "in-progress" }],
                  nextCursor: "cursor-1",
                },
              },
            };
          },
        },
      },
    });

    expect(result.errors).toBeUndefined();
    expect(calls).toEqual([
      {
        server: "linear",
        kind: "tool",
        name: "list_issues",
        input: { team: "core", limit: 10, state: "in-progress" },
      },
    ]);
    expect(result.data).toEqual({
      linear: {
        list_issues: {
          __typename: "LinearListIssuesOutput",
          issues: [{ id: "LIN-1", title: "Ship", state: "IN_PROGRESS" }],
          nextCursor: "cursor-1",
        },
      },
    });
  });

  it("returns InputRequired as a union branch and sends continuation answers on the retried call", async () => {
    const snapshot = await Effect.runPromise(decodeRich);
    const { artifact } = await Effect.runPromise(compile(snapshot));
    const calls: GraphqlCallInvocation[] = [];
    const source = `
      mutation($continue: ContinueInput) {
        linear {
          create_issue(input: { issue: { title: "Ship" } }, continue: $continue) {
            __typename
            ... on InputRequired {
              requestState
              inputRequests
            }
            ... on LinearCreateIssueOutput {
              issue { id }
            }
          }
        }
      }
    `;
    const contextValue = {
      mcptoapi: {
        call: (invocation: GraphqlCallInvocation) => {
          calls.push(invocation);
          return {
            _tag: "InputRequired",
            requestState: "state-1",
            inputRequests: { confirm: { message: "Create?" } },
          };
        },
      },
    };
    const first = await graphql({ schema: artifact.schema, source, contextValue });
    expect(first.errors).toBeUndefined();
    expect(first.data).toEqual({
      linear: {
        create_issue: {
          __typename: "InputRequired",
          requestState: "state-1",
          inputRequests: { confirm: { message: "Create?" } },
        },
      },
    });

    await graphql({
      schema: artifact.schema,
      source,
      contextValue,
      variableValues: { continue: { requestState: "state-1", inputResponses: { confirm: true } } },
    });
    expect(calls[1]).toMatchObject({
      continuation: { requestState: "state-1", inputResponses: { confirm: true } },
    });
  });

  it("surfaces MCP isError as a GraphQL error with extensions.problem", async () => {
    const snapshot = await Effect.runPromise(decodeRich);
    const { artifact } = await Effect.runPromise(compile(snapshot));
    const result = await graphql({
      schema: artifact.schema,
      source: `
        mutation {
          linear {
            create_issue(input: { issue: { title: "bad" } }) {
              __typename
            }
          }
        }
      `,
      contextValue: {
        mcptoapi: {
          call: () => ({
            _tag: "Complete",
            result: { isError: true, content: [{ type: "text", text: "issue title is not allowed" }] },
          }),
        },
      },
    });

    expect(result.data?.linear).toEqual({ create_issue: null });
    expect(result.errors).toHaveLength(1);
    expect(result.errors?.[0]?.extensions.problem).toMatchObject({
      type: "https://mcptoapi.com/problems/upstream-tool-error",
      title: "Upstream tool returned an error",
      status: 502,
      detail: "issue title is not allowed",
      server: "linear",
      tool: "create_issue",
    });
  });

  it("serves static Relay resource connections and invokes resource, prompt and completion leaves", async () => {
    const snapshot = await Effect.runPromise(decodeRich);
    const { artifact } = await Effect.runPromise(compile(snapshot));
    const calls: GraphqlCallInvocation[] = [];
    const result = await graphql({
      schema: artifact.schema,
      source: `
        query {
          linear {
            resources {
              list(first: 1) {
                edges { cursor node { uri name json } }
                pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
              }
              teams
              resourceTemplates {
                issue(input: { team: "eng", issue: "LIN-1" })
              }
            }
            prompts {
              triage(input: { ticket: "broken" })
            }
            complete(input: { ref: { type: "ref/prompt", name: "triage" }, argument: { name: "ticket", value: "br" } })
          }
        }
      `,
      contextValue: {
        mcptoapi: {
          call: (invocation: GraphqlCallInvocation) => {
            calls.push(invocation);
            if (invocation.kind === "resource") return { contents: [] };
            if (invocation.kind === "resourceTemplate") return { contents: [{ text: "issue" }] };
            if (invocation.kind === "prompt") return { messages: [] };
            return { completion: { values: ["broken"] } };
          },
        },
      },
    });

    expect(result.errors).toBeUndefined();
    const linear = (result.data as { linear?: unknown } | null | undefined)?.linear as {
      resources: {
        list: { edges: Array<{ node: { uri: string; json: Record<string, unknown> } }>; pageInfo: { hasNextPage: boolean } };
        teams: unknown;
      };
    };
    expect(linear.resources.list.edges).toHaveLength(1);
    expect(linear.resources.list.edges[0]?.node.uri).toBe("linear://teams");
    expect(linear.resources.list.edges[0]?.node.json._meta).toEqual({ preserved: "yes" });
    expect(linear.resources.list.pageInfo.hasNextPage).toBe(true);
    expect(linear.resources.teams).toEqual({ contents: [] });
    expect(calls.map((call) => `${call.kind}:${call.name}`)).toEqual([
      "resource:linear://teams",
      "resourceTemplate:linear://teams/{team}/issues/{issue}",
      "prompt:triage",
      "complete:complete",
    ]);
    expect(calls[1]?.input).toEqual({ team: "eng", issue: "LIN-1" });
  });

  it.effect("passes surface conformance and the empty server projects no operations", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const compiled = yield* provideDigest(graphqlSurfaceCompiler.compile({ servers: [mount(snapshot)] }));
      const report = checkSurfaceConformance({
        snapshot: { ...snapshot, server: { ...snapshot.server, name: "linear" } },
        artifact: compiled.artifact,
        routes: compiled.routes,
        artifactFacets: graphqlProjectedFacets,
      });
      expect(report).toMatchObject({ missing: [], unexpected: [], mismatched: [], ok: true });

      const empty = yield* decodeServerSnapshot(emptySnapshotJson);
      const emptyCompiled = yield* compile(empty);
      expect(emptyCompiled.routes).toEqual([]);
      expect(emptyCompiled.artifact.sdl).toContain("_empty: JSON");
      expect(
        checkSurfaceConformance({
          snapshot: empty,
          artifact: emptyCompiled.artifact,
          routes: emptyCompiled.routes,
          artifactFacets: graphqlProjectedFacets,
        }).ok,
      ).toBe(true);
    }),
  );

  it.effect("property: REST routes, GraphQL routes and the IR cover the same server-kind-name set", () =>
    Effect.gen(function* () {
      let seed = 42;
      const random = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0xffffffff;
      };
      for (let iteration = 0; iteration < 25; iteration++) {
        const toolCount = Math.floor(random() * 8);
        const tools = Array.from({ length: toolCount }, (_, index) => ({
          name: `tool_${iteration}_${index}`,
          inputSchema: { type: "object", properties: { q: { type: "string" } } },
          ...(index % 2 === 0 ? { outputSchema: { type: "object", properties: { ok: { type: "boolean" } } } } : {}),
          ...(random() < 0.5 ? { annotations: { readOnlyHint: true } } : {}),
        }));
        const resources = random() < 0.7 ? [{ uri: `bench://r${iteration}`, name: `r${iteration}` }] : [];
        const templates = random() < 0.5 ? [{ uriTemplate: `bench://items/{id}`, name: "item" }] : [];
        const prompts = random() < 0.5 ? [{ name: `prompt_${iteration}` }] : [];
        const completions = random() < 0.5 ? {} : undefined;
        const snapshot = yield* decodeServerSnapshot({
          ...emptySnapshotJson,
          server: { name: `bench${iteration}`, version: "1.0.0" },
          capabilities: {
            ...(tools.length > 0 ? { tools: {} } : {}),
            ...(resources.length + templates.length > 0 ? { resources: {} } : {}),
            ...(prompts.length > 0 ? { prompts: {} } : {}),
            ...(completions === undefined ? {} : { completions }),
          },
          tools,
          resources,
          resourceTemplates: templates,
          prompts,
          events: [],
        });
        const project = { servers: [mount(snapshot)] };
        const rest = yield* provideDigest(compileRest(project));
        const graph = yield* provideDigest(compileGraphql(project));
        const restSet = new Set(rest.routes.map(routeKey));
        const graphqlSet = new Set(graph.routes.map(routeKey));
        expect(graphqlSet).toEqual(restSet);

        const facets = facetsOf({ ...snapshot, server: { ...snapshot.server, name: `bench${iteration}` } });
        const expected = new Set<string>();
        if (facets.has("tools")) for (const tool of tools) expected.add(`${snapshot.server.name}\0tool\0${tool.name}`);
        if (facets.has("resources")) for (const resource of resources) expected.add(`${snapshot.server.name}\0resource\0${resource.uri}`);
        if (facets.has("resourceTemplates")) {
          for (const template of templates) expected.add(`${snapshot.server.name}\0resourceTemplate\0${template.uriTemplate}`);
        }
        if (facets.has("prompts")) for (const prompt of prompts) expected.add(`${snapshot.server.name}\0prompt\0${prompt.name}`);
        if (facets.has("completions")) expected.add(`${snapshot.server.name}\0complete\0complete`);
        expect(graphqlSet).toEqual(expected);
      }
    }),
  );

  it.effect("sanitizes invalid GraphQL names, resolves collisions deterministically and keeps structural fields distinct", () =>
    Effect.gen(function* () {
      const collision = yield* decodeServerSnapshot({
        ...emptySnapshotJson,
        server: { name: "odd-server", version: "1.0.0" },
        capabilities: { tools: {}, resources: {} },
        tools: [
          { name: "99-bad", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
          { name: "99 bad", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
          { name: "__secret", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
          { name: "resources", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
        ],
        resources: [{ uri: "odd://list", name: "list" }],
      });
      const first = yield* compile(collision);
      const second = yield* compile(collision);
      expect(first.artifact.sdl).toBe(second.artifact.sdl);
      expect(first.artifact.sdl).toContain("_99_bad(");
      expect(first.artifact.sdl).toContain("_99_bad_2(");
      expect(first.artifact.sdl).toContain("x__secret(");
      expect(first.artifact.sdl).toContain("resources_2: OddServerResources!");
      expect(first.artifact.sdl).toContain("resources(");
      expect(first.artifact.sdl).toContain("list_2(continue: ContinueInput): JSON");
      const names = first.routes.filter((route) => route.kind === "tool").map((route) => route.path);
      expect(new Set(names).size).toBe(names.length);
    }),
  );

  it.effect("applies rename and hide overrides and rejects unknown tools or duplicate servers", () =>
    Effect.gen(function* () {
      const snapshot = yield* decodeRich;
      const renamed = yield* compile(snapshot, {
        tools: {
          linear: {
            create_issue: { rename: "make_issue" },
            update_issue: { hide: true },
          },
        },
      });
      expect(renamed.artifact.sdl).toContain("make_issue(");
      expect(renamed.artifact.sdl).not.toContain("update_issue(");
      expect(renamed.routes.find((route) => route.name === "create_issue")?.path).toBe("mutation.linear.make_issue");
      expect(renamed.routes.some((route) => route.name === "update_issue")).toBe(false);

      const unknown = yield* Effect.flip(compile(snapshot, { tools: { linear: { missing: { hide: true } } } }));
      expect(unknown).toBeInstanceOf(SurfaceCompileError);
      expect(unknown.reason).toBe("invalid-override");

      const duplicate = yield* Effect.flip(
        provideDigest(compileGraphql({ servers: [mount(snapshot), mount(snapshot)] })),
      );
      expect(duplicate).toBeInstanceOf(SurfaceCompileError);
      expect(duplicate.reason).toBe("duplicate-server");
    }),
  );

  it("compiles a 500-tool snapshot in under 50 ms with headroom", async () => {
    const tools = Array.from({ length: 500 }, (_, index) => ({
      name: `tool_${index}`,
      inputSchema: {
        type: "object",
        properties: { q: { type: "string" }, limit: { type: "integer" } },
        required: ["q"],
      },
      ...(index % 2 === 0 ? { outputSchema: { type: "object", properties: { ok: { type: "boolean" } } } } : {}),
      ...(index % 3 === 0 ? { annotations: { readOnlyHint: true } } : {}),
    }));
    const snapshot = await Effect.runPromise(
      decodeServerSnapshot({
        ...emptySnapshotJson,
        server: { name: "bench", version: "1.0.0" },
        capabilities: { tools: {} },
        tools,
      }),
    );
    const run = () => Effect.runPromise(provideDigest(compileGraphql({ servers: [mount(snapshot)] })));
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
      `graphql compile benchmark: 500 tools median=${median.toFixed(2)}ms runs=[${times.map((time) => time.toFixed(2)).join(", ")}]ms`,
    );
    expect(median).toBeLessThan(25);
  });
});
