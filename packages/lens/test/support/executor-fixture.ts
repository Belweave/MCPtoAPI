import { createServer, type IncomingMessage, type Server as NodeHttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { Effect } from "effect";
import { makeTranscriptRecorder, recordJsonRpc, type TranscriptRecorder } from "@mcptoapi/testing";

export interface RunningExecutorFixture {
  readonly url: string;
  readonly close: () => Promise<void>;
  readonly transcript: TranscriptRecorder;
  readonly callLog: readonly unknown[];
  readonly resumeLog: readonly unknown[];
  readonly executeLog: readonly unknown[];
}

const objectSchema = { type: "object" as const, properties: {}, additionalProperties: true };

const wire = (value: unknown): never => value as never;

const metaTools = [
  {
    name: "skills",
    description: "List and read Executor app skills.",
    inputSchema: objectSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "search",
    description: "Find Executor app tools.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        namespace: { type: "string" },
        limit: { type: "integer" },
        offset: { type: "integer" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "describe",
    description: "Describe Executor app tools.",
    inputSchema: {
      type: "object",
      properties: { paths: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 20 } },
      required: ["paths"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "call",
    description: "Call Executor app tools by exact path.",
    inputSchema: objectSchema,
  },
  {
    name: "execute",
    description: "Run JavaScript over Executor apps.",
    inputSchema: {
      type: "object",
      properties: { code: { type: "string", maxLength: 65_536 } },
      required: ["code"],
      additionalProperties: false,
    },
  },
  {
    name: "resume",
    description: "Resume a paused call or execute.",
    inputSchema: objectSchema,
  },
] as const;

interface CatalogEntry {
  readonly path: string;
  readonly description: string;
  readonly inputType: string;
  readonly outputType: string;
}

const catalog: readonly CatalogEntry[] = [
  {
    path: "tools.notes.list",
    description: "List notes visible to the fixture account.",
    inputType: "{ prefix?: string, limit?: number }",
    outputType: "{ notes: Array<{ id: string, text: string }> }",
  },
  {
    path: "tools.notes.create",
    description: "Create a note.",
    inputType: "{ text: string }",
    outputType: "{ id: string, text: string }",
  },
  {
    path: "tools[\"files-app\"].router.read",
    description: "Read a small file through a nested router.",
    inputType: "{ path: string }",
    outputType: "{ path: string, text: string }",
  },
  {
    path: "tools.admin.workspace.describe",
    description: "Describe the workspace.",
    inputType: "{}",
    outputType: "{ plan: string, seats: number }",
  },
];

const signatureOf = (entry: CatalogEntry) =>
  `${entry.path}(input: ${entry.inputType}): Promise<${entry.outputType}>`;

const resources = [
  {
    uri: "app://notes/public/info.json",
    name: "notes-app-info",
    title: "Notes app info",
    mimeType: "application/json",
  },
  {
    uri: "skill://notes/review/SKILL.md",
    name: "notes-review-skill",
    title: "Notes review skill",
    mimeType: "text/markdown",
  },
  {
    uri: "ui://notes/dashboard",
    name: "notes-dashboard",
    title: "Notes dashboard",
    mimeType: "text/html;profile=mcp-app",
  },
] as const;

const completed = (value: unknown) => ({
  status: "completed",
  execution: { ok: true, value, logs: [], toolCalls: [] },
  unavailableApps: [],
});

const mcpPayload = (payload: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  structuredContent: payload,
});

interface PendingState {
  readonly requestId: string;
  readonly kind: "call" | "execute";
  readonly path?: string;
  readonly input?: unknown;
  readonly elicitation: Record<string, unknown>;
}

interface FixtureState {
  readonly callLog: unknown[];
  readonly resumeLog: unknown[];
  readonly executeLog: unknown[];
  readonly pending: Map<string, PendingState>;
  nextRequest: number;
}

const approvalPending = (state: FixtureState, kind: "call" | "execute", input: unknown, path?: string) => {
  state.nextRequest += 1;
  const suffix = String(state.nextRequest).padStart(12, "0");
  const requestId = `${kind === "call" ? "apr" : "elc"}_00000000-0000-4000-8000-${suffix}`;
  const elicitation = {
    message: kind === "call" ? "Approve creating this note?" : "Approve this code-mode execution?",
    requestedSchema: {
      type: "object",
      properties: { confirm: { type: "boolean" } },
      required: ["confirm"],
      additionalProperties: false,
    },
  };
  const pending: PendingState = { requestId, kind, input, ...(path === undefined ? {} : { path }), elicitation };
  state.pending.set(requestId, pending);
  return {
    status: kind === "call" ? "approval-required" : "input-required",
    requestId,
    ...(path === undefined ? {} : { invocation: { path, input } }),
    elicitation,
    expiresAt: 1_767_225_600_000,
  };
};

const callOne = (state: FixtureState, path: unknown, input: unknown) => {
  if (path === "tools.notes.list") {
    const prefix = typeof input === "object" && input !== null && "prefix" in input ? String(input.prefix) : "";
    const notes = [{ id: "n1", text: "hello" }, { id: "n2", text: "fixture" }]
      .filter((note) => prefix === "" || note.text.startsWith(prefix));
    return { path, ok: true, value: { notes } };
  }
  if (path === "tools.notes.create") {
    const text = typeof input === "object" && input !== null && "text" in input ? String(input.text) : "";
    if (text === "bad") return { path, ok: false, error: { kind: "call", message: "note text rejected" } };
    return { path, ok: true, value: { id: "n-new", text } };
  }
  if (path === "tools[\"files-app\"].router.read") {
    const filePath = typeof input === "object" && input !== null && "path" in input ? String(input.path) : "missing";
    return { path, ok: true, value: { path: filePath, text: `contents of ${filePath}` } };
  }
  if (path === "tools.admin.workspace.describe") {
    return { path, ok: true, value: { plan: "fixture", seats: 3 } };
  }
  return { path: String(path), ok: false, error: { kind: "not-found", message: `No such tool: ${String(path)}` } };
};

const jsonResult = (payload: unknown) => wire(mcpPayload(payload));

const makeExecutorMcpServer = (state: FixtureState): McpServer => {
  const server = new McpServer(
    { name: "Executor", version: "0.1.0" },
    {
      capabilities: {
        tools: { listChanged: true },
        resources: { subscribe: false, listChanged: true },
        extensions: {
          "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] },
          "io.modelcontextprotocol/skills": { directoryRead: true },
        },
      } as never,
    },
  );

  server.server.setRequestHandler("tools/list", async () => wire({ tools: [...metaTools] }));
  server.server.setRequestHandler("resources/list", async () => wire({ resources: [...resources] }));
  server.server.setRequestHandler("resources/templates/list", async () => wire({ resourceTemplates: [] }));
  server.server.setRequestHandler("resources/read", async (request) => wire({
    contents: [{
      uri: request.params.uri,
      mimeType: request.params.uri.startsWith("skill://") ? "text/markdown" : "application/json",
      text: request.params.uri.startsWith("skill://") ? "# Notes review\n" : JSON.stringify({ uri: request.params.uri }),
    }],
  }));

  server.server.setRequestHandler("tools/call", async (request) => {
    const params = request.params as { name?: unknown; arguments?: Record<string, unknown> };
    const args = params.arguments ?? {};
    if (params.name === "search") {
      const offset = typeof args.offset === "number" ? args.offset : 0;
      const limit = typeof args.limit === "number" ? args.limit : 2;
      const items = catalog.slice(offset, offset + limit).map((entry) => ({
        path: entry.path,
        description: entry.description,
        input: entry.inputType,
      }));
      const end = offset + limit;
      return jsonResult({
        items,
        namespaces: [],
        remaining: Math.max(0, catalog.length - end),
        next: end < catalog.length ? { offset: end, limit } : null,
      });
    }
    if (params.name === "describe") {
      const paths = Array.isArray(args.paths) ? args.paths.map(String) : [];
      const items: unknown[] = [];
      const missing: unknown[] = [];
      for (const path of paths) {
        const entry = catalog.find((candidate) => candidate.path === path);
        if (entry === undefined) missing.push({ path, matches: catalog.map((candidate) => candidate.path) });
        else items.push({ path, description: entry.description, signature: signatureOf(entry) });
      }
      return jsonResult({ items, namespaces: [], missing });
    }
    if (params.name === "call") {
      state.callLog.push(args);
      const calls = Array.isArray(args.calls) ? args.calls : [args.calls];
      const first = calls[0];
      const firstPath = typeof first === "object" && first !== null && "path" in first ? first.path : undefined;
      const firstInput = typeof first === "object" && first !== null && "input" in first ? first.input : undefined;
      if (firstPath === "tools.notes.create" && typeof firstInput === "object" && firstInput !== null && "text" in firstInput && firstInput.text === "ask") {
        return jsonResult(approvalPending(state, "call", firstInput, firstPath));
      }
      const outcomes = calls.map((entry) => {
        const record = typeof entry === "object" && entry !== null ? entry as Record<string, unknown> : {};
        return callOne(state, record.path, record.input);
      });
      return jsonResult(completed(outcomes));
    }
    if (params.name === "execute") {
      state.executeLog.push(args);
      const code = typeof args.code === "string" ? args.code : "";
      if (code.includes("pause")) return jsonResult(approvalPending(state, "execute", args));
      return jsonResult(completed({ echoed: code }));
    }
    if (params.name === "resume") {
      state.resumeLog.push(args);
      const requestId = typeof args.requestId === "string" ? args.requestId : "";
      const pending = state.pending.get(requestId);
      if (pending === undefined) {
        return jsonResult({ status: "unavailable", requestId, reason: "not-found", message: "unknown request", pending: [] });
      }
      state.pending.delete(requestId);
      const response = typeof args.response === "object" && args.response !== null ? args.response as Record<string, unknown> : {};
      if (response.action !== "accept") {
        return jsonResult({
          status: "completed",
          execution: { ok: false, error: { kind: "interrupted", message: "The user did not approve" }, logs: [], toolCalls: [] },
          unavailableApps: [],
        });
      }
      if (pending.kind === "call") {
        return jsonResult(completed([{ path: pending.path, ok: true, value: { id: "n-approved", text: "ask" } }]));
      }
      return jsonResult(completed({ resumed: true }));
    }
    return wire({ isError: true, content: [{ type: "text" as const, text: `unknown Executor meta-tool ${String(params.name)}` }] });
  });
  return server;
};

const closeNodeServer = (server: NodeHttpServer) =>
  new Promise<void>((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });

const webHeaders = (request: IncomingMessage): Headers => {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers.set(name, value);
    else if (Array.isArray(value)) headers.set(name, value.join(", "));
  }
  return headers;
};

const readBody = (request: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });

const writeWebResponse = async (response: ServerResponse, web: Response): Promise<void> => {
  response.statusCode = web.status;
  web.headers.forEach((value, name) => response.setHeader(name, value));
  response.end(Buffer.from(await web.arrayBuffer()));
};

export const startExecutorFixture = async (): Promise<RunningExecutorFixture> => {
  const transcript = await Effect.runPromise(makeTranscriptRecorder);
  const state: FixtureState = { callLog: [], resumeLog: [], executeLog: [], pending: new Map(), nextRequest: 0 };
  const handler = createMcpHandler(() => makeExecutorMcpServer(state), { legacy: "reject", responseMode: "json" });
  const server = createServer((request, response) => {
    void (async () => {
      const host = request.headers.host ?? "127.0.0.1";
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : await readBody(request);
      if (body !== undefined && body.length > 0) {
        await Effect.runPromise(recordJsonRpc(transcript, "in", JSON.parse(body.toString("utf8"))));
      }
      const webRequest = new Request(`http://${host}${request.url ?? "/"}`, {
        method: request.method ?? "GET",
        headers: webHeaders(request),
        ...(body === undefined ? {} : { body: new Uint8Array(body) }),
      });
      const webResponse = await handler.fetch(webRequest);
      const copy = webResponse.clone();
      const text = await copy.text();
      if (text.length > 0) {
        try {
          await Effect.runPromise(recordJsonRpc(transcript, "out", JSON.parse(text)));
        } catch {
          // Notifications and discovery probes can produce empty or non-JSON frames; they are not part of assertions.
        }
      }
      await writeWebResponse(response, webResponse);
    })().catch((error: unknown) => {
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: async () => {
          await handler.close();
          await closeNodeServer(server);
        },
        transcript,
        get callLog() {
          return [...state.callLog];
        },
        get resumeLog() {
          return [...state.resumeLog];
        },
        get executeLog() {
          return [...state.executeLog];
        },
      });
    });
  });
};
