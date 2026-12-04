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
import { CreateMessageRequestSchema, ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { jsonSchemaValidator as JsonSchemaValidatorLegacy } from "@modelcontextprotocol/sdk/validation/types.js";
import { Clock, Effect, Layer, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import { decodeServerSnapshot, type ProtocolVersion, type ServerSnapshot } from "@mcptoapi/ir";
import {
  AuthRequired,
  continuationUnavailableMessage,
  type ConnectorError,
  type Continuation,
  type JsonObject,
  McpUpstream,
  type Outcome,
  type TaskMethod,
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
  readonly request: (request: unknown, resultSchema?: unknown, options?: unknown) => Promise<unknown>;
  readonly setRequestHandler?: (method: string, handler: (request: never) => unknown) => void;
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


const taskResultMarker = "x-mcptoapi-task-result-type";

/** SDK 2.4 recognizes input_required but not the io.modelcontextprotocol/tasks terminal result yet. */
const preserveTaskResults = (fetcher: FetchLike): FetchLike => async (url, init) => {
  const response = await fetcher(url, init);
  if (!(response.headers.get("content-type") ?? "").includes("application/json")) return response;
  try {
    const body = await response.clone().json() as unknown;
    if (!Predicate.isObject(body) || !Predicate.isObject(body.result) || body.result.resultType !== "task") return response;
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    const transformed = {
      ...body,
      result: { ...body.result, resultType: "complete", content: [], [taskResultMarker]: "task" },
    };
    return new Response(JSON.stringify(transformed), { status: response.status, statusText: response.statusText, headers });
  } catch {
    return response;
  }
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
        capabilities: {
          elicitation: { form: {} },
          sampling: {},
          extensions: { "io.modelcontextprotocol/tasks": {} },
        },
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
      fetch: observeAuthChallenge(preserveTaskResults(fetcher), challenge),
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
    const client = new ClientLegacy(
      { name: "mcptoapi", version: "0.0.0" },
      { capabilities: { elicitation: { form: {} }, sampling: {} }, jsonSchemaValidator: passthroughValidator },
    );
    let negotiated: string | undefined;
    const sseRequestInit = requestInit(target);
    const transport = new SSEClientTransport(new URL(target.url), {
      ...(sseRequestInit !== undefined ? { requestInit: sseRequestInit } : {}),
      fetch: observeAuthChallenge(preserveTaskResults(fetcher), challenge),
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


/** Loose result validation for extension methods. The connector must not rewrite extension payloads. */
const losslessResultSchema = {
  "~standard": {
    version: 1,
    vendor: "mcptoapi",
    validate: (value: unknown) => ({ value }),
  },
} as const;

interface CapturedServerRequest {
  readonly key: string;
  readonly method: string;
  readonly params: unknown;
  readonly respond: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

const captureServerRequests = () => {
  const queued: Array<CapturedServerRequest> = [];
  let waiting: ((request: CapturedServerRequest) => void) | undefined;
  return {
    handler: (request: { readonly id?: unknown; readonly method?: unknown; readonly params?: unknown }) =>
      new Promise((respond, reject) => {
        const captured: CapturedServerRequest = {
          key: typeof request.id === "string" || typeof request.id === "number" ? String(request.id) : "request",
          method: typeof request.method === "string" ? request.method : "elicitation/create",
          params: request.params,
          respond,
          reject,
        };
        if (waiting !== undefined) {
          const resolve = waiting;
          waiting = undefined;
          resolve(captured);
        } else {
          queued.push(captured);
        }
      }),
    next: () =>
      new Promise<CapturedServerRequest>((resolve) => {
        const existing = queued.shift();
        if (existing !== undefined) resolve(existing);
        else waiting = resolve;
      }),
    drain: () => queued.splice(0, queued.length),
  };
};

type ServerRequestCapture = ReturnType<typeof captureServerRequests>;

interface HeldEntry {
  readonly targetUrl: string;
  readonly session: Session;
  readonly call: Promise<unknown>;
  readonly capture: ServerRequestCapture;
  pending: ReadonlyArray<CapturedServerRequest>;
  expiresAtMillis: number;
}

const heldTtlMs = 5 * 60 * 1000;

const inputRequestsOf = (pending: ReadonlyArray<CapturedServerRequest>): JsonObject =>
  Object.fromEntries(pending.map((request) => [request.key, { method: request.method, params: request.params }]));

const responseFor = (request: CapturedServerRequest, inputResponses: Readonly<Record<string, unknown>>): unknown => {
  const keyed = inputResponses[request.key];
  if (keyed !== undefined) return keyed;
  const generic = inputResponses.response;
  if (generic !== undefined) return generic;
  const values = Object.values(inputResponses);
  return values.length === 1 ? values[0] : undefined;
};

type CallRace =
  | { readonly kind: "result"; readonly result: unknown }
  | { readonly kind: "error"; readonly cause: unknown }
  | { readonly kind: "pending"; readonly pending: ReadonlyArray<CapturedServerRequest> };

const raceCall = (call: Promise<unknown>, capture: ServerRequestCapture): Promise<CallRace> =>
  Promise.race([
    call.then(
      (result): CallRace => ({ kind: "result", result }),
      (cause): CallRace => ({ kind: "error", cause }),
    ),
    capture.next().then((first): CallRace => ({ kind: "pending", pending: [first, ...capture.drain()] })),
  ]);

const closeSession = (session: Session) => Effect.promise(() => session.client.close()).pipe(Effect.ignore);

const invalidContinuation = new UpstreamError({ code: -32602, message: continuationUnavailableMessage });

const makeMcpUpstreamLive = (stdio: boolean) => Layer.effect(
  McpUpstream,
  Effect.gen(function* () {
    const fetcher = yield* FetchHttpClient.Fetch;
    const baseFetch: FetchLike = (url, init) => fetcher(url, init);
    const heldCalls = new Map<string, HeldEntry>();
    const open = <A>(
      target: UpstreamTarget,
      use: (session: Session) => Effect.Effect<A, ConnectorError>,
      options: { readonly discover: boolean } = { discover: false },
    ) => withSession(target, baseFetch, { ...options, stdio }, use);
    return McpUpstream.of({
      discover: (target) => open(target, (session) => discoverSnapshot(target, session), { discover: true }),
      callTool: (target, name, args, continuation?: Continuation) =>
        Effect.gen(function* () {
          const outcomeOf = (result: unknown): Outcome<JsonObject> => {
            if (isInputRequiredResult(result)) {
              return {
                _tag: "InputRequired",
                inputRequests: asRecord(result.inputRequests),
                requestState: result.requestState ?? "",
              };
            }
            const complete = asRecord(result);
            if (complete[taskResultMarker] === "task") {
              const { [taskResultMarker]: _marker, content: _content, ...rest } = complete;
              return { _tag: "Complete", result: { ...rest, resultType: "task" } };
            }
            return { _tag: "Complete", result: complete };
          };

          const answerHeld = (id: string, entry: HeldEntry, input: Continuation): Effect.Effect<Outcome<JsonObject>, ConnectorError> =>
            Effect.gen(function* () {
              const now = yield* Clock.currentTimeMillis;
              if (now >= entry.expiresAtMillis) {
                heldCalls.delete(id);
                for (const request of entry.pending) request.reject(new Error("held interaction expired"));
                yield* closeSession(entry.session);
                return yield* invalidContinuation;
              }
              for (const request of entry.pending) {
                const response = responseFor(request, input.inputResponses);
                if (response === undefined) {
                  return yield* new UpstreamError({ code: -32602, message: `inputResponses does not answer ${request.key}` });
                }
                request.respond(response);
              }
              entry.pending = [];
              const raced = yield* Effect.promise(() => raceCall(entry.call, entry.capture));
              if (raced.kind === "pending") {
                entry.pending = raced.pending;
                return { _tag: "InputRequired", inputRequests: inputRequestsOf(raced.pending), requestState: id } satisfies Outcome<JsonObject>;
              }
              heldCalls.delete(id);
              yield* closeSession(entry.session);
              if (raced.kind === "error") return yield* operationError(target, entry.session.challenge)(raced.cause);
              return outcomeOf(raced.result);
            });

          if (continuation !== undefined) {
            const held = heldCalls.get(continuation.requestState);
            if (held !== undefined) {
              if (held.targetUrl !== target.url) return yield* invalidContinuation;
              return yield* answerHeld(continuation.requestState, held, continuation);
            }
          }

          const session = yield* connectSession(target, baseFetch, { discover: false, stdio });
          if (session.protocolVersion !== "2026-07-28") {
            if (continuation !== undefined) {
              yield* closeSession(session);
              return yield* invalidContinuation;
            }
            const capture = captureServerRequests();
            if (session.transport === "sse") {
              session.client.setRequestHandler?.(ElicitRequestSchema as never, capture.handler as never);
              session.client.setRequestHandler?.(CreateMessageRequestSchema as never, capture.handler as never);
            } else {
              session.client.setRequestHandler?.("elicitation/create", capture.handler as never);
              session.client.setRequestHandler?.("sampling/createMessage", capture.handler as never);
            }
            const call = session.client.callTool({ name, arguments: args }, undefined, undefined);
            const raced = yield* Effect.promise(() => raceCall(call, capture));
            if (raced.kind === "pending") {
              const id = `held_${crypto.randomUUID().replaceAll("-", "")}`;
              const now = yield* Clock.currentTimeMillis;
              const entry: HeldEntry = {
                targetUrl: target.url,
                session,
                call,
                capture,
                pending: raced.pending,
                expiresAtMillis: now + heldTtlMs,
              };
              heldCalls.set(id, entry);
              yield* Effect.sleep(heldTtlMs).pipe(
                Effect.flatMap(() =>
                  Effect.gen(function* () {
                    const current = heldCalls.get(id);
                    if (current !== entry) return;
                    heldCalls.delete(id);
                    for (const request of entry.pending) request.reject(new Error("held interaction expired"));
                    yield* closeSession(entry.session);
                  })
                ),
                Effect.forkDetach,
              );
              return { _tag: "InputRequired", inputRequests: inputRequestsOf(raced.pending), requestState: id } satisfies Outcome<JsonObject>;
            }
            yield* closeSession(session);
            if (raced.kind === "error") return yield* operationError(target, session.challenge)(raced.cause);
            return outcomeOf(raced.result);
          }

          const modern = Effect.tryPromise({
            try: () =>
              session.client.callTool(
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
          }).pipe(Effect.map(outcomeOf));
          return yield* modern.pipe(Effect.ensuring(closeSession(session)));
        }),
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
      task: (target, method: TaskMethod, params) =>
        open(target, (session) =>
          Effect.tryPromise({
            try: () => session.client.request({ method, params }, losslessResultSchema),
            catch: operationError(target, session.challenge),
          }).pipe(Effect.map((result) => {
            const record = asRecord(result);
            return session.protocolVersion === "2026-07-28" && !("resultType" in record)
              ? { ...record, resultType: "complete" }
              : record;
          }))
        ),
      cancelContinuation: (_target, requestState) =>
        Effect.gen(function* () {
          const entry = heldCalls.get(requestState);
          if (entry === undefined) return;
          heldCalls.delete(requestState);
          for (const request of entry.pending) request.reject(new Error("held interaction cancelled"));
          yield* closeSession(entry.session);
        }),
    });
  }),
);

/** Network-transport upstreams only. Hosted deployments use this layer; stdio is not available there. */
export const McpUpstreamLive = makeMcpUpstreamLive(false);

/** Self-host upstreams: everything in `McpUpstreamLive` plus the explicitly enabled stdio transport. */
export const McpUpstreamStdioLive = makeMcpUpstreamLive(true);
