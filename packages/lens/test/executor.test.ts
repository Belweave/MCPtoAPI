import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { McpUpstream, McpUpstreamLive, type ConnectorError } from "@mcptoapi/connector";
import {
  applyLenses,
  LENS_META_KEY,
  LensRegistryLive,
  upstreamAccess,
  type LensApplication,
  type LensError,
} from "@mcptoapi/lens";
import { startExecutorFixture, type RunningExecutorFixture } from "./support/executor-fixture.ts";

const fixtureLayer = Layer.mergeAll(McpUpstreamLive, LensRegistryLive);

const withExecutorApplication = (
  use: (
    fixture: RunningExecutorFixture,
    application: LensApplication,
  ) => Effect.Effect<void, LensError | ConnectorError, McpUpstream>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* Effect.acquireRelease(
        Effect.promise(() => startExecutorFixture()),
        (running) => Effect.promise(() => running.close()).pipe(Effect.ignore),
      );
      const upstream = yield* McpUpstream;
      const snapshot = yield* upstream.discover({ url: fixture.url });
      const access = yield* upstreamAccess({ url: fixture.url });
      const application = yield* applyLenses(snapshot, access);
      yield* use(fixture, application);
    }),
  ).pipe(Effect.provide(fixtureLayer));

const lensTrace = (application: LensApplication, tool: string) => {
  const found = application.snapshot.tools.find((candidate) => candidate.name === tool);
  return found?._meta?.[LENS_META_KEY];
};

describe("executor lens", () => {
  it.effect("expands Executor meta-tools into first-class virtual tools with schemas and passthrough resources", () =>
    withExecutorApplication((fixture, application) =>
      Effect.gen(function* () {
        expect(application.lens?.id).toBe("executor");
        expect(application.original.tools.map((tool) => tool.name)).toEqual([
          "skills",
          "search",
          "describe",
          "call",
          "execute",
          "resume",
        ]);
        expect(application.snapshot.tools.map((tool) => tool.name)).toEqual([
          "notes__list",
          "notes__create",
          "files-app__router__read",
          "admin__workspace__describe",
          "executor__execute",
        ]);
        expect(application.snapshot.tools.slice(0, 4).map((tool) => tool._meta?.[LENS_META_KEY])).toEqual([
          { lens: "executor", upstreamTool: "call", path: "tools.notes.list" },
          { lens: "executor", upstreamTool: "call", path: "tools.notes.create" },
          { lens: "executor", upstreamTool: "call", path: "tools[\"files-app\"].router.read" },
          { lens: "executor", upstreamTool: "call", path: "tools.admin.workspace.describe" },
        ]);

        const list = application.snapshot.tools.find((tool) => tool.name === "notes__list");
        expect(list?.inputSchema).toEqual({
          type: "object",
          properties: {
            prefix: { type: "string" },
            limit: { type: "number" },
          },
        });
        expect(list?.outputSchema).toEqual({
          type: "object",
          properties: {
            notes: {
              type: "array",
              items: {
                type: "object",
                properties: { id: { type: "string" }, text: { type: "string" } },
                required: ["id", "text"],
              },
            },
          },
          required: ["notes"],
        });
        const create = application.snapshot.tools.find((tool) => tool.name === "notes__create");
        expect(create?.inputSchema).toEqual({
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
        });

        const execute = application.snapshot.tools.find((tool) => tool.name === "executor__execute");
        expect(execute).toMatchObject({
          "x-mcptoapi-guard": "code-mode",
          annotations: {
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: true,
          },
        });
        expect(lensTrace(application, "executor__execute")).toEqual({
          lens: "executor",
          upstreamTool: "execute",
          path: "execute",
        });

        expect(application.snapshot.resources.map((resource) => resource.uri)).toEqual([
          "app://notes/public/info.json",
          "skill://notes/review/SKILL.md",
          "ui://notes/dashboard",
        ]);
        expect(application.original.resources).toEqual(application.snapshot.resources);
        expect(application.snapshot.tools).toMatchSnapshot();

        const entries = yield* fixture.transcript.entries;
        const metaCalls = entries.flatMap((entry) => {
          if (entry.direction !== "in" || entry.message === null || typeof entry.message !== "object") return [];
          const message = entry.message as { method?: unknown; params?: { name?: unknown; arguments?: unknown } };
          return message.method === "tools/call" && typeof message.params?.name === "string" && ["search", "describe"].includes(message.params.name)
            ? [{ name: message.params.name, arguments: message.params.arguments }]
            : [];
        });
        expect(metaCalls.filter((call) => call.name === "search")).toHaveLength(2);
        expect(metaCalls.filter((call) => call.name === "describe")).toHaveLength(1);
      }),
    ),
  );

  it.effect("routes a virtual call through call with the exact path and input and unwraps the value", () =>
    withExecutorApplication((fixture, application) =>
      Effect.gen(function* () {
        const args = { prefix: "he" };
        const outcome = yield* application.callTool("notes__list", args);
        expect(outcome._tag).toBe("Complete");
        if (outcome._tag !== "Complete") return;
        expect(outcome.result.isError).toBeUndefined();
        expect(outcome.result.structuredContent).toEqual({ notes: [{ id: "n1", text: "hello" }] });
        expect(fixture.callLog).toEqual([{ calls: [{ path: "tools.notes.list", input: args }] }]);

        const upstream = yield* McpUpstream;
        const direct = yield* upstream.callTool({ url: fixture.url }, "call", { calls: [{ path: "tools.notes.list", input: args }] });
        expect(direct._tag).toBe("Complete");
        if (direct._tag === "Complete") {
          const structured = direct.result.structuredContent as {
            execution?: { value?: Array<{ value?: unknown }> };
          };
          expect(outcome.result.structuredContent).toEqual(structured.execution?.value?.[0]?.value);
        }
      }),
    ),
  );

  it.effect("maps Executor call errors to MCP isError results", () =>
    withExecutorApplication((fixture, application) =>
      Effect.gen(function* () {
        const outcome = yield* application.callTool("notes__create", { text: "bad" });
        expect(outcome._tag).toBe("Complete");
        if (outcome._tag !== "Complete") return;
        expect(outcome.result.isError).toBe(true);
        expect(outcome.result.content).toEqual([{ type: "text", text: "note text rejected" }]);
        expect(outcome.result.structuredContent).toEqual({
          error: { kind: "call", message: "note text rejected" },
        });
        expect(fixture.callLog).toHaveLength(1);
      }),
    ),
  );

  it.effect("maps an approval pause to InputRequired and resumes without repeating the call", () =>
    withExecutorApplication((fixture, application) =>
      Effect.gen(function* () {
        const initial = yield* application.callTool("notes__create", { text: "ask" });
        expect(initial._tag).toBe("InputRequired");
        if (initial._tag !== "InputRequired") return;
        expect(initial.requestState).toMatch(/^apr_/u);
        expect(initial.inputRequests[initial.requestState]).toMatchObject({ status: "approval-required" });
        expect(fixture.callLog).toHaveLength(1);

        const response = { action: "accept", content: { confirm: true } };
        const continued = yield* application.callTool("notes__create", { text: "ask" }, {
          requestState: initial.requestState,
          inputResponses: { [initial.requestState]: response },
        });
        expect(continued._tag).toBe("Complete");
        if (continued._tag === "Complete") {
          expect(continued.result.isError).toBeUndefined();
          expect(continued.result.structuredContent).toEqual({ id: "n-approved", text: "ask" });
        }
        expect(fixture.resumeLog).toEqual([{ requestId: initial.requestState, response }]);
        expect(fixture.callLog).toHaveLength(1);
      }),
    ),
  );

  it.effect("routes code mode as a guarded tool and resumes its input-required pause", () =>
    withExecutorApplication((fixture, application) =>
      Effect.gen(function* () {
        const initial = yield* application.callTool("executor__execute", { code: "return pause()" });
        expect(initial._tag).toBe("InputRequired");
        if (initial._tag !== "InputRequired") return;
        expect(initial.requestState).toMatch(/^elc_/u);
        expect(initial.inputRequests[initial.requestState]).toMatchObject({ status: "input-required" });
        expect(fixture.executeLog).toEqual([{ code: "return pause()" }]);

        const response = { action: "accept", content: { confirm: true } };
        const continued = yield* application.callTool("executor__execute", { code: "return pause()" }, {
          requestState: initial.requestState,
          inputResponses: { [initial.requestState]: response },
        });
        expect(continued._tag).toBe("Complete");
        if (continued._tag === "Complete") {
          expect(continued.result.structuredContent).toMatchObject({
            status: "completed",
            execution: { ok: true, value: { resumed: true } },
          });
        }
        expect(fixture.resumeLog).toEqual([{ requestId: initial.requestState, response }]);
        expect(fixture.executeLog).toHaveLength(1);
      }),
    ),
  );
});
