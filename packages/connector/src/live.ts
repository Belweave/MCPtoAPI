/**
 * Live `McpUpstream` implementation (ADR-0004). The official SDKs are isolated here; callers see only the
 * contract's lossless JSON objects and tagged errors. Sessions are scoped to one operation, except that callers
 * may pin a snapshot revision to skip the modern negotiation probe on hot-path operations.
 */
import {
  Client as Client2026,
  isInputRequiredResult,
  SERVER_INFO_META_KEY,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Client as ClientLegacy } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { jsonSchemaValidator as JsonSchemaValidatorLegacy } from "@modelcontextprotocol/sdk/validation/types.js";
import { Effect, Layer, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import { decodeServerSnapshot, type ProtocolVersion, type ServerSnapshot } from "@mcptoapi/ir";
import {
  AuthRequired,
  type ConnectorError,
  type Continuation,
  type JsonObject,
  McpUpstream,
  type Outcome,
  ProtocolMismatch,
  type UpstreamTarget,
  UpstreamError,
  UpstreamUnreachable,
} from "./contract.ts";

/**
 * The connector records what the server sent; it never rejects a result against the server's own outputSchema
 * (the IR is lossless and gateway validation is advisory). This also keeps Ajv, which compiles schemas with `eval`,
 * off the Workers request path.
 */
const passthroughValidator: JsonSchemaValidatorLegacy = {
  getValidator: () => (input) => ({ valid: true, data: input as never, errorMessage: undefined }),
};

const passthroughResultSchema = {
  "~standard": {
    version: 1,
    vendor: "mcptoapi",
    validate: (value: unknown) => ({ value }),
  },
} as const;

type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;

interface SessionClient {
  readonly close: () => Promise<void>;
  readonly getNegotiatedProtocolVersion?: () => string | undefined;
  readonly getServerCapabilities?: () => unknown;
  readonly getServerVersion?: () => unknown;
  readonly getInstructions?: () => string | undefined;
  readonly getDiscoverResult?: () => unknown;
  readonly listTools: (params?: unknown, options?: unknown) => Promise<unknown>;
  readonly listResources: (params?: unknown, options?: unknown) => Promise<unknown>;
  readonly listResourceTemplates: (params?: unknown, options?: unknown) => Promise<unknown>;
  readonly listPrompts: (params?: unknown, options?: unknown) => Promise<unknown>;
  readonly callTool: (params: unknown, resultSchemaOrOptions?: unknown, options?: unknown) => Promise<unknown>;
  readonly readResource: (params: unknown, options?: unknown) => Promise<unknown>;
  readonly getPrompt: (params: unknown, options?: unknown) => Promise<unknown>;
  readonly complete: (params: unknown, options?: unknown) => Promise<unknown>;
}

interface Session {
  readonly client: SessionClient;
  readonly transport: "streamable-http" | "sse" | "stdio";
  readonly protocolVersion: ProtocolVersion;
  readonly challenge: { resourceMetadata?: string };
}

const protocolVersions: ReadonlyArray<ProtocolVersion> = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25", "2026-07-28"];

const isProtocolVersion = (value: string): value is ProtocolVersion => protocolVersions.includes(value as ProtocolVersion);

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const readResourceMetadata = (header: string | null): string | undefined => {
  if (header === null) return undefined;
  const match = /(?:^|,)\s*resource_metadata\s*=\s*"([^"]+)"/iu.exec(header);
  return match?.[1];
};

const observeAuthChallenge = (fetcher: FetchLike, challenge: { resourceMetadata?: string }): FetchLike =>
  async (url, init) => {
    const response = await fetcher(url, init);
    if (response.status === 401) {
      const resourceMetadata = readResourceMetadata(response.headers.get("www-authenticate"));
      if (resourceMetadata !== undefined) challenge.resourceMetadata = resourceMetadata;
    }
    return response;
  };

const errorFields = (cause: unknown): { code?: number; message: string; data?: unknown; status?: number } => {
  if (!Predicate.isObject(cause)) return { message: messageOf(cause) };
  const record = cause as Record<string, unknown>;
  const data = Predicate.isObject(record.data) ? (record.data as Record<string, unknown>) : undefined;
  const status = typeof data?.status === "number" ? data.status : undefined;
  return {
    ...(typeof record.code === "number" ? { code: record.code } : {}),
    message: typeof record.message === "string" ? record.message : messageOf(cause),
    ...(record.data !== undefined ? { data: record.data } : {}),
    ...(status !== undefined ? { status } : {}),
  };
};

const connectError = (target: UpstreamTarget, tried: ReadonlyArray<string>, challenge: { resourceMetadata?: string }) =>
  (cause: unknown): ConnectorError => {
    const fields = errorFields(cause);
    if (fields.status === 401 || /unauthorized|authentication required|requires authorization/iu.test(fields.message)) {
      return new AuthRequired({
        url: target.url,
        ...(challenge.resourceMetadata !== undefined ? { resourceMetadata: challenge.resourceMetadata } : {}),
      });
    }
    if (fields.code !== undefined && fields.status === undefined) {
      return new UpstreamError({
        code: fields.code,
        message: fields.message,
        ...(fields.data !== undefined ? { data: fields.data } : {}),
      });
    }
    if (fields.status !== undefined || /protocol|not implemented|method not found|unsupported/iu.test(fields.message)) {
      return new ProtocolMismatch({ url: target.url, tried: [...tried] });
    }
    return new UpstreamUnreachable({ url: target.url, reason: fields.message });
  };

const operationError = (target: UpstreamTarget, challenge: { resourceMetadata?: string }) =>
  (cause: unknown): ConnectorError => {
    const fields = errorFields(cause);
    if (fields.status === 401 || /unauthorized|authentication required/iu.test(fields.message)) {
      return new AuthRequired({
        url: target.url,
        ...(challenge.resourceMetadata !== undefined ? { resourceMetadata: challenge.resourceMetadata } : {}),
      });
    }
    if (fields.code !== undefined) {
      return new UpstreamError({
        code: fields.code,
        message: fields.message,
        ...(fields.data !== undefined ? { data: fields.data } : {}),
      });
    }
    return new UpstreamUnreachable({ url: target.url, reason: fields.message });
  };

const requestInit = (target: UpstreamTarget): RequestInit | undefined =>
  target.headers === undefined ? undefined : { headers: { ...target.headers } };

const asRecord = (value: unknown): JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value) ? (value as JsonObject) : {};

const listItems = (value: unknown, key: string): Array<unknown> => {
  const items = asRecord(value)[key];
  return Array.isArray(items) ? items : [];
};


const negotiatedVersion = (client: SessionClient): string | undefined => client.getNegotiatedProtocolVersion?.();

const listAll = async (
  method: (params?: unknown, options?: unknown) => Promise<unknown>,
  key: string,
): Promise<Array<unknown>> => {
  const items: Array<unknown> = [];
  let cursor: string | undefined;
  do {
    const page = await method(cursor === undefined ? undefined : { cursor }, { cacheMode: "bypass" });
    items.push(...listItems(page, key));
    const nextCursor = asRecord(page).nextCursor;
    cursor = typeof nextCursor === "string" ? nextCursor : undefined;
  } while (cursor !== undefined);
  return items;
};


const connectStreamable = (
  target: UpstreamTarget,
  fetcher: FetchLike,
  options: { readonly discover: boolean },
): Effect.Effect<Session, ConnectorError> =>
  Effect.gen(function* () {
    const challenge: { resourceMetadata?: string } = {};
    const pinned = target.protocolVersion;
    const modernPinned = pinned === "2026-07-28";
    const client = new Client2026(
      { name: "mcptoapi", version: "0.0.0" },
      {
        capabilities: { elicitation: { form: {} } },
        inputRequired: { autoFulfill: false },
        listMaxPages: Number.MAX_SAFE_INTEGER,
        ...(pinned === undefined
          ? { versionNegotiation: { mode: "auto" as const } }
          : modernPinned
            ? { versionNegotiation: { mode: { pin: "2026-07-28" } } }
            : { supportedProtocolVersions: [pinned] }),
      },
    );
    const streamableRequestInit = requestInit(target);
    const transport = new StreamableHTTPClientTransport(new URL(target.url), {
      ...(streamableRequestInit !== undefined ? { requestInit: streamableRequestInit } : {}),
      fetch: observeAuthChallenge(fetcher, challenge),
      reconnectionOptions: {
        maxReconnectionDelay: 1,
        initialReconnectionDelay: 1,
        reconnectionDelayGrowFactor: 1,
        maxRetries: 0,
      },
    });
    const connectOptions = !options.discover && modernPinned
      ? { prior: { kind: "modern" as const, discover: { supportedVersions: [pinned], capabilities: {} } } }
      : undefined;
    yield* Effect.tryPromise({
      try: () => client.connect(transport, connectOptions),
      catch: connectError(target, ["streamable-http"], challenge),
    });
    const version = negotiatedVersion(client as unknown as SessionClient) ?? pinned ?? "2025-11-25";
    if (!isProtocolVersion(version)) {
      return yield* new ProtocolMismatch({ url: target.url, tried: ["streamable-http"] });
    }
    return {
      client: client as unknown as SessionClient,
      transport: "streamable-http" as const,
      protocolVersion: version,
      challenge,
    };
  });

const connectStdio = (
  target: UpstreamTarget,
  options: { readonly discover: boolean },
): Effect.Effect<Session, ConnectorError> =>
  Effect.gen(function* () {
    const challenge: { resourceMetadata?: string } = {};
    const command = target.command;
    if (command === undefined || command.length === 0) {
      return yield* new ProtocolMismatch({ url: target.url, tried: ["stdio"] });
    }
    const pinned = target.protocolVersion;
    const modernPinned = pinned === "2026-07-28";
    const client = new Client2026(
      { name: "mcptoapi", version: "0.0.0" },
      {
        capabilities: { elicitation: { form: {} } },
        inputRequired: { autoFulfill: false },
        listMaxPages: Number.MAX_SAFE_INTEGER,
        ...(pinned === undefined
          ? { versionNegotiation: { mode: "auto" as const } }
          : modernPinned
            ? { versionNegotiation: { mode: { pin: "2026-07-28" } } }
            : { supportedProtocolVersions: [pinned] }),
      },
    );
    const stdio = yield* Effect.tryPromise({
      try: () => import("@modelcontextprotocol/client/stdio"),
      catch: connectError(target, ["stdio"], challenge),
    });
    const transport = new stdio.StdioClientTransport({
      command: command[0]!,
      args: command.slice(1),
      stderr: "ignore",
    });
    const connectOptions = !options.discover && modernPinned
      ? { prior: { kind: "modern" as const, discover: { supportedVersions: [pinned], capabilities: {} } } }
      : undefined;
    yield* Effect.tryPromise({
      try: () => client.connect(transport, connectOptions),
      catch: connectError(target, ["stdio"], challenge),
    });
    const version = negotiatedVersion(client as unknown as SessionClient) ?? pinned ?? "2025-11-25";
    if (!isProtocolVersion(version)) {
      return yield* new ProtocolMismatch({ url: target.url, tried: ["stdio"] });
    }
    return {
      client: client as unknown as SessionClient,
      transport: "stdio" as const,
      protocolVersion: version,
      challenge,
    };
  });

const connectSse = (target: UpstreamTarget, fetcher: FetchLike): Effect.Effect<Session, ConnectorError> =>
  Effect.gen(function* () {
    const challenge: { resourceMetadata?: string } = {};
    const client = new ClientLegacy({ name: "mcptoapi", version: "0.0.0" }, { capabilities: {}, jsonSchemaValidator: passthroughValidator });
    let negotiated: string | undefined;
    const sseRequestInit = requestInit(target);
    const transport = new SSEClientTransport(new URL(target.url), {
      ...(sseRequestInit !== undefined ? { requestInit: sseRequestInit } : {}),
      fetch: observeAuthChallenge(fetcher, challenge),
    });
    const setProtocolVersion = transport.setProtocolVersion.bind(transport);
    transport.setProtocolVersion = (version) => {
      negotiated = version;
      setProtocolVersion(version);
    };
    yield* Effect.tryPromise({
      try: () => client.connect(transport),
      catch: connectError(target, ["sse"], challenge),
    });
    const version = negotiated ?? target.protocolVersion ?? "2024-11-05";
    return {
      client: client as unknown as SessionClient,
      transport: "sse" as const,
      protocolVersion: isProtocolVersion(version) ? version : "2024-11-05",
      challenge,
    };
  });

const connectSession = (
  target: UpstreamTarget,
  fetcher: FetchLike,
  options: { readonly discover: boolean; readonly stdio: boolean },
): Effect.Effect<Session, ConnectorError> => {
  const transport = target.transport ?? "auto";
  if (transport === "stdio") {
    return options.stdio
      ? connectStdio(target, options)
      : Effect.fail(new ProtocolMismatch({ url: target.url, tried: ["stdio"] }));
  }
  if (transport === "sse") return connectSse(target, fetcher);
  const streamable = connectStreamable(target, fetcher, options);
  if (transport === "streamable-http") return streamable;
  return streamable.pipe(
    Effect.catch((error) => {
      if (error._tag === "AuthRequired") return Effect.fail(error);
      return connectSse(target, fetcher).pipe(
        Effect.mapError((sseError) =>
          sseError._tag === "AuthRequired" || error._tag === "UpstreamUnreachable" && sseError._tag === "UpstreamUnreachable"
            ? sseError
            : new ProtocolMismatch({ url: target.url, tried: ["streamable-http", "sse"] })
        ),
      );
    }),
  );
};

const withSession = <A>(
  target: UpstreamTarget,
  fetcher: FetchLike,
  options: { readonly discover: boolean; readonly stdio: boolean },
  use: (session: Session) => Effect.Effect<A, ConnectorError>,
): Effect.Effect<A, ConnectorError> =>
  Effect.scoped(
    Effect.acquireRelease(connectSession(target, fetcher, options), (session) =>
      Effect.promise(() => session.client.close()).pipe(Effect.ignore)
    ).pipe(Effect.flatMap(use)),
  );

const serverInfoFrom = (client: SessionClient): { name: string; version: string; title?: string; instructions?: string } => {
  const version = asRecord(client.getServerVersion?.());
  const discover = asRecord(client.getDiscoverResult?.());
  const meta = asRecord(discover._meta);
  const metaServer = asRecord(meta[SERVER_INFO_META_KEY]);
  const instructions = client.getInstructions?.() ?? (typeof discover.instructions === "string" ? discover.instructions : undefined);
  return {
    ...metaServer,
    ...version,
    name: typeof version.name === "string" ? version.name : typeof metaServer.name === "string" ? metaServer.name : "unknown",
    version: typeof version.version === "string" ? version.version : typeof metaServer.version === "string" ? metaServer.version : "unknown",
    ...(typeof version.title === "string"
      ? { title: version.title }
      : typeof metaServer.title === "string"
        ? { title: metaServer.title }
        : {}),
    ...(instructions !== undefined ? { instructions } : {}),
  };
};

const capabilitiesFrom = (value: unknown): ServerSnapshot["capabilities"] =>
  // Lossless (ADR-0002): every capability key the server sent, known or not, goes into the IR.
  ({ ...asRecord(value) }) as ServerSnapshot["capabilities"];

const decodeSnapshot = (target: UpstreamTarget, snapshot: unknown) =>
  decodeServerSnapshot(snapshot).pipe(
    Effect.mapError(
      (error) => new ProtocolMismatch({ url: target.url, tried: [`invalid snapshot: ${String(error.message)}`] }),
    ),
  );

const discoverSnapshot = (target: UpstreamTarget, session: Session): Effect.Effect<ServerSnapshot, ConnectorError> =>
  Effect.gen(function* () {
    const client = session.client;
    const call = <A>(operation: () => Promise<A>) =>
      Effect.tryPromise({ try: operation, catch: operationError(target, session.challenge) });
    const capabilities = capabilitiesFrom(client.getServerCapabilities?.() ?? asRecord(client.getDiscoverResult?.()).capabilities);
    const [tools, resources, templates, prompts] = yield* Effect.all([
      capabilities.tools === undefined
        ? Effect.succeed([])
        : call(() => listAll(client.listTools.bind(client), "tools")),
      capabilities.resources === undefined
        ? Effect.succeed([])
        : call(() => listAll(client.listResources.bind(client), "resources")),
      capabilities.resources === undefined
        ? Effect.succeed([])
        : call(() => listAll(client.listResourceTemplates.bind(client), "resourceTemplates")),
      capabilities.prompts === undefined
        ? Effect.succeed([])
        : call(() => listAll(client.listPrompts.bind(client), "prompts")),
    ]);
    const extensions = capabilities.extensions ?? {};
    const eventsExtension = asRecord(extensions["io.modelcontextprotocol/events"]);
    const events = Array.isArray(eventsExtension.events) ? eventsExtension.events : Array.isArray(eventsExtension.eventTypes) ? eventsExtension.eventTypes : [];
    return yield* decodeSnapshot(target, {
      ir: "mcptoapi.ir/v0",
      server: serverInfoFrom(client),
      protocolVersion: session.protocolVersion,
      capabilities,
      tools,
      resources,
      resourceTemplates: templates,
      prompts,
      events,
    });
  });

const makeMcpUpstreamLive = (stdio: boolean) =>
  Layer.effect(
    McpUpstream,
    Effect.gen(function* () {
      const fetcher = yield* FetchHttpClient.Fetch;
      const baseFetch: FetchLike = (url, init) => fetcher(url, init);
      const open = <A>(
        target: UpstreamTarget,
        use: (session: Session) => Effect.Effect<A, ConnectorError>,
        options: { readonly discover: boolean } = { discover: false },
      ) => withSession(target, baseFetch, { ...options, stdio }, use);
    return McpUpstream.of({
      discover: (target) => open(target, (session) => discoverSnapshot(target, session), { discover: true }),
      callTool: (target, name, args, continuation?: Continuation) =>
        open(target, (session) =>
          Effect.tryPromise({
            try: () =>
              session.transport === "sse"
                ? session.client.callTool(
                    {
                      name,
                      arguments: args,
                    },
                    undefined,
                    undefined,
                  )
                : session.client.callTool(
                    {
                      name,
                      arguments: args,
                      ...(continuation !== undefined
                        ? { requestState: continuation.requestState, inputResponses: continuation.inputResponses }
                        : {}),
                    },
                    { allowInputRequired: true },
                  ),
            catch: operationError(target, session.challenge),
          }).pipe(
            Effect.map((result): Outcome<JsonObject> => {
              if (isInputRequiredResult(result)) {
                return {
                  _tag: "InputRequired",
                  inputRequests: asRecord(result.inputRequests),
                  requestState: result.requestState ?? "",
                };
              }
              return { _tag: "Complete", result: asRecord(result) };
            }),
          )
        ),
      readResource: (target, uri) =>
        open(target, (session) =>
          Effect.tryPromise({
            try: () => session.client.readResource({ uri }, { cacheMode: "bypass" }),
            catch: operationError(target, session.challenge),
          }).pipe(Effect.map(asRecord))
        ),
      pollEvents: (target, cursor, args) =>
        open(target, (session) =>
          Effect.tryPromise({
            try: () => {
              const client = session.client as {
                readonly request?: (request: unknown, schema?: unknown, options?: unknown) => Promise<unknown>;
              };
              if (client.request === undefined) throw new Error("events/poll requires a modern MCP client");
              return client.request({ method: "events/poll", params: { cursor, arguments: args } }, passthroughResultSchema);
            },
            catch: operationError(target, session.challenge),
          }).pipe(Effect.map(asRecord))
        ),
      getPrompt: (target, name, args) =>
        open(target, (session) =>
          Effect.tryPromise({
            try: () => session.client.getPrompt({ name, arguments: args }),
            catch: operationError(target, session.challenge),
          }).pipe(Effect.map(asRecord))
        ),
      complete: (target, ref, argument) =>
        open(target, (session) =>
          Effect.tryPromise({
            try: () => session.client.complete({ ref, argument }),
            catch: operationError(target, session.challenge),
          }).pipe(Effect.map(asRecord))
        ),
    });
  }),
);

/** Network-transport upstreams only. Hosted deployments use this layer; stdio is not available there. */
export const McpUpstreamLive = makeMcpUpstreamLive(false);

/** Self-host upstreams: everything in `McpUpstreamLive` plus the explicitly enabled stdio transport. */
export const McpUpstreamStdioLive = makeMcpUpstreamLive(true);
