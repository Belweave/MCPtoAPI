/**
 * REST/OpenAPI compilation (ADR-0005, ADR-0007). This module only derives data:
 * no HTTP server, no upstream client and no request-path behavior.
 */
import { Effect, Predicate } from "effect";
import { facetsOf, httpSemantics, snapshotDigest } from "@mcptoapi/ir";
import type { Facet, HttpMethod, JsonSchemaDocument, ServerSnapshot, Tool } from "@mcptoapi/ir";
import { SurfaceCompileError } from "@mcptoapi/surface-kit";
import type {
  MountedServer,
  CompiledSurface,
  RouteTableEntry,
  SurfaceCompiler,
  SurfaceProject,
  ToolOverride,
} from "@mcptoapi/surface-kit";

export interface OpenApiDocument {
  readonly openapi: "3.1.0";
  readonly info: {
    readonly title: string;
    readonly version: string;
    readonly description?: string;
  };
  readonly jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema";
  readonly paths: Record<string, Record<string, unknown>>;
  readonly components: Record<string, unknown>;
  readonly tags: ReadonlyArray<Record<string, unknown>>;
  readonly "x-mcptoapi-project": {
    readonly snapshots: ReadonlyArray<{
      readonly server: string;
      readonly version: string;
      readonly protocolVersion: string;
      readonly digest: string;
      readonly facets: ReadonlyArray<Facet>;
    }>;
  };
  readonly [key: string]: unknown;
}

type MutableComponents = {
  schemas: Record<string, unknown>;
  parameters: Record<string, unknown>;
  headers: Record<string, unknown>;
  responses: Record<string, unknown>;
};

const readSemantics = httpSemantics({ readOnlyHint: true });

const encodePathSegment = (value: string): string => encodeURIComponent(value);

const isHex = (char: string | undefined): boolean => char !== undefined && /[0-9A-Fa-f]/u.test(char);
const preservedUriPathChars = new Set(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~:/@!$&'()*+,;=".split(""),
);

/** Encode one URI for use after `resources/`, preserving URI delimiters as RFC 6570 `{+uri}` expansion does. */
export const encodeResourceUriForPath = (uri: string): string => {
  let out = "";
  for (let index = 0; index < uri.length; index++) {
    const char = uri[index]!;
    if (preservedUriPathChars.has(char)) {
      out += char;
    } else if (char === "%" && isHex(uri[index + 1]) && isHex(uri[index + 2])) {
      out += uri.slice(index, index + 3);
      index += 2;
    } else {
      out += encodeURIComponent(char);
    }
  }
  return out;
};

interface TemplateParameter {
  readonly name: string;
  readonly allowReserved: boolean;
}

const templateExpression = /\{(\+?)([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)\}/gu;

const templateRoute = (
  server: string,
  uriTemplate: string,
): { readonly path: string; readonly parameters: ReadonlyArray<TemplateParameter> } => {
  const parameters: TemplateParameter[] = [];
  const seen = new Map<string, boolean>();
  let path = `/v1/${encodePathSegment(server)}/resources/`;
  let position = 0;
  for (const match of uriTemplate.matchAll(templateExpression)) {
    const index = match.index;
    path += encodeResourceUriForPath(uriTemplate.slice(position, index));
    const name = match[2]!;
    const allowReserved = match[1] === "+";
    path += `{${name}}`;
    if (!seen.has(name)) {
      parameters.push({ name, allowReserved });
      seen.set(name, allowReserved);
    } else if (allowReserved) {
      const existing = parameters.findIndex((parameter) => parameter.name === name);
      if (existing >= 0) parameters[existing] = { name, allowReserved: true };
      seen.set(name, true);
    }
    position = index + match[0].length;
  }
  path += encodeResourceUriForPath(uriTemplate.slice(position));
  return { path, parameters };
};

const allocateName = (used: Record<string, unknown>, wanted: string): string => {
  const base = wanted.replace(/[^A-Za-z0-9._-]/gu, "_").replace(/^([^A-Za-z_])/u, "_$1").slice(0, 96) || "schema";
  if (!(base in used)) {
    used[base] = true;
    return base;
  }
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}_${suffix}`;
    if (!(candidate in used)) {
      used[candidate] = true;
      return candidate;
    }
  }
};

const hasLocalRef = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(hasLocalRef);
  if (!Predicate.isObject(value)) return false;
  if (typeof value.$ref === "string" && value.$ref.startsWith("#")) return true;
  return Object.values(value).some(hasLocalRef);
};

const rewriteLocalRefs = (value: unknown, rootRef: string): unknown => {
  if (Array.isArray(value)) return value.map((entry) => rewriteLocalRefs(entry, rootRef));
  if (!Predicate.isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === "$ref" && typeof child === "string" && child.startsWith("#")) {
      out[key] = child === "#" ? rootRef : `${rootRef}${child.slice(1)}`;
    } else {
      out[key] = rewriteLocalRefs(child, rootRef);
    }
  }
  return out;
};

/**
 * Schemas without local references stay inline verbatim. A schema with local references is
 * copied once into `components.schemas`, where its references are retargeted without changing its other keywords.
 */
const useSchema = (
  schema: JsonSchemaDocument,
  components: MutableComponents,
  baseName: string,
): unknown => {
  if (!hasLocalRef(schema)) return schema;
  const name = allocateName(components.schemas, baseName);
  const ref = `#/components/schemas/${name}`;
  components.schemas[name] = rewriteLocalRefs(schema, ref);
  return { $ref: ref };
};

const scalarTypes = new Set(["string", "number", "integer", "boolean"]);

const flatScalarProperties = (schema: JsonSchemaDocument): ReadonlyArray<readonly [string, Record<string, unknown>]> | undefined => {
  if (schema.type !== "object" || hasLocalRef(schema)) return undefined;
  const properties = schema.properties;
  if (!Predicate.isObject(properties) || Array.isArray(properties)) return undefined;
  const entries = Object.entries(properties).map(([name, value]) => [name, value] as const);
  if (!entries.every((entry): entry is readonly [string, Record<string, unknown>] => Predicate.isObject(entry[1]) && !Array.isArray(entry[1]))) {
    return undefined;
  }
  return entries.every(([, property]) => typeof property.type === "string" && scalarTypes.has(property.type) && !("$ref" in property))
    ? entries
    : undefined;
};

const requiredInputNames = (schema: JsonSchemaDocument): ReadonlySet<string> => {
  const required = schema.required;
  return new Set(Array.isArray(required) ? required.filter((name): name is string => typeof name === "string") : []);
};

const pathParameters = (parameters: ReadonlyArray<TemplateParameter>): ReadonlyArray<Record<string, unknown>> =>
  parameters.map((parameter) => ({
    name: parameter.name,
    in: "path",
    required: true,
    schema: { type: "string" },
    ...(parameter.allowReserved ? { "x-mcptoapi-allowReserved": true } : {}),
  }));

const paginationParameter = (schema: JsonSchemaDocument | undefined): ReadonlyArray<Record<string, unknown>> => {
  const properties = schema?.properties;
  if (Predicate.isObject(properties) && "cursor" in properties) return [];
  return [{ $ref: "#/components/parameters/Cursor" }];
};

const inputParameters = (
  schema: JsonSchemaDocument,
  method: HttpMethod,
  components: MutableComponents,
  baseName: string,
): { readonly parameters: ReadonlyArray<Record<string, unknown>>; readonly requestBody?: Record<string, unknown> } => {
  if (method !== "GET") {
    return {
      parameters: paginationParameter(schema),
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: useSchema(schema, components, `${baseName}_input`),
          },
        },
      },
    };
  }

  const flat = flatScalarProperties(schema);
  if (flat === undefined) {
    return {
      parameters: [
        {
          name: "input",
          in: "query",
          required: true,
          description: "JSON-encoded tool input: ?input=<json>",
          content: {
            "application/json": {
              schema: useSchema(schema, components, `${baseName}_input`),
            },
          },
        },
        ...paginationParameter(schema),
      ],
    };
  }

  const required = requiredInputNames(schema);
  return {
    parameters: [
      ...flat.map(([name, property]) => ({
        name,
        in: "query",
        required: required.has(name),
        schema: property,
      })),
      ...paginationParameter(schema),
    ],
  };
};

const problemSchema = {
  type: "object",
  properties: {
    type: { type: "string", default: "about:blank" },
    title: { type: "string" },
    status: { type: "integer" },
    detail: { type: "string" },
    instance: { type: "string" },
  },
  required: ["title", "status"],
  additionalProperties: true,
};

const inputRequiredSchema = {
  type: "object",
  properties: {
    status: { const: "input_required" },
    inputRequests: { type: "object", additionalProperties: { type: "object" } },
    continue: {
      type: "object",
      properties: { href: { type: "string", description: "POST inputResponses to this interaction URL." } },
      required: ["href"],
      additionalProperties: false,
    },
  },
  required: ["status", "inputRequests", "continue"],
  additionalProperties: true,
};

const baseComponents = (): MutableComponents => ({
  schemas: {
    ProblemDetails: problemSchema,
    InputRequired: inputRequiredSchema,
    EventStream: {
      type: "string",
      description: "Server-sent event stream. Events carry progress, partial content and the final result.",
    },
  },
  parameters: {
    IdempotencyKey: {
      name: "Idempotency-Key",
      in: "header",
      required: false,
      schema: { type: "string" },
      description: "Opaque client key. POST and DELETE results are replayed for 24 hours when this header is present.",
    },
    Cursor: {
      name: "cursor",
      in: "query",
      required: false,
      schema: { type: "string" },
      description: "Pagination cursor. The next page is also advertised in the RFC 8288 Link response header.",
    },
  },
  headers: {
    Link: {
      schema: { type: "string" },
      description: "RFC 8288 pagination links.",
    },
  },
  responses: {
    Problem: {
      description: "Error using RFC 9457 problem details.",
      content: {
        "application/problem+json": {
          schema: { $ref: "#/components/schemas/ProblemDetails" },
        },
      },
    },
    InputRequired: {
      description: "input_required: the call needs more input before it can continue.",
      content: {
        "application/json": {
          schema: { $ref: "#/components/schemas/InputRequired" },
        },
      },
    },
  },
});

const problemResponses = () => ({
  "400": { $ref: "#/components/responses/Problem" },
  "502": { $ref: "#/components/responses/Problem" },
  default: { $ref: "#/components/responses/Problem" },
});

const successResponse = (schema: unknown, description: string, streaming: boolean): Record<string, unknown> => ({
  description,
  headers: {
    Link: { $ref: "#/components/headers/Link" },
  },
  content: {
    "application/json": { schema },
    ...(streaming
      ? {
          "text/event-stream": {
            schema: { $ref: "#/components/schemas/EventStream" },
          },
        }
      : {}),
  },
});

/** The snapshot as seen through its mount: identical except `server.name` is the project's slug. */
const asMounted = ({ slug, snapshot }: MountedServer): ServerSnapshot =>
  snapshot.server.name === slug ? snapshot : { ...snapshot, server: { ...snapshot.server, name: slug } };

const operationId = (used: Record<string, unknown>, server: string, kind: string, name: string): string =>
  allocateName(used, `${server}_${kind}_${name}`);

const vendor = (
  snapshot: ServerSnapshot,
  digest: string,
  kind: string,
  name: string,
): Record<string, unknown> => ({
  "x-mcptoapi-server": snapshot.server.name,
  "x-mcptoapi-kind": kind,
  "x-mcptoapi-name": name,
  "x-mcptoapi-snapshot-digest": digest,
  "x-mcptoapi-facets": [...facetsOf(snapshot)].sort(),
});

const addOperation = (
  paths: Record<string, Record<string, unknown>>,
  routeKeys: Set<string>,
  route: RouteTableEntry,
  operation: Record<string, unknown>,
): SurfaceCompileError | undefined => {
  if (!route.path.startsWith("/")) {
    return new SurfaceCompileError({ reason: "invalid-override", message: `Route path must start with /: ${route.path}` });
  }
  const key = `${route.method} ${route.path}`;
  if (routeKeys.has(key)) {
    return new SurfaceCompileError({ reason: "duplicate-route", message: `Duplicate route ${key}` });
  }
  routeKeys.add(key);
  const pathItem = paths[route.path] ?? {};
  pathItem[route.method.toLowerCase()] = operation;
  paths[route.path] = pathItem;
  return undefined;
};

const toolInputOverride = (
  overrides: SurfaceProject["overrides"],
  server: string,
  tool: string,
): ToolOverride | undefined => overrides?.tools?.[server]?.[tool];

const validateOverrides = (project: SurfaceProject): SurfaceCompileError | undefined => {
  for (const [server, tools] of Object.entries(project.overrides?.tools ?? {})) {
    const snapshot = project.servers.find((candidate) => candidate.slug === server)?.snapshot;
    if (snapshot === undefined) {
      return new SurfaceCompileError({ reason: "invalid-override", message: `Overrides name unknown server ${server}` });
    }
    for (const [tool, override] of Object.entries(tools)) {
      if (!snapshot.tools.some((candidate) => candidate.name === tool)) {
        return new SurfaceCompileError({ reason: "invalid-override", message: `Overrides name unknown tool ${server}/${tool}` });
      }
      if (override.path !== undefined && !override.path.startsWith("/")) {
        return new SurfaceCompileError({ reason: "invalid-override", message: `Override path for ${server}/${tool} must start with /` });
      }
      if (override.rename !== undefined && override.rename.length === 0) {
        return new SurfaceCompileError({ reason: "invalid-override", message: `Override rename for ${server}/${tool} must not be empty` });
      }
    }
  }
  return undefined;
};

const compileTool = (
  snapshot: ServerSnapshot,
  digest: string,
  tool: Tool,
  override: ToolOverride | undefined,
  operationIds: Record<string, unknown>,
  components: MutableComponents,
): { readonly route?: RouteTableEntry; readonly operation?: Record<string, unknown> } => {
  if (override?.hide === true) return {};
  const server = snapshot.server.name;
  const exposedName = override?.rename ?? tool.name;
  const semantics = httpSemantics(tool.annotations);
  const method = override?.method ?? semantics.method;
  const path = override?.path ?? `/v1/${encodePathSegment(server)}/${encodePathSegment(exposedName)}`;
  const baseName = `${server}_tool_${exposedName}`;
  const input = inputParameters(tool.inputSchema, method, components, baseName);
  const idempotency = method === "POST" || method === "DELETE" ? [{ $ref: "#/components/parameters/IdempotencyKey" }] : [];
  const output = tool.outputSchema === undefined ? {} : useSchema(tool.outputSchema, components, `${baseName}_output`);
  const route: RouteTableEntry = {
    method,
    path,
    server,
    kind: "tool",
    name: tool.name,
    inputSchema: tool.inputSchema,
    ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
    semantics: method === semantics.method ? semantics : { ...semantics, method, safe: method === "GET", idempotent: method !== "POST" },
  };
  const operation: Record<string, unknown> = {
    operationId: operationId(operationIds, server, "tool", exposedName),
    summary: tool.title ?? tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    tags: [server],
    parameters: [...input.parameters, ...idempotency],
    ...(input.requestBody === undefined ? {} : { requestBody: input.requestBody }),
    responses: {
      "200": successResponse(output, "Tool result.", true),
      "202": { $ref: "#/components/responses/InputRequired" },
      ...problemResponses(),
    },
    ...vendor(snapshot, digest, "tool", tool.name),
    ...(tool._meta === undefined ? {} : { "x-mcptoapi-meta": tool._meta }),
  };
  return { route, operation };
};

const generatedStringInput = (
  entries: ReadonlyArray<
    readonly [string, { readonly description?: string | undefined; readonly required: boolean; readonly allowReserved?: boolean }]
  >,
): JsonSchemaDocument => ({
  type: "object",
  properties: Object.fromEntries(
    entries.map(([name, entry]) => [
      name,
      {
        type: "string",
        ...(entry.description === undefined ? {} : { description: entry.description }),
        ...(entry.allowReserved === true ? { "x-mcptoapi-allowReserved": true } : {}),
      },
    ]),
  ),
  required: entries.filter(([, entry]) => entry.required).map(([name]) => name),
  additionalProperties: false,
});

export const compileRest = Effect.fnUntraced(function* (project: SurfaceProject) {
  const invalid = validateOverrides(project);
  if (invalid !== undefined) return yield* invalid;

  const serverNames = new Set<string>();
  for (const { slug } of project.servers) {
    if (serverNames.has(slug)) {
      return yield* new SurfaceCompileError({
        reason: "duplicate-server",
        message: `Two servers are mounted as ${slug}`,
      });
    }
    serverNames.add(slug);
  }

  const paths: Record<string, Record<string, unknown>> = {};
  const operationIds: Record<string, unknown> = {};
  const routeKeys = new Set<string>();
  const components = baseComponents();
  const routes: RouteTableEntry[] = [];
  const snapshotExtensions: Array<{
    readonly server: string;
    readonly version: string;
    readonly protocolVersion: string;
    readonly digest: string;
    readonly facets: ReadonlyArray<Facet>;
  }> = [];

  for (const mounted of project.servers) {
    // The digest identifies the untouched upstream snapshot; names below come from the project's mount slug.
    const digest = yield* snapshotDigest(mounted.snapshot);
    const snapshot = asMounted(mounted);
    const server = snapshot.server.name;
    const facets = [...facetsOf(snapshot)].sort();
    snapshotExtensions.push({
      server,
      version: snapshot.server.version,
      protocolVersion: snapshot.protocolVersion,
      digest,
      facets,
    });

    if (facets.includes("tools")) {
      for (const tool of snapshot.tools) {
        const compiled = compileTool(
          snapshot,
          digest,
          tool,
          toolInputOverride(project.overrides, server, tool.name),
          operationIds,
          components,
        );
        if (compiled.route !== undefined && compiled.operation !== undefined) {
          const error = addOperation(paths, routeKeys, compiled.route, compiled.operation);
          if (error !== undefined) return yield* error;
          routes.push(compiled.route);
        }
      }
    }

    if (facets.includes("resources")) {
      for (const resource of snapshot.resources) {
        const path = `/v1/${encodePathSegment(server)}/resources/${encodeResourceUriForPath(resource.uri)}`;
        const route: RouteTableEntry = {
          method: "GET",
          path,
          server,
          kind: "resource",
          name: resource.uri,
          semantics: readSemantics,
        };
        const operation: Record<string, unknown> = {
          operationId: operationId(operationIds, server, "resource", resource.name),
          summary: resource.title ?? resource.name,
          ...(resource.description === undefined ? {} : { description: resource.description }),
          tags: [server],
          parameters: [],
          responses: {
            "200": successResponse({}, "Resource contents.", false),
            ...problemResponses(),
          },
          ...vendor(snapshot, digest, "resource", resource.uri),
          "x-mcptoapi-resource": resource,
        };
        const error = addOperation(paths, routeKeys, route, operation);
        if (error !== undefined) return yield* error;
        routes.push(route);
      }
    }

    if (facets.includes("resourceTemplates")) {
      for (const template of snapshot.resourceTemplates) {
        const compiledTemplate = templateRoute(server, template.uriTemplate);
        const inputSchema = generatedStringInput(
          compiledTemplate.parameters.map(
            (parameter) => [parameter.name, { required: true, ...(parameter.allowReserved ? { allowReserved: true } : {}) }] as const,
          ),
        );
        const route: RouteTableEntry = {
          method: "GET",
          path: compiledTemplate.path,
          server,
          kind: "resourceTemplate",
          name: template.uriTemplate,
          inputSchema,
          semantics: readSemantics,
        };
        const operation: Record<string, unknown> = {
          operationId: operationId(operationIds, server, "resource_template", template.name),
          summary: template.title ?? template.name,
          ...(template.description === undefined ? {} : { description: template.description }),
          tags: [server],
          parameters: pathParameters(compiledTemplate.parameters),
          responses: {
            "200": successResponse({}, "Resource contents.", false),
            ...problemResponses(),
          },
          ...vendor(snapshot, digest, "resourceTemplate", template.uriTemplate),
          "x-mcptoapi-resource-template": template,
        };
        const error = addOperation(paths, routeKeys, route, operation);
        if (error !== undefined) return yield* error;
        routes.push(route);
      }
    }

    if (facets.includes("prompts")) {
      for (const prompt of snapshot.prompts) {
        const inputSchema = generatedStringInput(
          (prompt.arguments ?? []).map((argument) => [
            argument.name,
            { ...(argument.description === undefined ? {} : { description: argument.description }), required: argument.required ?? false },
          ] as const),
        );
        const path = `/v1/${encodePathSegment(server)}/prompts/${encodePathSegment(prompt.name)}`;
        const route: RouteTableEntry = {
          method: "GET",
          path,
          server,
          kind: "prompt",
          name: prompt.name,
          inputSchema,
          semantics: readSemantics,
        };
        const input = inputParameters(inputSchema, "GET", components, `${server}_prompt_${prompt.name}`);
        const operation: Record<string, unknown> = {
          operationId: operationId(operationIds, server, "prompt", prompt.name),
          summary: prompt.title ?? prompt.name,
          ...(prompt.description === undefined ? {} : { description: prompt.description }),
          tags: [server],
          parameters: input.parameters,
          responses: {
            "200": successResponse({}, "Prompt messages.", false),
            ...problemResponses(),
          },
          ...vendor(snapshot, digest, "prompt", prompt.name),
          ...(prompt._meta === undefined ? {} : { "x-mcptoapi-meta": prompt._meta }),
        };
        const error = addOperation(paths, routeKeys, route, operation);
        if (error !== undefined) return yield* error;
        routes.push(route);
      }
    }

    if (facets.includes("completions")) {
      const inputSchema: JsonSchemaDocument = {
        type: "object",
        properties: {
          ref: { type: "object", description: "Prompt or resource reference being completed." },
          argument: {
            type: "object",
            properties: {
              name: { type: "string" },
              value: { type: "string" },
            },
            required: ["name", "value"],
          },
        },
        required: ["ref", "argument"],
        additionalProperties: true,
      };
      const route: RouteTableEntry = {
        method: "GET",
        path: `/v1/${encodePathSegment(server)}/complete`,
        server,
        kind: "complete",
        name: "complete",
        inputSchema,
        semantics: readSemantics,
      };
      const input = inputParameters(inputSchema, "GET", components, `${server}_complete`);
      const operation: Record<string, unknown> = {
        operationId: operationId(operationIds, server, "complete", "complete"),
        summary: "Complete an argument",
        tags: [server],
        parameters: input.parameters,
        responses: {
          "200": successResponse({}, "Completion values.", false),
          ...problemResponses(),
        },
        ...vendor(snapshot, digest, "complete", "complete"),
      };
      const error = addOperation(paths, routeKeys, route, operation);
      if (error !== undefined) return yield* error;
      routes.push(route);
    }
    const extensions = snapshot.capabilities.extensions;
    if (extensions !== undefined && typeof extensions === "object" && "io.modelcontextprotocol/tasks" in extensions) {
      const taskPath = `/v1/${encodePathSegment(server)}/tasks/{taskId}`;
      paths[taskPath] = {
        get: {
          operationId: operationId(operationIds, server, "task", "get"),
          summary: "Poll a task",
          tags: [server],
          parameters: [{ name: "taskId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": successResponse({}, "Task state.", false), ...problemResponses() },
        },
        post: {
          operationId: operationId(operationIds, server, "task", "update"),
          summary: "Supply input to a task (tasks/update)",
          tags: [server],
          parameters: [{ name: "taskId", in: "path", required: true, schema: { type: "string" } }, { $ref: "#/components/parameters/IdempotencyKey" }],
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", additionalProperties: true } } } },
          responses: { "200": successResponse({}, "Task update result.", false), ...problemResponses() },
        },
        delete: {
          operationId: operationId(operationIds, server, "task", "cancel"),
          summary: "Cancel a task",
          tags: [server],
          parameters: [{ name: "taskId", in: "path", required: true, schema: { type: "string" } }, { $ref: "#/components/parameters/IdempotencyKey" }],
          responses: { "200": successResponse({}, "Task cancellation result.", false), ...problemResponses() },
        },
      };
    }
  }

  if (snapshotExtensions.some((snapshot) => snapshot.facets.includes("interactions"))) {
    paths["/v1/interactions/{token}"] = {
      post: {
        operationId: "continueInteraction",
        summary: "Answer inputRequests and continue an interaction",
        parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }, { $ref: "#/components/parameters/IdempotencyKey" }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { inputResponses: { type: "object", additionalProperties: true } },
                required: ["inputResponses"],
                additionalProperties: false,
              },
            },
          },
        },
        responses: {
          "200": successResponse({}, "Interaction result.", false),
          "202": { $ref: "#/components/responses/InputRequired" },
          "401": { $ref: "#/components/responses/Problem" },
          ...problemResponses(),
        },
      },
      delete: {
        operationId: "cancelInteraction",
        summary: "Cancel a held legacy interaction",
        parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }, { $ref: "#/components/parameters/IdempotencyKey" }],
        responses: { "204": { description: "Cancelled." }, "401": { $ref: "#/components/responses/Problem" }, ...problemResponses() },
      },
    };
  }

  const artifact: OpenApiDocument = {
    openapi: "3.1.0",
    info: {
      title: "MCPtoAPI project",
      version: "0.0.0",
      description: "REST projection of the MCP capability snapshots identified by x-mcptoapi-project.",
    },
    jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema",
    tags: project.servers.map(({ slug, snapshot }) => ({
      name: slug,
      ...(snapshot.server.instructions === undefined ? {} : { description: snapshot.server.instructions }),
    })),
    paths,
    components,
    "x-mcptoapi-project": {
      snapshots: snapshotExtensions,
    },
  };
  return { artifact, routes } satisfies CompiledSurface<OpenApiDocument>;
});

export const restSurfaceCompiler: SurfaceCompiler<OpenApiDocument> = {
  surface: "rest-openapi",
  compile: compileRest,
};

/** Facet projection advertised by a compiled OpenAPI artifact, for the surface-kit conformance harness. */
export const openApiProjectedFacets = (artifact: OpenApiDocument, server: string): ReadonlySet<Facet> =>
  new Set(artifact["x-mcptoapi-project"].snapshots.find((snapshot) => snapshot.server === server)?.facets ?? []);
