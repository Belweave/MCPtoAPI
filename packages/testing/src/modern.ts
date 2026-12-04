import {
  acceptedContent,
  createMcpHandler,
  inputRequired,
  Server,
  type InputRequiredResult,
} from "@modelcontextprotocol/server";
import { Effect } from "effect";
import {
  expectedSnapshot,
  fixtureEvents,
  fixturePrompts,
  fixtureResources,
  fixtureResourceTemplates,
  fixtureTools,
  modernCapabilities,
  reportHtml,
  skillChecklist,
  skillMarkdown,
  type FixtureSpec,
} from "./fixture-data.ts";
import { nodeRequestToWeb, writeWebResponse } from "./http.ts";
import { recordJsonRpc, type TranscriptRecorder } from "./transcript.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

const pageSize = 3;
const page = <T>(items: readonly T[], cursor: unknown, key: string) => {
  const start = typeof cursor === "string" && cursor.startsWith(`${key}:`) ? Number(cursor.slice(key.length + 1)) : 0;
  const slice = items.slice(start, start + pageSize);
  const end = start + pageSize;
  return { items: slice, nextCursor: end < items.length ? `${key}:${end}` : undefined };
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const resourceContents = (uri: string) => {
  if (uri === "fixture://notes/welcome") {
    return [{ uri, mimeType: "text/plain", text: "welcome to the fixture" }];
  }
  if (uri === "ui://fixture/report") {
    return [{ uri, mimeType: "text/html;profile=mcp-app", text: reportHtml, _meta: { ui: { csp: { resourceDomains: [] }, permissions: [] } } }];
  }
  if (uri === "skill://fixture-review/SKILL.md") return [{ uri, mimeType: "text/markdown", text: skillMarkdown }];
  if (uri === "skill://fixture-review/references/checklist.md") {
    return [{ uri, mimeType: "text/markdown", text: skillChecklist }];
  }
  if (uri.startsWith("fixture://files/")) {
    return [{ uri, mimeType: "text/plain", text: `fixture contents for ${uri.slice("fixture://files/".length)}` }];
  }
  return undefined;
};

const skillEntry = {
  uri: "skill://fixture-review/SKILL.md",
  frontmatter: { name: "fixture-review", description: "Review a change with the fixture checklist." },
  resources: [
    {
      uri: "skill://fixture-review/SKILL.md",
      digest: "sha256:0000000000000000000000000000000000000000000000000000000000000001",
      size: skillMarkdown.length,
    },
    {
      uri: "skill://fixture-review/references/checklist.md",
      digest: "sha256:0000000000000000000000000000000000000000000000000000000000000002",
      size: skillChecklist.length,
    },
  ],
};

interface TaskState {
  readonly taskId: string;
  status: "working" | "input_required" | "completed" | "failed" | "cancelled";
  result?: unknown;
  inputResponses?: unknown;
}

const makeTaskStore = () => {
  const tasks = new Map<string, TaskState>();
  let next = 0;
  return {
    create: () => {
      next += 1;
      const task: TaskState = { taskId: `fixture-task-${next}`, status: "working" };
      tasks.set(task.taskId, task);
      return task;
    },
    get: (id: unknown) => (typeof id === "string" ? tasks.get(id) : undefined),
  };
};

const resultResponse = (id: unknown, result: unknown) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const errorResponse = (id: unknown, code: number, message: string) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const hasExtension = (message: Record<string, unknown>, extension: string) => {
  const meta = asRecord(asRecord(message.params)._meta);
  const capabilities = asRecord(meta["io.modelcontextprotocol/clientCapabilities"]);
  const extensions = asRecord(capabilities.extensions);
  return extension in extensions;
};

const handleModernExtension = (
  message: Record<string, unknown>,
  spec: FixtureSpec,
  tasks: ReturnType<typeof makeTaskStore>,
): Response | undefined => {
  const method = message.method;
  const id = message.id;
  const params = asRecord(message.params);
  const cache = { resultType: "complete", ttlMs: 300_000, cacheScope: "public" };
  if (method === "skills/list") {
    return resultResponse(id, { ...cache, skills: [skillEntry] });
  }
  if (method === "skills/get") {
    return params.uri === skillEntry.uri
      ? resultResponse(id, { ...cache, skill: skillEntry })
      : errorResponse(id, -32602, `Unknown skill: ${String(params.uri)}`);
  }
  if (method === "resources/directory/read") {
    return resultResponse(id, {
      ...cache,
      resources: params.uri === "skill://fixture-review/references"
        ? [{ uri: "skill://fixture-review/references/checklist.md", name: "checklist.md", mimeType: "text/markdown" }]
        : [
            { uri: "skill://fixture-review/SKILL.md", name: "SKILL.md", mimeType: "text/markdown" },
            { uri: "skill://fixture-review/references", name: "references", mimeType: "inode/directory" },
          ],
    });
  }
  if (method === "events/list") {
    return resultResponse(id, { ...cache, events: fixtureEvents });
  }
  if (method === "events/poll") {
    const cursor = typeof params.cursor === "string" ? params.cursor : "fixture-event-0";
    const fresh = cursor === "fixture-event-0" || params.cursor === null;
    return resultResponse(id, {
      resultType: "complete",
      events: fresh
        ? [{
            eventId: "fixture-event-1",
            name: "fixture.tick",
            timestamp: "2026-01-01T00:00:00.000Z",
            data: { topic: asRecord(params.arguments).topic ?? "fixture", sequence: 1 },
            cursor: "fixture-event-1",
          }]
        : [],
      cursor: fresh ? "fixture-event-1" : cursor,
      nextPollMs: 60_000,
      truncated: false,
    });
  }
  if (method === "events/subscribe") {
    const callbackUrl = params.callbackUrl;
    if (typeof callbackUrl !== "string" || !callbackUrl.startsWith("https:")) {
      return errorResponse(id, -32602, "events/subscribe requires an https callbackUrl");
    }
    return resultResponse(id, {
      resultType: "complete",
      subscriptionId: "fixture-subscription-1",
      expiresAt: "2026-01-01T01:00:00.000Z",
      verification: { required: false },
    });
  }
  if (method === "events/stream") {
    return resultResponse(id, { resultType: "complete", subscriptionId: "fixture-stream-1" });
  }
  if (method === "tasks/get") {
    const task = tasks.get(params.taskId);
    if (task === undefined) return errorResponse(id, -32602, `Unknown task: ${String(params.taskId)}`);
    if (task.status === "working") {
      task.status = "completed";
      task.result = { content: [{ type: "text", text: `completed ${task.taskId}` }] };
    }
    return resultResponse(id, {
      resultType: "complete",
      task: {
        taskId: task.taskId,
        status: task.status,
        ttlMs: 300_000,
        pollIntervalMs: 1,
        ...(task.status === "completed" ? { result: task.result } : {}),
      },
    });
  }
  if (method === "tasks/update") {
    const task = tasks.get(params.taskId);
    if (task !== undefined) {
      task.inputResponses = params.inputResponses;
      task.status = "working";
    }
    return resultResponse(id, { resultType: "complete" });
  }
  if (method === "tasks/cancel") {
    const task = tasks.get(params.taskId);
    if (task !== undefined) task.status = "cancelled";
    return resultResponse(id, { resultType: "complete" });
  }
  if (method === "tools/call" && params.name === "long_running" && hasExtension(message, "io.modelcontextprotocol/tasks")) {
    const task = tasks.create();
    return resultResponse(id, {
      resultType: "task",
      task: { taskId: task.taskId, status: "working", ttlMs: 300_000, pollIntervalMs: 1 },
    });
  }
  void spec;
  return undefined;
};

const wire = (value: unknown): never => value as never;

const makeModernServer = (spec: FixtureSpec) => {
  const expected = expectedSnapshot(spec);
  const capabilities = modernCapabilities(spec.extensions ?? ["ui", "skills", "events", "tasks"]);
  const server = new Server(
    { name: expected.server.name, version: expected.server.version },
    {
      capabilities: wire(capabilities),
      ...(expected.server.instructions === undefined ? {} : { instructions: expected.server.instructions }),
      cacheHints: {
        "server/discover": { ttlMs: 3_600_000, cacheScope: "public" },
        "tools/list": { ttlMs: 300_000, cacheScope: "public" },
        "resources/list": { ttlMs: 300_000, cacheScope: "public" },
        "resources/read": { ttlMs: 300_000, cacheScope: "public" },
        "prompts/list": { ttlMs: 300_000, cacheScope: "public" },
      },
    },
  );

  server.setRequestHandler("tools/list", async (request) => {
    const listed = page(fixtureTools, request.params?.cursor, "tools");
    return wire({ tools: [...listed.items], ...(listed.nextCursor === undefined ? {} : { nextCursor: listed.nextCursor }) });
  });

  server.setRequestHandler("tools/call", async (request, ctx) => {
    const params = request.params;
    const args = asRecord(params.arguments);
    if (params.name === "read_file") {
      const path = typeof args.path === "string" ? args.path : "missing";
      const structuredContent = { path, text: `fixture contents for ${path}` };
      return { content: [{ type: "text", text: structuredContent.text }], structuredContent };
    }
    if (params.name === "write_file") {
      if (args.path === "bad") return { isError: true, content: [{ type: "text", text: "bad fixture path" }] };
      return { content: [{ type: "text", text: `wrote ${String(args.path)}` }] };
    }
    if (params.name === "media_bundle") {
      return {
        content: [
          { type: "image", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", mimeType: "image/png" },
          { type: "audio", data: "UklGRjIAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQ4AAAAA", mimeType: "audio/wav" },
        ],
        structuredContent: { alt: "fixture media" },
      };
    }
    if (params.name === "confirm_action") {
      const confirmation = acceptedContent(ctx.mcpReq.inputResponses, "confirm");
      if (confirmation?.confirm !== true) {
        return inputRequired({
          inputRequests: {
            confirm: inputRequired.elicit({
              message: `Confirm ${String(args.action ?? "the action")}?`,
              requestedSchema: {
                type: "object",
                properties: { confirm: { type: "boolean" } },
                required: ["confirm"],
                additionalProperties: false,
              },
            }),
          },
          requestState: "fixture-state-1",
        }) as InputRequiredResult;
      }
      return { content: [{ type: "text", text: `confirmed ${String(args.action ?? "action")}` }] };
    }
    if (params.name === "ui_report") {
      return { content: [{ type: "text", text: "fixture report ready" }], _meta: { ui: { resourceUri: "ui://fixture/report" } } };
    }
    if (params.name === "long_running") {
      return { isError: true, content: [{ type: "text", text: "client did not advertise io.modelcontextprotocol/tasks" }] };
    }
    return { isError: true, content: [{ type: "text", text: `unknown fixture tool ${params.name}` }] };
  });

  server.setRequestHandler("resources/list", async (request) => {
    const listed = page(fixtureResources, request.params?.cursor, "resources");
    return wire({ resources: [...listed.items], ...(listed.nextCursor === undefined ? {} : { nextCursor: listed.nextCursor }) });
  });
  server.setRequestHandler("resources/templates/list", async () => wire({ resourceTemplates: [...fixtureResourceTemplates] }));
  server.setRequestHandler("resources/read", async (request) => {
    const contents = resourceContents(request.params.uri);
    if (contents === undefined) throw new Error(`Unknown fixture resource: ${request.params.uri}`);
    return { contents, ttlMs: 300_000, cacheScope: "public" };
  });
  server.setRequestHandler("prompts/list", async () => wire({ prompts: [...fixturePrompts] }));
  server.setRequestHandler("prompts/get", async (request) => {
    if (request.params.name !== "review_diff") throw new Error(`Unknown fixture prompt: ${request.params.name}`);
    const diff = request.params.arguments?.diff ?? "";
    return {
      description: "Review a diff with the fixture checklist.",
      messages: [
        {
          role: "user",
          content: { type: "text", text: `Review this diff with the fixture checklist:\n\n${diff}` },
        },
      ],
    };
  });
  server.setRequestHandler("completion/complete", async (request) => {
    const value = "value" in request.params.argument && typeof request.params.argument.value === "string" ? request.params.argument.value : "";
    const choices = ["fixture", "fixture-review", "fixture-file"].filter((item) => item.startsWith(value));
    return { completion: { values: choices, total: choices.length, hasMore: false } };
  });
  return server;
};

export const modernRequestHandler = (spec: FixtureSpec, transcript: TranscriptRecorder) => {
  const tasks = makeTaskStore();
  const handler = createMcpHandler(() => makeModernServer(spec), { legacy: "reject", responseMode: "json" });
  return async (req: IncomingMessage, res: ServerResponse, baseUrl: string) => {
    const { request, bodyText } = await nodeRequestToWeb(req, baseUrl);
    let parsed: unknown;
    if (bodyText.length > 0) {
      parsed = JSON.parse(bodyText) as unknown;
      await Effect.runPromise(recordJsonRpc(transcript, "in", parsed));
    }
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const extension = handleModernExtension(parsed as Record<string, unknown>, spec, tasks);
      if (extension !== undefined) {
        await writeWebResponse(extension, res, transcript);
        return;
      }
    }
    const response = await handler.fetch(request);
    await writeWebResponse(response, res, transcript);
  };
};
