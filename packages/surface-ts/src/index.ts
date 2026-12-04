/**
 * TypeScript client surface (ADR-0005). The artifact is one dependency-free `.ts` source file;
 * server-supplied schemas stay opaque in the IR and are projected here, never rewritten upstream.
 */
import { Effect, Predicate } from "effect";
import { httpSemantics, snapshotDigest } from "@mcptoapi/ir";
import type { JsonSchemaDocument, ServerSnapshot } from "@mcptoapi/ir";
import { SurfaceCompileError } from "@mcptoapi/surface-kit";
import type { CompiledSurface, RouteTableEntry, SurfaceCompiler, SurfaceProject } from "@mcptoapi/surface-kit";

const isRecord = (value: unknown): value is Record<string, unknown> => Predicate.isObject(value) && !Array.isArray(value);

const quote = (value: string) => JSON.stringify(value);
const identifier = (value: string, fallback: string) => {
  const cleaned = value.replace(/[^A-Za-z0-9]+/gu, " ").trim().split(/\s+/u).filter(Boolean);
  const base = cleaned.length === 0 ? fallback : cleaned.map((part) => part[0]!.toUpperCase() + part.slice(1)).join("");
  const prefixed = /^[A-Za-z_]/u.test(base) ? base : `_${base}`;
  return prefixed.replace(/[^A-Za-z0-9_]/gu, "_");
};
const camelIdentifier = (value: string, fallback: string) => {
  const pascal = identifier(value, fallback);
  return (pascal[0] === "_" ? pascal : pascal[0]!.toLowerCase() + pascal.slice(1)).replace(/[^A-Za-z0-9_]/gu, "_");
};
const propertyName = (name: string) => /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(name) ? name : quote(name);

const union = (types: ReadonlyArray<string>) => types.length === 0 ? "unknown" : types.join(" | ");

/** Project a useful compile-time type from a JSON Schema document. Unknown or unsupported keywords mean `unknown`. */
export const typeScriptTypeOf = (schema: JsonSchemaDocument | undefined): string => {
  if (schema === undefined) return "unknown";
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return union(schema.enum.map((value) => value === null ? "null" : typeof value === "string" ? quote(value) : typeof value === "number" || typeof value === "boolean" ? String(value) : "unknown"));
  }
  if ("const" in schema) {
    const value = schema.const;
    return value === null ? "null" : typeof value === "string" ? quote(value) : typeof value === "number" || typeof value === "boolean" ? String(value) : "unknown";
  }
  for (const key of ["oneOf", "anyOf"] as const) {
    const choices = schema[key];
    if (Array.isArray(choices)) return union(choices.map((choice) => isRecord(choice) ? typeScriptTypeOf(choice as JsonSchemaDocument) : "unknown"));
  }
  const allOf = schema.allOf;
  if (Array.isArray(allOf) && allOf.length > 0) {
    return allOf.map((choice) => isRecord(choice) ? `(${typeScriptTypeOf(choice as JsonSchemaDocument)})` : "unknown").join(" & ");
  }
  const type = schema.type;
  if (type === "string") return "string";
  if (type === "number" || type === "integer") return "number";
  if (type === "boolean") return "boolean";
  if (type === "null") return "null";
  if (type === "array") {
    return `ReadonlyArray<${isRecord(schema.items) ? typeScriptTypeOf(schema.items as JsonSchemaDocument) : "unknown"}>`;
  }
  if (type === "object" || isRecord(schema.properties)) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const required = new Set(Array.isArray(schema.required) ? schema.required.filter((name): name is string => typeof name === "string") : []);
    const entries = Object.entries(properties).map(([name, child]) =>
      `${propertyName(name)}${required.has(name) ? "" : "?"}: ${isRecord(child) ? typeScriptTypeOf(child as JsonSchemaDocument) : "unknown"}`
    );
    if (entries.length === 0) return schema.additionalProperties === false ? "Record<string, never>" : "Record<string, unknown>";
    return `{ ${entries.join("; ")} }`;
  }
  return "unknown";
};

interface OperationRow {
  readonly server: string;
  readonly tool: string;
  readonly method: string;
  readonly path: string;
  readonly inputType: string;
  readonly outputType: string;
  readonly typePrefix: string;
}

const pathFor = (server: string, tool: string) => `/v1/${encodeURIComponent(server)}/${encodeURIComponent(tool)}`;

const collectOperations = (project: SurfaceProject): ReadonlyArray<OperationRow> => {
  const usedTypes = new Set<string>();
  const rows: OperationRow[] = [];
  for (const mounted of project.servers) {
    for (const tool of mounted.snapshot.tools) {
      let typePrefix = identifier(`${mounted.slug}_${tool.name}`, "Tool");
      for (let suffix = 2; usedTypes.has(typePrefix); suffix++) typePrefix = `${identifier(`${mounted.slug}_${tool.name}`, "Tool")}_${suffix}`;
      usedTypes.add(typePrefix);
      rows.push({
        server: mounted.slug,
        tool: tool.name,
        method: httpSemantics(tool.annotations).method,
        path: pathFor(mounted.slug, tool.name),
        inputType: `${typePrefix}Input`,
        outputType: `${typePrefix}Output`,
        typePrefix,
      });
    }
  }
  return rows;
};

const routesOf = (project: SurfaceProject): ReadonlyArray<RouteTableEntry> =>
  project.servers.flatMap((mounted) =>
    mounted.snapshot.tools.map((tool) => {
      const semantics = httpSemantics(tool.annotations);
      return {
        method: semantics.method,
        path: pathFor(mounted.slug, tool.name),
        server: mounted.slug,
        kind: "tool" as const,
        name: tool.name,
        inputSchema: tool.inputSchema,
        ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
        semantics,
      } satisfies RouteTableEntry;
    })
  );

/** Render the standalone TypeScript client. It speaks the REST surface compiled from the same IR semantics. */
export const renderTypeScriptClient = (project: SurfaceProject, digests: Readonly<Record<string, string>>): string => {
  const operations = collectOperations(project);
  const byServer = new Map<string, ServerSnapshot>();
  for (const mounted of project.servers) byServer.set(mounted.slug, mounted.snapshot);
  const schemaTypes = operations.flatMap((operation) => {
    const snapshot = byServer.get(operation.server)!;
    const tool = snapshot.tools.find((candidate) => candidate.name === operation.tool)!;
    return [
      `export type ${operation.inputType} = ${typeScriptTypeOf(tool.inputSchema)};`,
      `export type ${operation.outputType} = ${typeScriptTypeOf(tool.outputSchema)};`,
    ];
  });
  const operationEntries = operations.map((operation) =>
    `  ${quote(`${operation.server}/${operation.tool}`)}: { method: ${quote(operation.method)}, path: ${quote(operation.path)} },`
  ).join("\n");
  const inputMap = operations.map((operation) => `  ${quote(`${operation.server}/${operation.tool}`)}: ${operation.inputType};`).join("\n");
  const outputMap = operations.map((operation) => `  ${quote(`${operation.server}/${operation.tool}`)}: ${operation.outputType};`).join("\n");
  const usedMethods = new Set<string>();
  const namedMethods: string[] = [];
  for (const operation of operations) {
    const base = camelIdentifier(`${operation.server}_${operation.tool}`, "callTool");
    let name = base;
    for (let suffix = 2; usedMethods.has(name); suffix++) name = `${base}_${suffix}`;
    usedMethods.add(name);
    namedMethods.push(
      `  ${name}(input: ${operation.inputType}, init?: CallInit): Promise<${operation.outputType}> {\n` +
      `    return this.call(${quote(`${operation.server}/${operation.tool}`)}, input, init);\n` +
      `  }`,
    );
  }
  const metadata = project.servers.map((mounted) => ({
    server: mounted.slug,
    upstreamName: mounted.snapshot.server.name,
    version: mounted.snapshot.server.version,
    protocolVersion: mounted.snapshot.protocolVersion,
    snapshotDigest: digests[mounted.slug],
  }));
  return `/* eslint-disable */\n/**\n * Generated by mcptoapi gen ts. Do not edit by hand.\n * Snapshots: ${quote(JSON.stringify(metadata))}\n */\n\n` +
    `export interface ProblemDetails {\n  readonly type?: string;\n  readonly title?: string;\n  readonly status?: number;\n  readonly detail?: string;\n  readonly [key: string]: unknown;\n}\n\n` +
    `export class McpToApiError extends Error {\n  readonly status: number;\n  readonly problem: ProblemDetails | undefined;\n\n  constructor(status: number, problem: ProblemDetails | undefined, body: string) {\n    super(problem?.detail ?? problem?.title ?? \`MCPtoAPI request failed with HTTP \${status}\`);\n    this.name = "McpToApiError";\n    this.status = status;\n    this.problem = problem;\n    if (problem === undefined && body.length > 0) this.message = body;\n  }\n}\n\n` +
    `${schemaTypes.join("\n")}\n\n` +
    `export interface ToolInputMap {\n${inputMap}\n}\n\nexport interface ToolOutputMap {\n${outputMap}\n}\n\n` +
    `export type ToolName = keyof ToolInputMap;\n\n` +
    `export interface ClientOptions {\n  readonly baseUrl: string;\n  readonly apiKey?: string;\n  readonly fetch?: typeof fetch;\n  readonly headers?: Readonly<Record<string, string>>;\n}\n\n` +
    `export interface CallInit {\n  readonly idempotencyKey?: string;\n  readonly headers?: Readonly<Record<string, string>>;\n}\n\n` +
    `const operations = {\n${operationEntries}\n} as const;\n\n` +
    `export class McpToApiClient {\n  readonly #baseUrl: string;\n  readonly #apiKey: string | undefined;\n  readonly #fetch: typeof fetch;\n  readonly #headers: Readonly<Record<string, string>>;\n\n` +
    `  constructor(options: ClientOptions) {\n    this.#baseUrl = options.baseUrl.replace(/\\/+$/u, "");\n    this.#apiKey = options.apiKey;\n    this.#fetch = options.fetch ?? fetch;\n    this.#headers = options.headers ?? {};\n  }\n\n` +
    `  async call<Name extends ToolName>(name: Name, input: ToolInputMap[Name], init: CallInit = {}): Promise<ToolOutputMap[Name]> {\n` +
    `    const operation = operations[name];\n    const url = new URL(\`\${this.#baseUrl}\${operation.path}\`);\n    const headers: Record<string, string> = { ...this.#headers, ...init.headers };\n    if (this.#apiKey !== undefined) headers.authorization = \`Bearer \${this.#apiKey}\`;\n    if (init.idempotencyKey !== undefined) headers["idempotency-key"] = init.idempotencyKey;\n    let body: string | undefined;\n    if (operation.method === "GET") {\n      url.searchParams.set("input", JSON.stringify(input));\n    } else {\n      headers["content-type"] = "application/json";\n      body = JSON.stringify(input);\n    }\n` +
    `    const response = await this.#fetch(url, { method: operation.method, headers, ...(body === undefined ? {} : { body }) });\n` +
    `    if (!response.ok) {\n      const text = await response.text();\n      let problem: ProblemDetails | undefined;\n      try {\n        const parsed: unknown = JSON.parse(text);\n        if (typeof parsed === "object" && parsed !== null) problem = parsed as ProblemDetails;\n      } catch {\n        // Non-JSON errors are represented by the status and body.\n      }\n      throw new McpToApiError(response.status, problem, text);\n    }\n` +
    `    if (response.status === 204) return undefined as ToolOutputMap[Name];\n    return await response.json() as ToolOutputMap[Name];\n  }\n\n` +
    `${namedMethods.join("\n\n")}\n}\n\n` +
    `export const createClient = (options: ClientOptions): McpToApiClient => new McpToApiClient(options);\n`;
};

/** Compile the TypeScript client surface. Routes mirror the canonical REST tool projection for conformance checks. */
export const compileTsClient = Effect.fnUntraced(function* (project: SurfaceProject) {
  const seen = new Set<string>();
  for (const mounted of project.servers) {
    if (seen.has(mounted.slug)) {
      return yield* new SurfaceCompileError({
        reason: "duplicate-server",
        message: `Two servers are mounted as ${mounted.slug}`,
      });
    }
    seen.add(mounted.slug);
  }
  const digestEntries: Array<readonly [string, string]> = [];
  for (const mounted of project.servers) {
    digestEntries.push([mounted.slug, yield* snapshotDigest(mounted.snapshot)] as const);
  }
  return {
    artifact: renderTypeScriptClient(project, Object.fromEntries(digestEntries)),
    routes: routesOf(project),
  } satisfies CompiledSurface<string>;
});

export const TypeScriptClientSurface: SurfaceCompiler<string> = {
  surface: "ts-client",
  compile: compileTsClient,
};
