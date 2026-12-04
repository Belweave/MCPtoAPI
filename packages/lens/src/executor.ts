import { Effect } from "effect";
import type { JsonSchemaDocument, ServerSnapshot, Tool } from "@mcptoapi/ir";
import type { Continuation, JsonObject, Outcome } from "@mcptoapi/connector";
import { evaluateLensExpression, type LensExpression } from "./expression.ts";
import {
  LENS_META_KEY,
  LensExpansionFailed,
  LensRouteFailed,
  makeLensRegistryLayer,
  type Lens,
  type LensUpstreamAccess,
} from "./runtime.ts";
import { schemasFromSignature } from "./type-signature.ts";

/** Data from which the built-in Executor lens is interpreted. */
export interface ExecutorLensSpec {
  readonly id: string;
  readonly match: {
    readonly serverNames: readonly string[];
    readonly serverMetaKeys: readonly string[];
    readonly extensionKeys: readonly string[];
    readonly requiredTools: readonly string[];
    readonly optionalTools: readonly string[];
  };
  readonly metaTools: {
    readonly skills: string;
    readonly search: string;
    readonly describe: string;
    readonly call: string;
    readonly execute: string;
    readonly resume: string;
  };
  readonly describeBatchSize: number;
  readonly passThroughSchemes: readonly ["app://", "skill://", "ui://"];
  readonly naming: {
    readonly separator: "__";
    readonly execute: "executor__execute";
  };
  readonly routing: {
    readonly callEnvelope: LensExpression;
  };
  readonly guards: {
    readonly execute: "code-mode";
  };
}

export const executorLensSpec: ExecutorLensSpec = {
  id: "executor",
  match: {
    serverNames: ["executor"],
    serverMetaKeys: ["executor", "sh.executor/server", "com.executor/server"],
    extensionKeys: [],
    requiredTools: ["search", "describe", "call", "execute"],
    optionalTools: ["skills", "resume"],
  },
  metaTools: {
    skills: "skills",
    search: "search",
    describe: "describe",
    call: "call",
    execute: "execute",
    resume: "resume",
  },
  describeBatchSize: 20,
  passThroughSchemes: ["app://", "skill://", "ui://"],
  naming: { separator: "__", execute: "executor__execute" },
  routing: {
    callEnvelope: {
      op: "object",
      fields: {
        calls: {
          op: "array",
          items: [
            {
              op: "object",
              fields: {
                path: { op: "path" },
                input: { op: "input" },
              },
            },
          ],
        },
      },
    },
  },
  guards: { execute: "code-mode" },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const cloneJson = <A>(value: A): A => value === undefined ? value : JSON.parse(JSON.stringify(value)) as A;

const schemaDocument = (value: unknown): JsonSchemaDocument | undefined =>
  isRecord(value) ? cloneJson(value) as JsonSchemaDocument : undefined;

const payloadOf = (result: JsonObject): Record<string, unknown> | undefined => {
  if (isRecord(result.structuredContent)) return result.structuredContent;
  const content = result.content;
  if (!Array.isArray(content)) return undefined;
  const first = content[0];
  if (!isRecord(first) || first.type !== "text" || typeof first.text !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(first.text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const parsePathSegments = (path: string): readonly string[] | undefined => {
  if (!path.startsWith("tools")) return undefined;
  let position = 5;
  if (path.charAt(position) !== "." && path.charAt(position) !== "[") return undefined;
  const segments: string[] = [];
  while (position < path.length) {
    if (path.charAt(position) === ".") {
      position += 1;
      const start = position;
      while (position < path.length && path.charAt(position) !== "." && path.charAt(position) !== "[") position += 1;
      if (position === start) return undefined;
      segments.push(path.slice(start, position));
      continue;
    }
    if (path.charAt(position) !== "[") return undefined;
    position += 1;
    const quote = path.charAt(position);
    if (quote !== '"' && quote !== "'") return undefined;
    const start = position;
    position += 1;
    let escaped = false;
    while (position < path.length) {
      const char = path.charAt(position);
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) break;
      position += 1;
    }
    if (position >= path.length) return undefined;
    const quoted = path.slice(start, position + 1);
    let segment: string;
    try {
      segment = quote === '"'
        ? JSON.parse(quoted) as string
        : quoted.slice(1, -1).replaceAll("\\'", "'").replaceAll("\\\\", "\\");
    } catch {
      return undefined;
    }
    position += 1;
    if (path.charAt(position) !== "]") return undefined;
    position += 1;
    segments.push(segment);
  }
  return segments.length >= 2 ? segments : undefined;
};

export interface ExecutorToolPath {
  readonly exact: string;
  readonly appSlug: string;
  readonly toolPath: string;
  readonly segments: readonly string[];
}

export const parseExecutorToolPath = (path: string): ExecutorToolPath | undefined => {
  const segments = parsePathSegments(path);
  if (segments === undefined) return undefined;
  const [appSlug, ...toolSegments] = segments;
  if (appSlug === undefined || toolSegments.length === 0) return undefined;
  return { exact: path, appSlug, toolPath: toolSegments.join("."), segments: toolSegments };
};

const sanitizeComponent = (value: string): string => {
  const clean = value.replaceAll(/[^A-Za-z0-9_-]/gu, "_");
  return clean.length === 0 ? "_" : clean;
};

const fnv1a = (value: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};

const virtualName = (path: ExecutorToolPath, separator: string): string =>
  `${sanitizeComponent(path.appSlug)}${separator}${path.segments.map(sanitizeComponent).join(separator)}`;

const stableNameAllocator = () => {
  const used = new Map<string, string>();
  return (path: ExecutorToolPath, separator: string): string => {
    const base = virtualName(path, separator);
    const existing = used.get(base);
    if (existing === undefined) {
      used.set(base, path.exact);
      return base;
    }
    if (existing === path.exact) return base;
    let candidate = `${base}${separator}h${fnv1a(path.exact)}`;
    let suffix = 1;
    while (used.has(candidate) && used.get(candidate) !== path.exact) {
      suffix += 1;
      candidate = `${base}${separator}h${fnv1a(path.exact)}${separator}${suffix}`;
    }
    used.set(candidate, path.exact);
    return candidate;
  };
};

const textErrorResult = (message: string, detail: unknown, original: JsonObject): JsonObject => ({
  isError: true,
  content: [{ type: "text", text: message }],
  structuredContent: {
    error: isRecord(detail) ? detail : { message },
  },
  ...(isRecord(original._meta) ? { _meta: original._meta } : {}),
});

const valueResult = (value: unknown, original: JsonObject): JsonObject => {
  if (isRecord(value) && Array.isArray(value.content)) {
    return {
      ...value,
      ...(isRecord(original._meta) && value._meta === undefined ? { _meta: original._meta } : {}),
    };
  }
  const originalContent = Array.isArray(original.content) ? original.content : [];
  const media = originalContent.slice(1).filter(isRecord);
  return {
    content: [{ type: "text", text: JSON.stringify(value) }, ...media],
    ...(isRecord(value) ? { structuredContent: value } : {}),
    ...(isRecord(original._meta) ? { _meta: original._meta } : {}),
  };
};

const pendingInteraction = (payload: Record<string, unknown>): { readonly requestId: string } | undefined => {
  const status = payload.status;
  const requestId = payload.requestId;
  return (status === "approval-required" || status === "input-required") && typeof requestId === "string"
    ? { requestId }
    : undefined;
};

const normalizeExecutionResult = (
  payload: Record<string, unknown> | undefined,
  original: JsonObject,
  kind: "call" | "execute",
): Outcome<JsonObject> => {
  if (payload === undefined) {
    return { _tag: "Complete", result: textErrorResult("Executor returned a malformed execution result", { message: "missing structured result" }, original) };
  }
  const pending = pendingInteraction(payload);
  if (pending !== undefined) {
    return {
      _tag: "InputRequired",
      inputRequests: { [pending.requestId]: payload },
      requestState: pending.requestId,
    };
  }
  if (payload.status !== "completed") {
    const message = typeof payload.message === "string" ? payload.message : `Executor execution did not complete (${String(payload.status)})`;
    return { _tag: "Complete", result: textErrorResult(message, payload, original) };
  }
  const execution = isRecord(payload.execution) ? payload.execution : undefined;
  if (execution === undefined) {
    return { _tag: "Complete", result: textErrorResult("Executor returned no execution", payload, original) };
  }
  if (kind === "execute") {
    if (execution.ok === false) {
      const error = isRecord(execution.error) ? execution.error : { message: "Executor code-mode execution failed" };
      const message = typeof error.message === "string" ? error.message : "Executor code-mode execution failed";
      return { _tag: "Complete", result: textErrorResult(message, error, original) };
    }
    return { _tag: "Complete", result: original };
  }
  const raw = execution.value;
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (!isRecord(first)) {
    return { _tag: "Complete", result: textErrorResult("Executor returned no direct-call outcome", payload, original) };
  }
  if (first.ok === true) return { _tag: "Complete", result: valueResult(first.value, original) };
  if (first.ok === false) {
    const error = isRecord(first.error) ? first.error : { message: "Executor tool call failed" };
    const message = typeof error.message === "string" ? error.message : "Executor tool call failed";
    return { _tag: "Complete", result: textErrorResult(message, error, original) };
  }
  return { _tag: "Complete", result: textErrorResult("Executor returned a malformed direct-call outcome", first, original) };
};

const continuationResponse = (continuation: Continuation): unknown => {
  const keyed = continuation.inputResponses[continuation.requestState];
  if (keyed !== undefined) return keyed;
  const response = continuation.inputResponses.response;
  if (response !== undefined) return response;
  const values = Object.values(continuation.inputResponses);
  return values.length === 1 ? values[0] : undefined;
};

const metaToolNames = (snapshot: ServerSnapshot): ReadonlySet<string> => new Set(snapshot.tools.map((tool) => tool.name));

export const makeExecutorLens = (spec: ExecutorLensSpec): Lens => {
  const expansionFailure = (reason: string) => new LensExpansionFailed({ lens: spec.id, reason });
  const routeFailure = (tool: string, reason: string) => new LensRouteFailed({ lens: spec.id, tool, reason });

  const callMeta = (upstream: LensUpstreamAccess, tool: string, args: JsonObject) =>
    Effect.gen(function* () {
      const outcome = yield* upstream.callTool(tool, args);
      if (outcome._tag === "InputRequired") {
        return yield* expansionFailure(`${tool} unexpectedly asked for input during lens expansion`);
      }
      const payload = payloadOf(outcome.result);
      if (payload === undefined) return yield* expansionFailure(`${tool} returned no structured JSON result`);
      return payload;
    });

  const matches = (snapshot: ServerSnapshot): boolean => {
    if (snapshot.capabilities.tools === undefined) return false;
    const names = metaToolNames(snapshot);
    if (!spec.match.requiredTools.every((tool) => names.has(tool))) return false;
    const server = snapshot.server as Readonly<Record<string, unknown>>;
    const named = spec.match.serverNames.some((name) => snapshot.server.name.toLowerCase() === name.toLowerCase());
    const marked = spec.match.serverMetaKeys.some((key) => server[key] !== undefined);
    const extensionMarked = spec.match.extensionKeys.some((key) => snapshot.capabilities.extensions?.[key] !== undefined);
    return named || marked || extensionMarked;
  };

  const expand: Lens["expand"] = ({ snapshot, upstream }) =>
    Effect.gen(function* () {
      const searchTool = spec.metaTools.search;
      const describeTool = spec.metaTools.describe;
      const items: Record<string, unknown>[] = [];
      const seenPages = new Set<string>();
      let input: JsonObject = {};
      for (;;) {
        const pageKey = JSON.stringify(input);
        if (seenPages.has(pageKey)) return yield* expansionFailure("search pagination repeated an input");
        seenPages.add(pageKey);
        const page = yield* callMeta(upstream, searchTool, input);
        const pageItems = page.items;
        if (!Array.isArray(pageItems)) return yield* expansionFailure("search returned no items array");
        for (const item of pageItems) if (isRecord(item)) items.push(item);
        if (page.next === null) break;
        if (!isRecord(page.next)) return yield* expansionFailure("search returned a malformed next page input");
        input = page.next;
      }

      const paths = items.map((item) => item.path).filter((path): path is string => typeof path === "string");
      if (paths.length !== items.length) return yield* expansionFailure("search returned an item without a path");
      const described = new Map<string, Record<string, unknown>>();
      for (let offset = 0; offset < paths.length; offset += spec.describeBatchSize) {
        const batch = paths.slice(offset, offset + spec.describeBatchSize);
        const result = yield* callMeta(upstream, describeTool, { paths: batch });
        if (!Array.isArray(result.items)) return yield* expansionFailure("describe returned no items array");
        for (const item of result.items) {
          if (isRecord(item) && typeof item.path === "string") described.set(item.path, item);
        }
      }

      const allocate = stableNameAllocator();
      const tools: Tool[] = [];
      for (const searchItem of items) {
        const pathValue = searchItem.path;
        if (typeof pathValue !== "string") continue;
        const parsedPath = parseExecutorToolPath(pathValue);
        if (parsedPath === undefined) return yield* expansionFailure(`search returned a non-tool path: ${pathValue}`);
        const descriptionItem = described.get(pathValue);
        if (descriptionItem === undefined) return yield* expansionFailure(`describe did not return ${pathValue}`);
        const {
          path: _path,
          description: describedDescription,
          signature,
          inputSchema: describedInputSchema,
          outputSchema: describedOutputSchema,
          _meta: describedMeta,
          ...serverFields
        } = descriptionItem;
        const directInput = schemaDocument(describedInputSchema);
        const directOutput = schemaDocument(describedOutputSchema);
        const derived = typeof signature === "string" ? schemasFromSignature(signature) : undefined;
        const inputSchema = directInput ?? derived?.inputSchema;
        if (inputSchema === undefined) return yield* expansionFailure(`describe gave no input signature for ${pathValue}`);
        const outputSchema = directOutput ?? derived?.outputSchema;
        const description = typeof describedDescription === "string"
          ? describedDescription
          : typeof searchItem.description === "string"
            ? searchItem.description
            : undefined;
        const meta = {
          ...(isRecord(describedMeta) ? describedMeta : {}),
          ...(typeof signature === "string" ? { "sh.executor/signature": signature } : {}),
          [LENS_META_KEY]: { lens: spec.id, upstreamTool: spec.metaTools.call, path: pathValue },
        };
        tools.push({
          ...serverFields,
          name: allocate(parsedPath, spec.naming.separator),
          ...(description === undefined ? {} : { description }),
          inputSchema,
          ...(outputSchema === undefined ? {} : { outputSchema }),
          _meta: meta,
        } as Tool);
      }

      const originalExecute = snapshot.tools.find((tool) => tool.name === spec.metaTools.execute);
      if (originalExecute !== undefined) {
        tools.push({
          ...originalExecute,
          name: spec.naming.execute,
          annotations: {
            ...originalExecute.annotations,
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: true,
          },
          "x-mcptoapi-guard": spec.guards.execute,
          _meta: {
            ...originalExecute._meta,
            [LENS_META_KEY]: { lens: spec.id, upstreamTool: spec.metaTools.execute, path: spec.metaTools.execute },
          },
        } as Tool);
      }

      return {
        ...snapshot,
        tools,
        resources: [...snapshot.resources],
        resourceTemplates: [...snapshot.resourceTemplates],
        prompts: [...snapshot.prompts],
        events: [...snapshot.events],
      };
    });

  const route: Lens["route"] = ({ virtualTool, args, continuation, upstream }) =>
    Effect.gen(function* () {
      const rawMeta = virtualTool._meta?.[LENS_META_KEY];
      const meta = isRecord(rawMeta) ? rawMeta : undefined;
      const path = typeof meta?.path === "string" ? meta.path : undefined;
      const upstreamTool = typeof meta?.upstreamTool === "string" ? meta.upstreamTool : undefined;
      if (path === undefined || upstreamTool === undefined) {
        return yield* routeFailure(virtualTool.name, "virtual tool is missing its lens trace metadata");
      }
      let outcome: Outcome<JsonObject>;
      if (continuation !== undefined) {
        const response = continuationResponse(continuation);
        if (response === undefined) {
          return yield* routeFailure(virtualTool.name, "continuation does not contain the Executor resume response");
        }
        outcome = yield* upstream.callTool(spec.metaTools.resume, {
          requestId: continuation.requestState,
          response,
        });
      } else if (upstreamTool === spec.metaTools.execute) {
        outcome = yield* upstream.callTool(spec.metaTools.execute, args);
      } else {
        const envelope = evaluateLensExpression(spec.routing.callEnvelope, { input: args, path });
        outcome = yield* upstream.callTool(spec.metaTools.call, isRecord(envelope) ? envelope : { calls: [{ path, input: args }] });
      }
      if (outcome._tag === "InputRequired") return outcome;
      return normalizeExecutionResult(
        payloadOf(outcome.result),
        outcome.result,
        upstreamTool === spec.metaTools.execute ? "execute" : "call",
      );
    });

  return { id: spec.id, matches, expand, route };
};

export const executorLens: Lens = makeExecutorLens(executorLensSpec);

/** Default registry: the built-in Executor lens, with no implicit network or sandbox work at layer construction. */
export const LensRegistryLive = makeLensRegistryLayer([executorLens]);
