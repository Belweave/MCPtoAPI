import { Server as LegacyServer } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  CompleteRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { Effect } from "effect";
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import {
  expectedSnapshot,
  fixturePrompts,
  fixtureResources,
  fixtureResourceTemplates,
  fixtureTools,
  legacyCapabilities,
  reportHtml,
  skillChecklist,
  skillMarkdown,
  type FixtureSpec,
} from "./fixture-data.ts";
import { nodeRequestToWeb, readBody, writeWebResponse } from "./http.ts";
import type { TranscriptRecorder } from "./transcript.ts";

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const resourceContents = (uri: string) => {
  if (uri === "fixture://notes/welcome") return [{ uri, mimeType: "text/plain", text: "welcome to the fixture" }];
  if (uri === "ui://fixture/report") return [{ uri, mimeType: "text/html;profile=mcp-app", text: reportHtml }];
  if (uri === "skill://fixture-review/SKILL.md") return [{ uri, mimeType: "text/markdown", text: skillMarkdown }];
  if (uri === "skill://fixture-review/references/checklist.md") return [{ uri, mimeType: "text/markdown", text: skillChecklist }];
  if (uri.startsWith("fixture://files/")) return [{ uri, mimeType: "text/plain", text: `fixture contents for ${uri.slice(16)}` }];
  return undefined;
};

const toolPages = (cursor: unknown) => {
  const start = typeof cursor === "string" && cursor.startsWith("tools:") ? Number(cursor.slice(6)) : 0;
  const tools = fixtureTools.slice(start, start + 3);
  const end = start + 3;
  return { tools, nextCursor: end < fixtureTools.length ? `tools:${end}` : undefined };
};

export const makeLegacyServer = (spec: FixtureSpec): LegacyServer => {
  const expected = expectedSnapshot(spec);
  const server = new LegacyServer(
    { name: expected.server.name, version: expected.server.version },
    { capabilities: legacyCapabilities },
  );

  if (spec.revision === "2024-11-05") {
    const mutable = server as unknown as {
      _oninitialize: (request: { params: { capabilities: unknown; clientInfo: unknown } }) => Promise<unknown>;
      _clientCapabilities: unknown;
      _clientVersion: unknown;
    };
    mutable._oninitialize = async (request) => {
      mutable._clientCapabilities = request.params.capabilities;
      mutable._clientVersion = request.params.clientInfo;
      return {
        protocolVersion: "2024-11-05",
        capabilities: legacyCapabilities,
        serverInfo: { name: expected.server.name, version: expected.server.version },
      };
    };
  }

  server.setRequestHandler(ListToolsRequestSchema, async (request) => {
    const listed = toolPages(request.params?.cursor);
    return { tools: [...listed.tools], ...(listed.nextCursor === undefined ? {} : { nextCursor: listed.nextCursor }) };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = asRecord(request.params.arguments);
    if (request.params.name === "read_file") {
      const path = typeof args.path === "string" ? args.path : "missing";
      const structuredContent = { path, text: `fixture contents for ${path}` };
      return { content: [{ type: "text", text: structuredContent.text }], structuredContent };
    }
    if (request.params.name === "write_file") {
      if (args.path === "bad") return { isError: true, content: [{ type: "text", text: "bad fixture path" }] };
      return { content: [{ type: "text", text: `wrote ${String(args.path)}` }] };
    }
    if (request.params.name === "media_bundle") {
      return {
        content: [
          { type: "image", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", mimeType: "image/png" },
          { type: "audio", data: "UklGRjIAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQ4AAAAA", mimeType: "audio/wav" },
        ],
        structuredContent: { alt: "fixture media" },
      };
    }
    if (request.params.name === "confirm_action") {
      try {
        const answer = await server.elicitInput({
          mode: "form",
          message: `Confirm ${String(args.action ?? "the action")}?`,
          requestedSchema: {
            type: "object",
            properties: { confirm: { type: "boolean" } },
            required: ["confirm"],
          },
        });
        if (answer.action === "accept" && answer.content?.confirm === true) {
          return { content: [{ type: "text", text: `confirmed ${String(args.action ?? "action")}` }] };
        }
        return { isError: true, content: [{ type: "text", text: "confirmation declined" }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] };
      }
    }
    if (request.params.name === "ui_report") return { content: [{ type: "text", text: "fixture report ready" }] };
    if (request.params.name === "long_running") return { content: [{ type: "text", text: "legacy fixture has no tasks extension" }] };
    return { isError: true, content: [{ type: "text", text: `unknown fixture tool ${request.params.name}` }] };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [...fixtureResources] }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: [...fixtureResourceTemplates] }));
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const contents = resourceContents(request.params.uri);
    if (contents === undefined) throw new Error(`Unknown fixture resource: ${request.params.uri}`);
    return { contents };
  });
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: [...fixturePrompts] }));
  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    if (request.params.name !== "review_diff") throw new Error(`Unknown fixture prompt: ${request.params.name}`);
    return {
      description: "Review a diff with the fixture checklist.",
      messages: [
        {
          role: "user" as const,
          content: { type: "text" as const, text: `Review this diff with the fixture checklist:\n\n${request.params.arguments?.diff ?? ""}` },
        },
      ],
    };
  });
  server.setRequestHandler(CompleteRequestSchema, async (request) => {
    const value = typeof request.params.argument.value === "string" ? request.params.argument.value : "";
    const values = ["fixture", "fixture-review", "fixture-file"].filter((item) => item.startsWith(value));
    return { completion: { values, total: values.length, hasMore: false } };
  });
  return server;
};

const instrumentTransport = (transport: object, transcript: TranscriptRecorder): void => {
  const mutable = transport as {
    send: (...args: readonly unknown[]) => Promise<void>;
    onmessage?: (message: unknown, extra?: unknown) => void;
  };
  const originalSend = mutable.send.bind(transport);
  mutable.send = async (message: unknown, options?: unknown) => {
    await Effect.runPromise(transcript.record("out", message));
    return originalSend(message, options);
  };
  let inner: ((message: unknown, extra?: unknown) => void) | undefined;
  Object.defineProperty(transport, "onmessage", {
    configurable: true,
    enumerable: true,
    get: () => inner,
    set: (handler: ((message: unknown, extra?: unknown) => void) | undefined) => {
      inner = (message, extra) => {
        void Effect.runPromise(transcript.record("in", message)).then(() => handler?.(message, extra));
      };
    },
  });
};

export interface Legacy2025Handler {
  readonly handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  readonly close: () => Promise<void>;
}

export const legacy2025RequestHandler = (spec: FixtureSpec, transcript: TranscriptRecorder): Legacy2025Handler => {
  const sessions = new Map<string, { transport: WebStandardStreamableHTTPServerTransport; server: LegacyServer }>();
  const closeSession = (sessionId: string) => {
    const session = sessions.get(sessionId);
    sessions.delete(sessionId);
    if (session !== undefined) void session.server.close().catch(() => undefined);
  };
  const handleWeb = async (
    transport: WebStandardStreamableHTTPServerTransport,
    req: IncomingMessage,
    res: ServerResponse,
  ) => {
    const { request } = await nodeRequestToWeb(req, "http://127.0.0.1");
    const response = await transport.handleRequest(request);
    await writeWebResponse(response, res);
  };
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const sessionHeader = req.headers["mcp-session-id"];
    const sessionId = Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader;
    if (req.method === "POST") {
      if (sessionId !== undefined) {
        const session = sessions.get(sessionId);
        if (session === undefined) {
          res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "unknown session" }));
          return;
        }
        await handleWeb(session.transport, req, res);
        return;
      }
      let transport!: WebStandardStreamableHTTPServerTransport;
      transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => `fixture-session-${randomUUID()}`,
        enableJsonResponse: true,
        onsessioninitialized: (id) => {
          sessions.set(id, { transport, server });
          transport.onclose = () => closeSession(id);
        },
        onsessionclosed: closeSession,
      });
      const server = makeLegacyServer(spec);
      instrumentTransport(transport, transcript);
      await server.connect(transport);
      await handleWeb(transport, req, res);
      return;
    }
    if ((req.method === "GET" || req.method === "DELETE") && sessionId !== undefined) {
      const session = sessions.get(sessionId);
      if (session === undefined) {
        res.writeHead(404).end();
        return;
      }
      await handleWeb(session.transport, req, res);
      return;
    }
    res.writeHead(405).end();
  };
  return {
    handle,
    close: async () => {
      await Promise.all([...sessions.values()].map((session) => session.server.close().catch(() => undefined)));
      sessions.clear();
    },
  };
};

export interface Sse2024Handler {
  readonly handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  readonly close: () => Promise<void>;
}

export const sse2024RequestHandler = (spec: FixtureSpec, transcript: TranscriptRecorder): Sse2024Handler => {
  const sessions = new Map<string, { transport: SSEServerTransport; server: LegacyServer }>();
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (req.method === "GET" && (path === "/sse" || path === "/")) {
      const transport = new SSEServerTransport("/messages", res);
      const server = makeLegacyServer(spec);
      instrumentTransport(transport, transcript);
      sessions.set(transport.sessionId, { transport, server });
      transport.onclose = () => {
        sessions.delete(transport.sessionId);
      };
      await server.connect(transport);
      return;
    }
    if (req.method === "POST" && path === "/messages") {
      const sessionId = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("sessionId") ?? "";
      const session = sessions.get(sessionId);
      if (session === undefined) {
        res.writeHead(404).end();
        return;
      }
      const bodyText = await readBody(req);
      await session.transport.handlePostMessage(req, res, JSON.parse(bodyText) as unknown);
      return;
    }
    res.writeHead(405).end();
  };
  return {
    handle,
    close: async () => {
      await Promise.all([...sessions.values()].map((session) => session.server.close().catch(() => undefined)));
      sessions.clear();
    },
  };
};
