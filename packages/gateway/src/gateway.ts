/**
 * Effect HttpRouter data plane (ADR-0007). Routes are compiled from immutable snapshots and dispatched to
 * `McpUpstream`; the only services required are the ports in `ports.ts` plus the connector.
 */
import { Clock, Effect, Layer, Option, Predicate } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import type { ProblemDetails } from "effect/http/ProblemDetails";
import { continuationUnavailableMessage, McpUpstream, type ConnectorError, type Continuation, type JsonObject, type UpstreamTarget } from "@mcptoapi/connector";
import type { ServerSnapshot } from "@mcptoapi/ir";
import type { OpenApiDocument } from "@mcptoapi/surface-rest";
import type { RouteTableEntry } from "@mcptoapi/surface-kit";
import { makeCompileCache } from "./compile-cache.ts";
import {
  CompileFailure,
  ContinuationUnavailable,
  CredentialUnavailable,
  Forbidden,
  InvalidInput,
  MissingOrInvalidKey,
  RateLimited,
  InvalidContinuation,
  RouteNotFound,
  SamplingNotSupported,
  SnapshotMissing,
  ToolFailed,
  toProblem,
  UpstreamFailure,
  type GatewayError,
} from "./errors.ts";
import {
  ContinuationSealer,
  CredentialResolver,
  IdempotencyStore,
  KeyStore,
  ProjectStore,
  Model,
  RateLimiter,
  SnapshotStore,
  type Principal,
  type Project,
  type ProjectServer,
} from "./ports.ts";
import { makeValidatorCache } from "./validation.ts";

const compileCache = makeCompileCache();
const validatorFor = makeValidatorCache();
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

interface GatewayResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

const withHeaders = (response: GatewayResponse, headers: Readonly<Record<string, string>>): GatewayResponse => ({
  ...response,
  headers: { ...response.headers, ...headers },
});

const bytesResponse = (
  body: Uint8Array,
  contentType: string,
  status = 200,
  headers: Readonly<Record<string, string>> = {},
): GatewayResponse => ({ status, headers: { "content-type": contentType, ...headers }, body });

const jsonResponse = (value: unknown, status = 200, headers: Readonly<Record<string, string>> = {}): GatewayResponse =>
  bytesResponse(textEncoder.encode(JSON.stringify(value)), "application/json", status, headers);

const textResponse = (value: string, contentType = "text/plain; charset=utf-8", status = 200): GatewayResponse =>
  bytesResponse(textEncoder.encode(value), contentType, status);

const problemResponse = (error: GatewayError): GatewayResponse => {
  const problem: ProblemDetails = toProblem(error);
  const response = jsonResponse(problem, problem.status ?? 500, error._tag === "RateLimited" ? { "retry-after": "1" } : {});
  return { ...response, headers: { ...response.headers, "content-type": "application/problem+json" } };
};

const toServerResponse = (response: GatewayResponse) =>
  HttpServerResponse.uint8Array(response.body, { status: response.status, headers: response.headers });

const isRecord = (value: unknown): value is Record<string, unknown> => Predicate.isObject(value) && !Array.isArray(value);

const header = (headers: Readonly<Record<string, string | undefined>>, name: string): string | undefined => headers[name.toLowerCase()];

const splitPath = (path: string): Array<string> => path.split("/").filter((segment) => segment.length > 0);

const decodeSegment = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const templateParameters = (route: RouteTableEntry): ReadonlySet<string> => {
  const properties = route.inputSchema?.properties;
  if (!isRecord(properties)) return new Set();
  return new Set(
    Object.entries(properties)
      .filter(([, schema]) => isRecord(schema) && schema["x-mcptoapi-allowReserved"] === true)
      .map(([name]) => name),
  );
};

const matchRoute = (route: RouteTableEntry, method: string, path: string): Record<string, string> | undefined => {
  if (route.method !== method) return undefined;
  const expected = splitPath(route.path);
  const actual = splitPath(path);
  const reserved = templateParameters(route);
  const params: Record<string, string> = {};
  let index = 0;
  let consumedRest = false;
  for (; index < expected.length; index++) {
    const segment = expected[index]!;
    const parameter = /^\{([A-Za-z0-9_.]+)\}$/u.exec(segment)?.[1];
    if (parameter !== undefined) {
      if (reserved.has(parameter) && index === expected.length - 1) {
        if (actual.length <= index) return undefined;
        params[parameter] = decodeSegment(actual.slice(index).join("/"));
        consumedRest = true;
        index = expected.length;
        break;
      }
      const value = actual[index];
      if (value === undefined) return undefined;
      params[parameter] = decodeSegment(value);
      continue;
    }
    if (actual[index] !== segment) return undefined;
  }
  return consumedRest || (index === expected.length && actual.length === expected.length) ? params : undefined;
};

const globMatches = (pattern: string, value: string): boolean => {
  const source = pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join(".*");
  return new RegExp(`^${source}$`, "u").test(value);
};

const allowed = (principal: Principal, route: RouteTableEntry): boolean => {
  if (route.kind !== "tool" || principal.allow === undefined) return true;
  const name = `${route.server}/${route.name}`;
  return principal.allow.some((pattern) => globMatches(pattern, name));
};

const connectorFailure = (error: ConnectorError): UpstreamFailure | ContinuationUnavailable => {
  switch (error._tag) {
    case "UpstreamUnreachable":
      return new UpstreamFailure({ kind: "upstream-unreachable", message: error.reason });
    case "ProtocolMismatch":
      return new UpstreamFailure({ kind: "protocol-mismatch", message: `No supported MCP protocol at ${error.url}` });
    case "UpstreamError":
      if (error.message === continuationUnavailableMessage) {
        return new ContinuationUnavailable({ reason: error.message });
      }
      return new UpstreamFailure({ kind: "upstream-error", message: error.message });
    case "AuthRequired":
      return new UpstreamFailure({ kind: "upstream-auth-required", message: `The upstream rejected the configured credential for ${error.url}` });
  }
};

interface CompiledServer {
  readonly mounted: ProjectServer;
  readonly snapshot: ServerSnapshot;
  readonly routes: ReadonlyArray<RouteTableEntry>;
  readonly artifact: OpenApiDocument;
}

const compileOne = (
  snapshots: SnapshotStore["Service"],
  mounted: ProjectServer,
) =>
  Effect.gen(function* () {
    const snapshot = yield* snapshots.get(mounted.snapshotDigest);
    if (Option.isNone(snapshot)) return yield* new SnapshotMissing({ digest: mounted.snapshotDigest });
    const compiled = yield* compileCache.compile(mounted.snapshotDigest, mounted.slug, snapshot.value).pipe(
      Effect.mapError((error) => new CompileFailure({ message: error.message })),
    );
    return { mounted, snapshot: snapshot.value, routes: compiled.routes, artifact: compiled.artifact } satisfies CompiledServer;
  });

const mergeComponents = (target: Record<string, unknown>, source: Record<string, unknown>) => {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key];
    if (existing === undefined && isRecord(value)) {
      target[key] = { ...value };
    } else if (isRecord(existing) && isRecord(value)) {
      for (const [inner, innerValue] of Object.entries(value)) if (!(inner in existing)) existing[inner] = innerValue;
    }
  }
};

const mergeArtifacts = (servers: ReadonlyArray<CompiledServer>, origin: string): OpenApiDocument => {
  const first = servers[0]?.artifact;
  const paths: Record<string, unknown> = {};
  const components: Record<string, unknown> = {};
  const tags: Array<Record<string, unknown>> = [];
  const snapshots: Array<unknown> = [];
  for (const server of servers) {
    Object.assign(paths, server.artifact.paths);
    mergeComponents(components, server.artifact.components);
    tags.push(...server.artifact.tags);
    snapshots.push(...server.artifact["x-mcptoapi-project"].snapshots);
  }
  return {
    ...(first ?? {
      openapi: "3.1.0" as const,
      info: { title: "MCPtoAPI project", version: "0.0.0" },
      jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema" as const,
    }),
    paths: paths as OpenApiDocument["paths"],
    components: components as OpenApiDocument["components"],
    tags,
    "x-mcptoapi-project": { snapshots: snapshots as never },
    servers: [{ url: origin }],
  } as OpenApiDocument;
};

interface Resolution {
  readonly project: Project;
  readonly principal?: Principal;
  readonly path: string;
  readonly prefix: string;
  readonly origin: string;
}

const bearerToken = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  const match = /^Bearer\s+(.+)$/iu.exec(value.trim());
  return match?.[1];
};

const resolveProject = (
  requestUrl: URL,
  requestHeaders: Readonly<Record<string, string | undefined>>,
  method: string,
  keys: KeyStore["Service"],
  projects: ProjectStore["Service"],
) =>
  Effect.gen(function* () {
    let path = requestUrl.pathname;
    let prefix = "";
    let prefixSlug: string | undefined;
    const parts = splitPath(path);
    if (parts[0] === "p" && parts[1] !== undefined) {
      prefixSlug = decodeSegment(parts[1]);
      prefix = `/p/${parts[1]}`;
      path = `/${parts.slice(2).join("/")}`;
      if (path === "/") path = "/";
    }

    const host = header(requestHeaders, "host") ?? requestUrl.host;
    const hostParts = host.split(".")
    const hostSlug = hostParts.length > 1 ? hostParts[0] : undefined;
    const hostProject = hostSlug === undefined ? Option.none<Project>() : yield* projects.bySlug(hostSlug);
    const pathProject = prefixSlug === undefined ? Option.none<Project>() : yield* projects.bySlug(prefixSlug);
    const namedProject = Option.isSome(pathProject) ? pathProject : hostProject;

    const presented = bearerToken(header(requestHeaders, "authorization"));
    let principal: Principal | undefined;
    let keyProject: Project | undefined;
    if (presented !== undefined) {
      const verified = yield* keys.verify(presented);
      if (Option.isNone(verified)) return yield* new MissingOrInvalidKey({ reason: "The bearer key is unknown" });
      principal = verified.value;
      const project = yield* projects.byId(principal.projectId);
      if (Option.isNone(project)) return yield* new MissingOrInvalidKey({ reason: "The bearer key has no project" });
      keyProject = project.value;
    }

    const docsPath = path === "/openapi.json" || path === "/docs";
    if (principal === undefined) {
      if (!(docsPath && Option.isSome(namedProject) && namedProject.value.publicDocs)) {
        return yield* new MissingOrInvalidKey({ reason: "Authorization: Bearer <key> is required" });
      }
      return {
        project: namedProject.value,
        path,
        prefix,
        origin: requestUrl.origin,
      } satisfies Resolution;
    }

    if (prefixSlug !== undefined && Option.isNone(pathProject)) {
      return yield* new RouteNotFound({ method, path: `/p/${prefixSlug}` });
    }
    if (Option.isSome(namedProject) && namedProject.value.id !== keyProject!.id) {
      return yield* new Forbidden({
        reason: "project-mismatch",
        detail: "The URL names a different project than the API key",
      });
    }
    return {
      project: keyProject!,
      principal,
      path,
      prefix,
      origin: requestUrl.origin,
    } satisfies Resolution;
  });

const scalarValue = (value: string, schema: unknown): unknown => {
  if (!isRecord(schema)) return value;
  if (schema.type === "number" || schema.type === "integer") {
    const parsed = Number(value);
    return Number.isNaN(parsed) ? value : parsed;
  }
  if (schema.type === "boolean") return value === "true" ? true : value === "false" ? false : value;
  return value;
};

const invalidJson = (what: string) => new InvalidInput({ issues: [`${what} must be valid JSON`] });

const readQueryInput = (route: RouteTableEntry, url: URL, pathParams: Record<string, string>) => {
  const schema = route.inputSchema;
  if (schema === undefined) return Effect.succeed({} as JsonObject);
  const encoded = url.searchParams.get("input");
  if (encoded !== null) {
    try {
      const parsed: unknown = JSON.parse(encoded);
      if (!isRecord(parsed)) return Effect.fail(new InvalidInput({ issues: ["input query parameter must decode to an object"] }));
      return Effect.succeed(parsed as JsonObject);
    } catch {
      return Effect.fail(invalidJson("input query parameter"));
    }
  }
  const input: Record<string, unknown> = { ...pathParams };
  const properties = schema.properties;
  if (isRecord(properties)) {
    for (const [name, property] of Object.entries(properties)) {
      const value = url.searchParams.get(name);
      if (value !== null) input[name] = scalarValue(value, property);
    }
  }
  return Effect.succeed(input as JsonObject);
};

const continuationFrom = (body: Record<string, unknown>): { readonly input: Record<string, unknown>; readonly continuation?: Continuation } => {
  const reserved = new Set(["arguments", "inputResponses", "requestState"]);
  const restKeys = Object.keys(body).filter((key) => !reserved.has(key));
  const nested = isRecord(body.arguments) && restKeys.length === 0;
  const input: Record<string, unknown> = nested ? { ...body.arguments as Record<string, unknown> } : {};
  if (!nested) {
    for (const [key, value] of Object.entries(body)) {
      if (key !== "inputResponses" && key !== "requestState") input[key] = value;
    }
  }
  if (typeof body.requestState === "string" && isRecord(body.inputResponses)) {
    return {
      input,
      continuation: {
        requestState: body.requestState,
        inputResponses: body.inputResponses,
      },
    };
  }
  return { input };
};

const readBodyInput = (request: { readonly json: Effect.Effect<unknown, unknown> }) =>
  Effect.gen(function* () {
    const body = yield* request.json.pipe(Effect.mapError(() => invalidJson("request body")));
    if (!isRecord(body)) return yield* new InvalidInput({ issues: ["request body must be a JSON object"] });
    return continuationFrom(body);
  });

const validateInput = (route: RouteTableEntry, digest: string, input: unknown) => {
  if (route.inputSchema === undefined) return Effect.succeed(input);
  const validator = validatorFor(`${digest}#${route.kind}#${route.name}`, route.inputSchema);
  return validator.validate(input);
};

const base64Bytes = (data: string): Uint8Array => Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

const base64Encode = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const acceptTypes = (accept: string | undefined): Array<string> =>
  (accept ?? "").split(",").map((part) => part.split(";")[0]!.trim().toLowerCase()).filter((part) => part.length > 0);

const acceptsMime = (accept: string | undefined, mimeType: string): boolean => {
  const types = acceptTypes(accept);
  const [type] = mimeType.split("/");
  return types.includes(mimeType.toLowerCase()) || types.includes(`${type}/*`);
};

const acceptsPrefix = (accept: string | undefined, prefix: string): boolean =>
  acceptTypes(accept).some((type) => type === prefix || type.startsWith(prefix));

const contentBlocks = (result: Record<string, unknown>): Array<Record<string, unknown>> =>
  Array.isArray(result.content) ? result.content.filter(isRecord) : [];

const textOf = (blocks: ReadonlyArray<Record<string, unknown>>): string =>
  blocks.filter((block) => block.type === "text" && typeof block.text === "string").map((block) => block.text as string).join("");

const parsedToolJson = (result: Record<string, unknown>): unknown => {
  if ("structuredContent" in result) return result.structuredContent;
  const blocks = contentBlocks(result);
  const text = textOf(blocks);
  if (text.length > 0) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  if (blocks.length > 0) return blocks;
  return null;
};

const mapToolResult = (result: Record<string, unknown>, accept: string | undefined, envelope: boolean): GatewayResponse => {
  if (envelope) return jsonResponse(result);
  const blocks = contentBlocks(result);
  const media = blocks.find(
    (block) =>
      (block.type === "image" || block.type === "audio") &&
      typeof block.data === "string" &&
      typeof block.mimeType === "string" &&
      acceptsMime(accept, block.mimeType),
  );
  if (media !== undefined) {
    return bytesResponse(base64Bytes(media.data as string), media.mimeType as string);
  }
  if (acceptsPrefix(accept, "text/")) return textResponse(textOf(blocks));
  return jsonResponse(parsedToolJson(result));
};

const resourceContents = (result: Record<string, unknown>): Array<Record<string, unknown>> =>
  Array.isArray(result.contents) ? result.contents.filter(isRecord) : [];

const mapResourceResult = (result: Record<string, unknown>, accept: string | undefined, envelope: boolean): GatewayResponse => {
  if (envelope) return jsonResponse(result);
  const first = resourceContents(result)[0];
  if (first === undefined) return jsonResponse(null);
  const mimeType = typeof first.mimeType === "string" ? first.mimeType : "application/octet-stream";
  if (typeof first.blob === "string") {
    if (acceptsMime(accept, mimeType) || mimeType.startsWith("image/") || mimeType.startsWith("audio/")) {
      return bytesResponse(base64Bytes(first.blob), mimeType);
    }
    return jsonResponse({ blob: first.blob, mimeType });
  }
  const text = typeof first.text === "string" ? first.text : "";
  const explicitJson = acceptTypes(accept).includes("application/json");
  if (!explicitJson && (acceptsPrefix(accept, "text/") || mimeType.startsWith("text/") || accept === undefined || accept === "*/*")) {
    return textResponse(text, mimeType.startsWith("text/") ? mimeType : "text/plain; charset=utf-8");
  }
  try {
    return jsonResponse(JSON.parse(text) as unknown);
  } catch {
    return jsonResponse(text);
  }
};

const resultHeaders = (result: Record<string, unknown>, url: URL): Record<string, string> => {
  const headers: Record<string, string> = {};
  if (typeof result.ttlMs === "number" && result.ttlMs >= 0) {
    // Every result is served to a bearer key, so it stays out of shared caches even when the upstream says "public".
    headers["cache-control"] = `private, max-age=${Math.floor(result.ttlMs / 1000)}`;
  }
  if (typeof result.nextCursor === "string") {
    const next = new URL(url.toString());
    next.searchParams.set("cursor", result.nextCursor);
    headers.link = `<${next.toString()}>; rel="next"`;
  }
  return headers;
};

const sseResponse = (response: GatewayResponse): GatewayResponse => {
  const bodyText = textDecoder.decode(response.body);
  let payload: unknown = bodyText;
  if ((response.headers["content-type"] ?? "").startsWith("application/json")) {
    try {
      payload = JSON.parse(bodyText) as unknown;
    } catch {
      payload = bodyText;
    }
  } else if (!(response.headers["content-type"] ?? "").startsWith("text/")) {
    payload = { encoding: "base64", data: base64Encode(response.body) };
  }
  const data = JSON.stringify({ status: "complete", result: payload });
  return bytesResponse(textEncoder.encode(`event: result\ndata: ${data}\n\n`), "text/event-stream", 200, {
    "cache-control": "no-cache",
  });
};

const expandTemplate = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\+?)([A-Za-z0-9_.]+)\}/gu, (_whole, _plus: string, name: string) => values[name] ?? "");

const acceptWithoutEventStream = (accept: string | undefined): string | undefined => {
  if (accept === undefined) return undefined;
  const types = accept.split(",").map((part) => part.trim()).filter((part) => part.split(";")[0]!.trim().toLowerCase() !== "text/event-stream");
  return types.length > 0 ? types.join(", ") : undefined;
};

interface ContinuationPayload {
  readonly requestState: string;
  readonly route: { readonly server: string; readonly name: string; readonly input: JsonObject };
  readonly keyId: string;
  readonly exp: number;
}

const continuationTtlMs = 10 * 60 * 1000;
const taskHandleDefaultTtlMs = 24 * 60 * 60 * 1000;
const taskHandleMaxTtlMs = 7 * 24 * 60 * 60 * 1000;

/** A task handle is sealed like a continuation, so only the key that started the task can poll, update or cancel it. */
interface TaskPayload {
  readonly kind: "task";
  readonly taskId: string;
  readonly route: { readonly server: string; readonly name: string };
  readonly keyId: string;
  readonly exp: number;
}

const taskPayload = (value: unknown): TaskPayload | undefined => {
  if (!isRecord(value) || value.kind !== "task" || typeof value.taskId !== "string" || typeof value.keyId !== "string") return undefined;
  if (typeof value.exp !== "number" || !isRecord(value.route)) return undefined;
  if (typeof value.route.server !== "string" || typeof value.route.name !== "string") return undefined;
  return { kind: "task", taskId: value.taskId, route: { server: value.route.server, name: value.route.name }, keyId: value.keyId, exp: value.exp };
};

/** The key allowlist and the tool's code-mode guard, checked on every route that reaches a tool. */
const authorizeTool = (principal: Principal, compiled: CompiledServer, route: RouteTableEntry) =>
  Effect.gen(function* () {
    if (!allowed(principal, route)) {
      return yield* new Forbidden({ reason: "tool-not-allowed", detail: `${route.server}/${route.name} is not allowed for this key` });
    }
    const tool = route.kind === "tool" ? compiled.snapshot.tools.find((candidate) => candidate.name === route.name) : undefined;
    const requiredScope = tool?.["x-mcptoapi-guard"];
    if (typeof requiredScope === "string" && !(principal.scopes ?? []).includes(requiredScope)) {
      return yield* new Forbidden({ reason: "missing-scope", detail: `${route.server}/${route.name} requires the ${requiredScope} scope` });
    }
  });

const invalidContinuation = (reason: string) => new InvalidContinuation({ reason });

const continuationPayload = (value: unknown): ContinuationPayload | undefined => {
  if (!isRecord(value) || typeof value.requestState !== "string" || typeof value.keyId !== "string" || typeof value.exp !== "number") return undefined;
  if (!isRecord(value.route) || typeof value.route.server !== "string" || typeof value.route.name !== "string" || !isRecord(value.route.input)) return undefined;
  return {
    requestState: value.requestState,
    route: { server: value.route.server, name: value.route.name, input: value.route.input as JsonObject },
    keyId: value.keyId,
    exp: value.exp,
  };
};

const openSealed = (sealer: ContinuationSealer["Service"], orgId: string, projectId: string, token: string) =>
  sealer.open(orgId, projectId, token).pipe(
    Effect.mapError(() => invalidContinuation("The continuation token is invalid or expired")),
  );

const openSealedTask = (
  sealer: ContinuationSealer["Service"],
  orgId: string,
  projectId: string,
  principal: Principal,
  token: string,
) =>
  Effect.gen(function* () {
    const payload = taskPayload(yield* openSealed(sealer, orgId, projectId, token));
    if (payload === undefined) return yield* invalidContinuation("The task handle is malformed");
    if (payload.keyId !== principal.keyId) return yield* invalidContinuation("The task belongs to another API key");
    const now = yield* Clock.currentTimeMillis;
    if (now >= payload.exp) return yield* invalidContinuation("The task handle is invalid or expired");
    return payload;
  });

const openSealedContinuation = (
  sealer: ContinuationSealer["Service"],
  orgId: string,
  projectId: string,
  principal: Principal,
  token: string,
) =>
  Effect.gen(function* () {
    const payload = continuationPayload(yield* openSealed(sealer, orgId, projectId, token));
    if (payload === undefined) return yield* invalidContinuation("The continuation payload is malformed");
    if (payload.keyId !== principal.keyId) return yield* invalidContinuation("The continuation belongs to another API key");
    const now = yield* Clock.currentTimeMillis;
    if (now >= payload.exp) return yield* invalidContinuation("The continuation token is invalid or expired");
    return payload;
  });

const targetFor = (
  credentials: CredentialResolver["Service"],
  project: Project,
  principal: Principal,
  compiled: CompiledServer,
) =>
  credentials.headersFor(project, compiled.mounted, principal).pipe(
    Effect.mapError((missing) => new CredentialUnavailable({ connectUrl: missing.connectUrl })),
    Effect.map((credentialHeaders): UpstreamTarget => ({
      ...compiled.mounted.target,
      protocolVersion: compiled.snapshot.protocolVersion,
      headers: { ...compiled.mounted.target.headers, ...credentialHeaders },
    })),
  );

interface ExecuteInput {
  readonly route: RouteTableEntry;
  readonly compiled: CompiledServer;
  readonly project: Project;
  readonly principal: Principal;
  readonly requestUrl: URL;
  readonly pathParams: Record<string, string>;
  readonly input: JsonObject;
  readonly continuation?: Continuation;
  readonly sealer: ContinuationSealer["Service"];
  readonly model?: Model["Service"];
  readonly accept?: string;
  readonly envelope: boolean;
}

const executeRoute = (
  upstream: McpUpstream["Service"],
  credentials: CredentialResolver["Service"],
  input: ExecuteInput,
) =>
  Effect.gen(function* () {
    const target = yield* targetFor(credentials, input.project, input.principal, input.compiled);
    let result: Record<string, unknown>;
    if (input.route.kind === "tool") {
      const outcome = yield* upstream.callTool(target, input.route.name, input.input, input.continuation).pipe(Effect.mapError(connectorFailure));
      if (outcome._tag === "InputRequired") {
        const samplingRequested = Object.values(outcome.inputRequests).some(
          (request) => isRecord(request) && request.method === "sampling/createMessage",
        );
        if (samplingRequested && input.model === undefined) {
          return yield* new SamplingNotSupported({ detail: "The upstream requested MCP sampling, but no Model port is bound" });
        }
        const now = yield* Clock.currentTimeMillis;
        const expiresAt = now + continuationTtlMs;
        const payload: ContinuationPayload = {
          requestState: outcome.requestState,
          route: { server: input.compiled.mounted.slug, name: input.route.name, input: input.input },
          keyId: input.principal.keyId,
          exp: expiresAt,
        };
        const token = yield* input.sealer.seal(input.project.orgId, input.project.id, payload, expiresAt).pipe(
          Effect.mapError((error) => new UpstreamFailure({ kind: "continuation-seal-failed", message: error.message })),
        );
        return jsonResponse(
          {
            status: "input_required",
            inputRequests: outcome.inputRequests,
            continue: { href: `/v1/interactions/${encodeURIComponent(token)}` },
          },
          202,
        );
      }
      const taskResult = outcome.result.task;
      if (outcome.result.resultType === "task" && isRecord(taskResult) && typeof taskResult.taskId === "string") {
        const now = yield* Clock.currentTimeMillis;
        const ttl = typeof taskResult.ttl === "number" && taskResult.ttl > 0 ? taskResult.ttl : taskHandleDefaultTtlMs;
        const expiresAt = now + Math.min(ttl, taskHandleMaxTtlMs);
        const payload: TaskPayload = {
          kind: "task",
          taskId: taskResult.taskId,
          route: { server: input.compiled.mounted.slug, name: input.route.name },
          keyId: input.principal.keyId,
          exp: expiresAt,
        };
        const handle = yield* input.sealer.seal(input.project.orgId, input.project.id, payload, expiresAt).pipe(
          Effect.mapError((error) => new UpstreamFailure({ kind: "continuation-seal-failed", message: error.message })),
        );
        const href = `/v1/${encodeURIComponent(input.compiled.mounted.slug)}/tasks/${encodeURIComponent(handle)}`;
        return jsonResponse({ status: "task", task: taskResult, continue: { href } }, 202, { location: href });
      }
      result = outcome.result;
      if (result.isError === true) {
        const detail = textOf(contentBlocks(result)) || "The upstream tool returned isError";
        return yield* new ToolFailed({ detail, content: result.content });
      }
    } else if (input.route.kind === "resource") {
      result = yield* upstream.readResource(target, input.route.name).pipe(Effect.mapError(connectorFailure));
    } else if (input.route.kind === "resourceTemplate") {
      result = yield* upstream.readResource(target, expandTemplate(input.route.name, input.pathParams)).pipe(Effect.mapError(connectorFailure));
    } else if (input.route.kind === "prompt") {
      const args: Record<string, string> = {};
      for (const [key, value] of Object.entries(input.input)) if (typeof value === "string") args[key] = value;
      result = yield* upstream.getPrompt(target, input.route.name, args).pipe(Effect.mapError(connectorFailure));
    } else {
      const ref = input.input.ref;
      const argument = input.input.argument;
      if (!isRecord(ref) || !isRecord(argument) || typeof argument.name !== "string" || typeof argument.value !== "string") {
        return yield* new InvalidInput({ issues: ["complete input requires ref and argument.name/value"] });
      }
      result = yield* upstream.complete(
        target,
        ref as { type: "ref/prompt"; name: string } | { type: "ref/resource"; uri: string },
        { name: argument.name, value: argument.value },
      ).pipe(Effect.mapError(connectorFailure));
    }

    const negotiationAccept = acceptWithoutEventStream(input.accept);
    let response: GatewayResponse;
    if (input.route.kind === "tool") response = mapToolResult(result, negotiationAccept, input.envelope);
    else if (input.route.kind === "resource" || input.route.kind === "resourceTemplate") response = mapResourceResult(result, negotiationAccept, input.envelope);
    else response = jsonResponse(result);
    response = withHeaders(response, resultHeaders(result, input.requestUrl));
    if (acceptTypes(input.accept).includes("text/event-stream")) response = sseResponse(response);
    return response;
  });

const docsHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>MCPtoAPI reference</title>
  </head>
  <body>
    <scalar-api-reference spec-url="./openapi.json"></scalar-api-reference>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.86.0/dist/browser/standalone.min.js"></script>
  </body>
</html>`;

const isDocsPath = (path: string) => path === "/openapi.json" || path === "/docs";

const handleGatewayRequest = (
  request: {
    readonly method: string;
    readonly originalUrl: string;
    readonly headers: Readonly<Record<string, string | undefined>>;
    readonly json: Effect.Effect<unknown, unknown>;
  },
  services: {
    readonly keys: KeyStore["Service"];
    readonly projects: ProjectStore["Service"];
    readonly snapshots: SnapshotStore["Service"];
    readonly credentials: CredentialResolver["Service"];
    readonly idempotency: IdempotencyStore["Service"];
    readonly rateLimiter: RateLimiter["Service"];
    readonly upstream: McpUpstream["Service"];
    readonly sealer: ContinuationSealer["Service"];
    readonly model: Option.Option<Model["Service"]>;
  },
): Effect.Effect<GatewayResponse, GatewayError> =>
  Effect.gen(function* () {
    const url = new URL(request.originalUrl);
    const resolution = yield* resolveProject(url, request.headers, request.method, services.keys, services.projects);

    if (isDocsPath(resolution.path)) {
      if (resolution.path === "/docs") return textResponse(docsHtml, "text/html; charset=utf-8");
      const compiled = yield* Effect.forEach(resolution.project.servers, (server) => compileOne(services.snapshots, server));
      return jsonResponse(mergeArtifacts(compiled, resolution.origin));
    }

    if (resolution.principal === undefined) {
      return yield* new MissingOrInvalidKey({ reason: "Authorization: Bearer <key> is required" });
    }
    const principal = resolution.principal;
    const segments = splitPath(resolution.path);

    if (segments[0] === "v1" && segments[1] === "interactions" && segments[2] !== undefined) {
      const token = decodeSegment(segments[2]);
      const payload = yield* openSealedContinuation(services.sealer, resolution.project.orgId, resolution.project.id, principal, token);
      const interactionServer = resolution.project.servers.find((server) => server.slug === payload.route.server);
      if (interactionServer === undefined) return yield* new RouteNotFound({ method: request.method, path: resolution.path });
      const interactionCompiled = yield* compileOne(services.snapshots, interactionServer);
      const interactionRoute = interactionCompiled.routes.find((route) => route.kind === "tool" && route.name === payload.route.name);
      if (interactionRoute === undefined) return yield* new RouteNotFound({ method: request.method, path: resolution.path });
      // The key's allowlist or scopes may have changed since the call that issued this continuation.
      yield* authorizeTool(principal, interactionCompiled, interactionRoute);
      if (!(yield* services.rateLimiter.allow(principal.keyId))) return yield* new RateLimited({ retryAfterSeconds: 1 });

      if (request.method === "DELETE") {
        const target = yield* targetFor(services.credentials, resolution.project, principal, interactionCompiled);
        yield* services.upstream.cancelContinuation(target, payload.requestState);
        return bytesResponse(new Uint8Array(), "application/octet-stream", 204);
      }
      if (request.method !== "POST") return yield* new RouteNotFound({ method: request.method, path: resolution.path });
      const body = yield* request.json.pipe(Effect.mapError(() => invalidJson("request body")));
      if (!isRecord(body) || !isRecord(body.inputResponses)) {
        return yield* new InvalidInput({ issues: ["interaction body must contain object inputResponses"] });
      }
      const validatedInteractionInput = yield* validateInput(interactionRoute, interactionServer.snapshotDigest, payload.route.input);
      return yield* executeRoute(services.upstream, services.credentials, {
        route: interactionRoute,
        compiled: interactionCompiled,
        project: resolution.project,
        principal,
        requestUrl: url,
        pathParams: {},
        input: isRecord(validatedInteractionInput) ? validatedInteractionInput as JsonObject : {} as JsonObject,
        continuation: { requestState: payload.requestState, inputResponses: body.inputResponses },
        sealer: services.sealer,
        ...(Option.isSome(services.model) ? { model: services.model.value } : {}),
        ...(header(request.headers, "accept") === undefined ? {} : { accept: header(request.headers, "accept")! }),
        envelope: url.searchParams.get("envelope") === "full",
      });
    }

    const slug = segments[0] === "v1" ? segments[1] : undefined;
    const mounted = resolution.project.servers.find((server) => server.slug === slug);
    if (mounted === undefined) return yield* new RouteNotFound({ method: request.method, path: resolution.path });
    const compiled = yield* compileOne(services.snapshots, mounted);

    if (segments[2] === "tasks" && segments[3] !== undefined) {
      const extensions = isRecord(compiled.snapshot.capabilities.extensions) ? compiled.snapshot.capabilities.extensions : {};
      if (!("io.modelcontextprotocol/tasks" in extensions)) {
        return yield* new RouteNotFound({ method: request.method, path: resolution.path });
      }
      const handle = yield* openSealedTask(services.sealer, resolution.project.orgId, resolution.project.id, principal, decodeSegment(segments[3]));
      if (handle.route.server !== mounted.slug) return yield* invalidContinuation("The task handle does not name this server");
      const taskRoute = compiled.routes.find((candidate) => candidate.kind === "tool" && candidate.name === handle.route.name);
      if (taskRoute === undefined) return yield* new RouteNotFound({ method: request.method, path: resolution.path });
      yield* authorizeTool(principal, compiled, taskRoute);
      if (!(yield* services.rateLimiter.allow(principal.keyId))) return yield* new RateLimited({ retryAfterSeconds: 1 });
      const taskId = handle.taskId;
      const target = yield* targetFor(services.credentials, resolution.project, principal, compiled);
      if (request.method === "GET") {
        const result = yield* services.upstream.task(target, "tasks/get", { taskId }).pipe(Effect.mapError(connectorFailure));
        return jsonResponse(result.task ?? result);
      }
      if (request.method === "POST") {
        const body = yield* request.json.pipe(Effect.mapError(() => invalidJson("request body")));
        if (!isRecord(body)) return yield* new InvalidInput({ issues: ["tasks/update body must be a JSON object"] });
        const result = yield* services.upstream.task(target, "tasks/update", { ...body, taskId }).pipe(Effect.mapError(connectorFailure));
        return jsonResponse(result.task ?? result);
      }
      if (request.method === "DELETE") {
        const result = yield* services.upstream.task(target, "tasks/cancel", { taskId }).pipe(Effect.mapError(connectorFailure));
        return jsonResponse(result.task ?? result);
      }
      return yield* new RouteNotFound({ method: request.method, path: resolution.path });
    }

    let pathParams: Record<string, string> | undefined;
    let route: RouteTableEntry | undefined;
    for (const candidate of compiled.routes) {
      pathParams = matchRoute(candidate, request.method, resolution.path);
      if (pathParams !== undefined) {
        route = candidate;
        break;
      }
    }
    if (route === undefined || pathParams === undefined) {
      return yield* new RouteNotFound({ method: request.method, path: resolution.path });
    }

    yield* authorizeTool(principal, compiled, route);
    if (!(yield* services.rateLimiter.allow(principal.keyId))) return yield* new RateLimited({ retryAfterSeconds: 1 });

    const idempotencyKey = header(request.headers, "idempotency-key");
    const replayable = (request.method === "POST" || request.method === "DELETE") && idempotencyKey !== undefined;
    if (replayable) {
      const stored = yield* services.idempotency.get(principal.keyId, idempotencyKey!);
      if (Option.isSome(stored)) {
        return withHeaders(
          { status: stored.value.status, headers: stored.value.headers, body: stored.value.body },
          { "x-idempotent-replay": "true" },
        );
      }
    }

    const parsed: { readonly input: JsonObject; readonly continuation?: Continuation } = request.method === "GET"
      ? { input: yield* readQueryInput(route, url, pathParams) }
      : yield* readBodyInput(request);
    let continuation = parsed.continuation;
    if (continuation !== undefined) {
      const payload = yield* openSealedContinuation(services.sealer, resolution.project.orgId, resolution.project.id, principal, continuation.requestState);
      if (payload.route.server !== mounted.slug || payload.route.name !== route.name) {
        return yield* invalidContinuation("The continuation does not name this route");
      }
      continuation = { requestState: payload.requestState, inputResponses: continuation.inputResponses };
    }
    const validated = yield* validateInput(route, mounted.snapshotDigest, parsed.input);
    const args = isRecord(validated) ? (validated as JsonObject) : ({} as JsonObject);
    const produce = executeRoute(services.upstream, services.credentials, {
      route,
      compiled,
      project: resolution.project,
      principal,
      requestUrl: url,
      pathParams,
      input: args,
      sealer: services.sealer,
      ...(Option.isSome(services.model) ? { model: services.model.value } : {}),
      ...(continuation === undefined ? {} : { continuation }),
      ...(header(request.headers, "accept") === undefined ? {} : { accept: header(request.headers, "accept")! }),
      envelope: url.searchParams.get("envelope") === "full",
    }).pipe(Effect.catch((error: GatewayError) => Effect.succeed(problemResponse(error))));
    const response = yield* produce;
    if (replayable) {
      yield* services.idempotency.put(principal.keyId, idempotencyKey!, response, 24 * 60 * 60 * 1000);
    }
    return response;
  });

export const GatewayLive = Layer.unwrap(
  Effect.gen(function* () {
    const services = {
      keys: yield* KeyStore,
      projects: yield* ProjectStore,
      snapshots: yield* SnapshotStore,
      credentials: yield* CredentialResolver,
      idempotency: yield* IdempotencyStore,
      rateLimiter: yield* RateLimiter,
      upstream: yield* McpUpstream,
      sealer: yield* ContinuationSealer,
      model: yield* Effect.serviceOption(Model),
    };
    return HttpRouter.add(
      "*",
      "*",
      (request) =>
        handleGatewayRequest(request, services).pipe(
          Effect.catch((error: GatewayError) => Effect.succeed(problemResponse(error))),
          Effect.map(toServerResponse),
        ),
    ).pipe(Layer.provide(HttpServer.layerServices));
  }),
);
