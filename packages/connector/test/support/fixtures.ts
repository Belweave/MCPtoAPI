import { createServer, type IncomingMessage, type Server as NodeHttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  createMcpHandler,
  inputRequired,
  McpServer,
  ResourceTemplate,
  type McpHttpHandler,
  type StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import { Server as LegacyServer } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  CompleteRequestSchema,
  GetPromptRequestSchema,
  InitializeRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

export interface RunningFixture {
  readonly url: string;
  readonly close: () => Promise<void>;
}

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
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });

const writeWebResponse = async (response: ServerResponse, web: Response): Promise<void> => {
  response.statusCode = web.status;
  web.headers.forEach((value, name) => response.setHeader(name, value));
  response.end(Buffer.from(await web.arrayBuffer()));
};

export const serveWebHandler = (handler: McpHttpHandler): Promise<RunningFixture> => {
  const server = createServer((request, response) => {
    void (async () => {
      const host = request.headers.host ?? "127.0.0.1";
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : await readBody(request);
      const webRequest = new Request(`http://${host}${request.url ?? "/"}`, {
        method: request.method ?? "GET",
        headers: webHeaders(request),
        ...(body === undefined ? {} : { body: new Uint8Array(body) }),
      });
      await writeWebResponse(response, await handler.fetch(webRequest));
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
      });
    });
  });
};

const fixtureInputSchemaDocument = {
  type: "object",
  properties: {
    text: { type: "string", description: "Text to echo", "x-fixture": true },
  },
  required: ["text"],
  additionalProperties: false,
  "x-document-extension": { preserved: true },
} as const;

const standardSchema = <T>(document: Record<string, unknown>): StandardSchemaWithJSON<T, T> => ({
  "~standard": {
    version: 1,
    vendor: "mcptoapi-fixture",
    validate: (value) => ({ value: value as T }),
    jsonSchema: {
      input: () => document,
      output: () => document,
    },
  },
});

const textResult = (text: string) => ({
  content: [{ type: "text" as const, text }],
});

export const makeModernMcpServer = (): McpServer => {
  const server = new McpServer({ name: "fixture-2026", title: "Fixture 2026", version: "1.2.3" });
  server.registerTool(
    "echo",
    {
      title: "Echo",
      description: "Echo text",
      inputSchema: standardSchema<{ text: string }>(fixtureInputSchemaDocument),
      annotations: { readOnlyHint: true },
      _meta: { "fixture/origin": "modern" },
    },
    ({ text }) => textResult(`echo:${String(text)}`),
  );
  server.registerTool(
    "confirm",
    {
      description: "Ask for confirmation once",
      inputSchema: standardSchema<{ text: string }>(fixtureInputSchemaDocument),
    },
    ({ text }, ctx) => {
      const accepted = ctx.mcpReq.inputResponses?.confirm;
      if (typeof accepted === "object" && accepted !== null && "action" in accepted && accepted.action === "accept") {
        return textResult(`confirmed:${String(text)}`);
      }
      return inputRequired({
        requestState: "fixture-state-1",
        inputRequests: {
          confirm: inputRequired.elicit({
            message: "Confirm the echo",
            requestedSchema: {
              type: "object",
              properties: { accept: { type: "boolean" } },
              required: ["accept"],
            },
          }),
        },
      });
    },
  );
  server.registerResource(
    "readme",
    "fixture://readme",
    { title: "Readme", mimeType: "text/plain", _meta: { "fixture/resource": true } },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/plain", text: "fixture readme" }] }),
  );
  server.registerResource(
    "item",
    new ResourceTemplate("fixture://items/{id}", {
      list: undefined,
      complete: { id: (value) => [`${value}1`, `${value}2`] },
    }),
    { title: "Item", mimeType: "text/plain" },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/plain", text: `item ${uri.href}` }] }),
  );
  server.registerPrompt(
    "summarize",
    {
      title: "Summarize",
      description: "Summarize text",
      argsSchema: standardSchema<{ text: string }>({
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      }),
      _meta: { "fixture/prompt": true },
    },
    ({ text }) => ({
      messages: [{ role: "user" as const, content: { type: "text" as const, text: `Summarize: ${String(text)}` } }],
    }),
  );
  return server;
};

export const startModernFixture = (options: { readonly requireAuth?: boolean } = {}): Promise<RunningFixture> => {
  const inner = createMcpHandler(() => makeModernMcpServer());
  const handler: McpHttpHandler = options.requireAuth === true
    ? {
        ...inner,
        fetch: async (request, handlerOptions) => {
          if (request.headers.get("authorization") !== "Bearer fixture-token") {
            return new Response("unauthorized", {
              status: 401,
              headers: {
                "www-authenticate": `Bearer realm="fixture", resource_metadata="https://auth.example/.well-known/oauth-protected-resource"`,
              },
            });
          }
          return inner.fetch(request, handlerOptions);
        },
      }
    : inner;
  return serveWebHandler(handler);
};


const pagedTools = Array.from({ length: 130 }, (_, index) => ({
  name: `paged_${String(index).padStart(3, "0")}`,
  inputSchema: { type: "object" as const, properties: {}, additionalProperties: true },
  _meta: { ordinal: index },
}));

export const startPagedModernFixture = (): Promise<RunningFixture> =>
  serveWebHandler(
    createMcpHandler(() => {
      const server = new McpServer({ name: "fixture-paged", version: "1.0.0" }, { capabilities: { tools: {} } });
      server.server.setRequestHandler("tools/list", (request) => {
        const rawCursor = request.params?.cursor;
        const cursor = typeof rawCursor === "string" && rawCursor !== "" ? Number.parseInt(rawCursor, 10) : 0;
        const start = Number.isFinite(cursor) ? cursor : 0;
        const tools = pagedTools.slice(start, start + 1);
        const next = start + 1;
        return next < pagedTools.length ? { tools, nextCursor: String(next) } : { tools };
      });
      return server;
    }),
  );

export interface LegacyFixture extends RunningFixture {
  readonly ssePath: string;
}

const legacyTextTool = {
  name: "legacy_echo",
  description: "Echo through legacy SSE",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string", "x-legacy": true } },
    required: ["text"],
  },
  _meta: { "fixture/origin": "legacy-sse" },
} as const;

const makeLegacyServer = () => {
  const server = new LegacyServer(
    { name: "fixture-legacy", version: "0.9.0" },
    { capabilities: { tools: {}, resources: {}, prompts: {}, completions: {} } },
  );
  server.setRequestHandler(InitializeRequestSchema, () => ({
    protocolVersion: "2024-11-05",
    capabilities: { tools: {}, resources: {}, prompts: {}, completions: {} },
    serverInfo: { name: "fixture-legacy", version: "0.9.0" },
  }));
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [legacyTextTool] }));
  server.setRequestHandler(CallToolRequestSchema, (request) => {
    const text = typeof request.params.arguments?.text === "string" ? request.params.arguments.text : "";
    return { content: [{ type: "text", text: `legacy:${text}` }], isError: false };
  });
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: [{ uri: "fixture://legacy-readme", name: "legacy-readme", mimeType: "text/plain" }],
  }));
  server.setRequestHandler(ReadResourceRequestSchema, (request) => ({
    contents: [{ uri: request.params.uri, mimeType: "text/plain", text: "legacy resource" }],
  }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({ resourceTemplates: [] }));
  server.setRequestHandler(ListPromptsRequestSchema, () => ({
    prompts: [{ name: "legacy_prompt", arguments: [{ name: "text", required: true }] }],
  }));
  server.setRequestHandler(GetPromptRequestSchema, (request) => ({
    messages: [
      {
        role: "user",
        content: { type: "text", text: `Legacy prompt ${String(request.params.arguments?.text ?? "")}` },
      },
    ],
  }));
  server.setRequestHandler(CompleteRequestSchema, () => ({
    completion: { values: ["legacy-completion"], total: 1, hasMore: false },
  }));
  return server;
};

export const startLegacySseFixture = (): Promise<LegacyFixture> => {
  const sessions = new Map<string, { server: LegacyServer; transport: SSEServerTransport }>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
    if (request.method === "GET" && url.pathname === "/sse") {
      const legacy = makeLegacyServer();
      const transport = new SSEServerTransport("/messages", response);
      sessions.set(transport.sessionId, { server: legacy, transport });
      transport.onclose = () => sessions.delete(transport.sessionId);
      void legacy.connect(transport).catch(() => {
        sessions.delete(transport.sessionId);
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/messages") {
      const sessionId = url.searchParams.get("sessionId");
      const session = sessionId === null ? undefined : sessions.get(sessionId);
      if (session === undefined) {
        response.statusCode = 404;
        response.end("unknown session");
        return;
      }
      void session.transport.handlePostMessage(request, response);
      return;
    }
    response.statusCode = 404;
    response.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${address.port}`;
      resolve({
        url: base,
        ssePath: `${base}/sse`,
        close: async () => {
          await Promise.all([...sessions.values()].map(async (session) => {
            await session.server.close();
          }));
          sessions.clear();
          await closeNodeServer(server);
        },
      });
    });
  });
};
