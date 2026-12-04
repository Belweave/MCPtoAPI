/**
 * GraphQL surface compilation (ADR-0005). This module derives a schema and a route table;
 * it does not serve GraphQL and does not import the gateway.
 */
import { Effect } from "effect";
import {
  GraphQLBoolean,
  GraphQLInputObjectType,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLString,
  GraphQLUnionType,
  isNonNullType,
  isObjectType,
  isUnionType,
  printSchema,
} from "graphql";
import type {
  GraphQLFieldConfig,
  GraphQLInputType,
  GraphQLNullableInputType,
  GraphQLObjectType as GraphQLObjectTypeType,
} from "graphql";
import { facetsOf, httpSemantics, snapshotDigest } from "@mcptoapi/ir";
import type { Facet, JsonSchemaDocument, ServerSnapshot, Tool } from "@mcptoapi/ir";
import { SurfaceCompileError } from "@mcptoapi/surface-kit";
import type {
  CompiledSurface,
  MountedServer,
  RouteTableEntry,
  SurfaceCompiler,
  SurfaceProject,
  ToolOverride,
} from "@mcptoapi/surface-kit";
import { NameAllocator, pascalGraphqlName } from "./names.ts";
import { GraphqlSchemaMapper, jsonScalar, restoreInputPropertyNames } from "./schema-mapping.ts";
import {
  callRuntime,
  continuationArgument,
  subscriptionNotBoundError,
  toolPayload,
} from "./runtime.ts";

export interface GraphqlArtifact {
  readonly sdl: string;
  readonly schema: GraphQLSchema;
}

const readSemantics = httpSemantics({ readOnlyHint: true });

const continueInputType = new GraphQLInputObjectType({
  name: "ContinueInput",
  description: "Answers to a previous InputRequired branch.",
  fields: {
    requestState: { type: new GraphQLNonNull(GraphQLString) },
    inputResponses: { type: new GraphQLNonNull(jsonScalar) },
  },
});

const inputRequiredType = new GraphQLObjectType({
  name: "InputRequired",
  description: "The call needs more input before it can continue.",
  fields: {
    requestState: { type: new GraphQLNonNull(GraphQLString) },
    inputRequests: { type: new GraphQLNonNull(jsonScalar) },
  },
});

const pageInfoType = new GraphQLObjectType({
  name: "PageInfo",
  fields: {
    hasNextPage: { type: new GraphQLNonNull(GraphQLBoolean) },
    hasPreviousPage: { type: new GraphQLNonNull(GraphQLBoolean) },
    startCursor: { type: GraphQLString },
    endCursor: { type: GraphQLString },
  },
});

const nonNullInput = (type: GraphQLInputType): GraphQLInputType =>
  isNonNullType(type) ? type : new GraphQLNonNull(type as GraphQLNullableInputType);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The snapshot as seen through its mount: identical except `server.name` is the project's slug. */
const asMounted = ({ slug, snapshot }: MountedServer): ServerSnapshot =>
  snapshot.server.name === slug ? snapshot : { ...snapshot, server: { ...snapshot.server, name: slug } };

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

const templateExpression = /\{(\+?)([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)\}/gu;

const templateParameters = (uriTemplate: string): ReadonlyArray<{ readonly name: string; readonly allowReserved: boolean }> => {
  const parameters: Array<{ readonly name: string; readonly allowReserved: boolean }> = [];
  const seen = new Map<string, boolean>();
  for (const match of uriTemplate.matchAll(templateExpression)) {
    const name = match[2]!;
    const allowReserved = match[1] === "+";
    if (!seen.has(name)) {
      parameters.push({ name, allowReserved });
      seen.set(name, allowReserved);
    } else if (allowReserved && !seen.get(name)) {
      const index = parameters.findIndex((parameter) => parameter.name === name);
      if (index >= 0) parameters[index] = { name, allowReserved: true };
      seen.set(name, true);
    }
  }
  return parameters;
};

const completeInputSchema = (): JsonSchemaDocument => ({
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
});

const inputRootIsRequired = (schema: JsonSchemaDocument): boolean =>
  Array.isArray(schema.required) && schema.required.some((name) => typeof name === "string");

const invocationArgs = (inputType: GraphQLInputType, inputRequired: boolean) => ({
  input: {
    type: inputRequired ? nonNullInput(inputType) : inputType,
    description: "Tool input shaped from the upstream JSON Schema.",
  },
  continue: {
    type: continueInputType,
    description: "Continuation answers for a previous InputRequired result.",
  },
});

const isInputRequiredPayload = (value: unknown): boolean =>
  isRecord(value) && typeof value.requestState === "string" && isRecord(value.inputRequests);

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
      if (override.rename !== undefined && override.rename.length === 0) {
        return new SurfaceCompileError({ reason: "invalid-override", message: `Override rename for ${server}/${tool} must not be empty` });
      }
    }
  }
  return undefined;
};

interface PaginationArgs {
  readonly first?: number | undefined;
  readonly after?: string | undefined;
  readonly before?: string | undefined;
  readonly last?: number | undefined;
}

const cursorIndex = (cursor: string | undefined): number | undefined => {
  if (cursor === undefined || !cursor.startsWith("cursor:")) return undefined;
  const value = Number(cursor.slice("cursor:".length));
  return Number.isInteger(value) && value >= 0 ? value : undefined;
};

const paginate = <A>(items: ReadonlyArray<A>, args: PaginationArgs) => {
  let start = 0;
  let end = items.length;
  const after = cursorIndex(args.after);
  if (after !== undefined) start = Math.max(start, after + 1);
  const before = cursorIndex(args.before);
  if (before !== undefined) end = Math.min(end, before);
  if (args.first !== undefined && args.first >= 0) end = Math.min(end, start + args.first);
  if (args.last !== undefined && args.last >= 0) start = Math.max(start, end - args.last);
  const slice = items.slice(start, end);
  const edges = slice.map((node, offset) => ({ node, cursor: `cursor:${start + offset}` }));
  return {
    edges,
    pageInfo: {
      hasNextPage: end < items.length,
      hasPreviousPage: start > 0,
      startCursor: edges[0]?.cursor,
      endCursor: edges.at(-1)?.cursor,
    },
  };
};

interface CompileContext {
  readonly typeNames: NameAllocator;
  readonly mapper: GraphqlSchemaMapper;
  readonly queryRootNames: NameAllocator;
  readonly mutationRootNames: NameAllocator;
  readonly subscriptionRootNames: NameAllocator;
  readonly routes: RouteTableEntry[];
  readonly overrides: SurfaceProject["overrides"];
}

const toolInputOverride = (
  overrides: SurfaceProject["overrides"],
  server: string,
  tool: string,
): ToolOverride | undefined => overrides?.tools?.[server]?.[tool];

const compileToolField = (
  context: CompileContext,
  serverType: string,
  rootField: string,
  operation: "query" | "mutation",
  server: string,
  tool: Tool,
  override: ToolOverride | undefined,
  fieldName: string,
): GraphQLFieldConfig<unknown, unknown> | undefined => {
  if (override?.hide === true) return undefined;
  const exposedName = override?.rename ?? tool.name;
  const toolType = pascalGraphqlName(exposedName, "Tool");
  const inputType = context.mapper.inputFor(tool.inputSchema, `${serverType}${toolType}Input`);
  const outputHint = `${serverType}${toolType}Output`;
  const outputType = tool.outputSchema === undefined ? jsonScalar : context.mapper.outputFor(tool.outputSchema, outputHint);

  let outputMembers: ReadonlyArray<GraphQLObjectTypeType>;
  let payloadMode: "object" | "json";
  let outputUnion: GraphQLUnionType | undefined;
  if (isObjectType(outputType)) {
    outputMembers = [outputType];
    payloadMode = "object";
  } else if (isUnionType(outputType)) {
    outputMembers = outputType.getTypes();
    payloadMode = "object";
    outputUnion = outputType;
  } else {
    const wrapper = new GraphQLObjectType({
      name: context.typeNames.allocateType(outputHint),
      description: "JSON payload wrapper. GraphQL unions cannot contain scalar output directly.",
      fields: {
        value: { type: outputType },
      },
    });
    outputMembers = [wrapper];
    payloadMode = "json";
  }

  const resultType = new GraphQLUnionType({
    name: context.typeNames.allocateType(`${serverType}${toolType}Result`),
    types: [...outputMembers, inputRequiredType],
    resolveType: (value, graphqlContext, info) => {
      if (isInputRequiredPayload(value)) return inputRequiredType.name;
      if (outputUnion?.resolveType != null) return outputUnion.resolveType(value, graphqlContext, info, outputUnion);
      return outputMembers[0]!.name;
    },
  });

  const args = invocationArgs(inputType, inputRootIsRequired(tool.inputSchema));
  const config: GraphQLFieldConfig<unknown, unknown> = {
    type: resultType,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    args,
    resolve: async (_source, fieldArgs, graphqlContext) => {
      const continuation = continuationArgument(fieldArgs.continue);
      const input = restoreInputPropertyNames(inputType, fieldArgs.input) ?? {};
      const outcome = await callRuntime(graphqlContext, {
        server,
        kind: "tool",
        name: tool.name,
        input,
        ...(continuation === undefined ? {} : { continuation }),
      });
      return toolPayload(outcome, payloadMode, server, tool.name);
    },
    extensions: {
      mcptoapi: { server, kind: "tool", name: tool.name },
    },
  };

  const semantics = httpSemantics(tool.annotations);
  context.routes.push({
    method: semantics.method,
    path: `${operation}.${rootField}.${fieldName}`,
    server,
    kind: "tool",
    name: tool.name,
    inputSchema: tool.inputSchema,
    ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
    semantics,
  });
  return config;
};

interface ServerNamespace {
  readonly serverType: string;
  readonly queryRoot: string;
  readonly mutationRoot: string;
  readonly subscriptionRoot: string;
  readonly hasQuery: boolean;
  readonly hasMutation: boolean;
  readonly hasSubscription: boolean;
  readonly queryFields: Record<string, GraphQLFieldConfig<unknown, unknown>>;
  readonly mutationFields: Record<string, GraphQLFieldConfig<unknown, unknown>>;
  readonly subscriptionFields: Record<string, GraphQLFieldConfig<unknown, unknown>>;
}

const compileResources = (
  context: CompileContext,
  snapshot: ServerSnapshot,
  serverType: string,
  rootField: string,
  resourceRoot: string,
  fields: Record<string, GraphQLFieldConfig<unknown, unknown>>,
): void => {
  const server = snapshot.server.name;
  const resourceType = new GraphQLObjectType({
    name: context.typeNames.allocateType(`${serverType}Resource`),
    fields: {
      uri: { type: new GraphQLNonNull(GraphQLString) },
      name: { type: new GraphQLNonNull(GraphQLString) },
      title: { type: GraphQLString },
      description: { type: GraphQLString },
      mimeType: { type: GraphQLString },
      size: { type: GraphQLInt },
      json: {
        type: new GraphQLNonNull(jsonScalar),
        description: "The resource metadata exactly as recorded in the IR.",
        resolve: (source: unknown) => source,
      },
    },
  });
  const edgeType = new GraphQLObjectType({
    name: context.typeNames.allocateType(`${serverType}ResourceEdge`),
    fields: {
      node: { type: new GraphQLNonNull(resourceType) },
      cursor: { type: new GraphQLNonNull(GraphQLString) },
    },
  });
  const connectionType = new GraphQLObjectType({
    name: context.typeNames.allocateType(`${serverType}ResourceConnection`),
    fields: {
      edges: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(edgeType))) },
      pageInfo: { type: new GraphQLNonNull(pageInfoType) },
    },
  });

  const resourceFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {
    list: {
      type: new GraphQLNonNull(connectionType),
      description: "Relay-style connection over the resource metadata pinned in this snapshot.",
      args: {
        first: { type: GraphQLInt },
        after: { type: GraphQLString },
        before: { type: GraphQLString },
        last: { type: GraphQLInt },
      },
      resolve: (_source, args: PaginationArgs) => paginate(snapshot.resources, args),
    },
  };

  const resourceFieldNames = new NameAllocator("resource");
  resourceFieldNames.allocate("list");
  resourceFieldNames.allocate("resourceTemplates");
  for (const resource of snapshot.resources) {
    const fieldName = resourceFieldNames.allocate(resource.name);
    resourceFields[fieldName] = {
      type: jsonScalar,
      ...(resource.description === undefined ? {} : { description: resource.description }),
      args: { continue: { type: continueInputType } },
      resolve: async (_source, fieldArgs, graphqlContext) => {
        const continuation = continuationArgument(fieldArgs.continue);
        return await callRuntime(graphqlContext, {
          server,
          kind: "resource",
          name: resource.uri,
          ...(continuation === undefined ? {} : { continuation }),
        });
      },
      extensions: { mcptoapi: { server, kind: "resource", name: resource.uri } },
    };
    context.routes.push({
      method: "GET",
      path: `query.${rootField}.${resourceRoot}.${fieldName}`,
      server,
      kind: "resource",
      name: resource.uri,
      semantics: readSemantics,
    });
  }

  if (snapshot.resourceTemplates.length > 0) {
    const templateFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {};
    const templateFieldNames = new NameAllocator("resourceTemplate");
    for (const template of snapshot.resourceTemplates) {
      const inputSchema = generatedStringInput(
        templateParameters(template.uriTemplate).map(
          (parameter) => [parameter.name, { required: true, ...(parameter.allowReserved ? { allowReserved: true } : {}) }] as const,
        ),
      );
      const inputType = context.mapper.inputFor(inputSchema, `${serverType}${pascalGraphqlName(template.name, "ResourceTemplate")}Input`);
      const fieldName = templateFieldNames.allocate(template.name);
      templateFields[fieldName] = {
        type: jsonScalar,
        ...(template.description === undefined ? {} : { description: template.description }),
        args: invocationArgs(inputType, true),
        resolve: async (_source, fieldArgs, graphqlContext) => {
          const continuation = continuationArgument(fieldArgs.continue);
          return await callRuntime(graphqlContext, {
            server,
            kind: "resourceTemplate",
            name: template.uriTemplate,
            input: restoreInputPropertyNames(inputType, fieldArgs.input) ?? {},
            ...(continuation === undefined ? {} : { continuation }),
          });
        },
        extensions: { mcptoapi: { server, kind: "resourceTemplate", name: template.uriTemplate } },
      };
      context.routes.push({
        method: "GET",
        path: `query.${rootField}.${resourceRoot}.resourceTemplates.${fieldName}`,
        server,
        kind: "resourceTemplate",
        name: template.uriTemplate,
        inputSchema,
        semantics: readSemantics,
      });
    }
    const templatesType = new GraphQLObjectType({
      name: context.typeNames.allocateType(`${serverType}ResourceTemplates`),
      fields: templateFields,
    });
    resourceFields.resourceTemplates = {
      type: new GraphQLNonNull(templatesType),
      resolve: () => ({}),
    };
  }

  const resourcesType = new GraphQLObjectType({
    name: context.typeNames.allocateType(`${serverType}Resources`),
    fields: resourceFields,
  });
  fields[resourceRoot] = {
    type: new GraphQLNonNull(resourcesType),
    description: "Resource reads plus a Relay-style connection over snapshot resource metadata.",
    resolve: () => ({}),
  };
};

const compilePrompts = (
  context: CompileContext,
  snapshot: ServerSnapshot,
  serverType: string,
  rootField: string,
  promptRoot: string,
  fields: Record<string, GraphQLFieldConfig<unknown, unknown>>,
): void => {
  const server = snapshot.server.name;
  const promptFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {};
  const promptFieldNames = new NameAllocator("prompt");
  for (const prompt of snapshot.prompts) {
    const inputSchema = generatedStringInput(
      (prompt.arguments ?? []).map((argument) => [
        argument.name,
        { ...(argument.description === undefined ? {} : { description: argument.description }), required: argument.required ?? false },
      ] as const),
    );
    const inputType = context.mapper.inputFor(inputSchema, `${serverType}${pascalGraphqlName(prompt.name, "Prompt")}Input`);
    const fieldName = promptFieldNames.allocate(prompt.name);
    promptFields[fieldName] = {
      type: jsonScalar,
      ...(prompt.description === undefined ? {} : { description: prompt.description }),
      args: invocationArgs(inputType, inputRootIsRequired(inputSchema)),
      resolve: async (_source, fieldArgs, graphqlContext) => {
        const continuation = continuationArgument(fieldArgs.continue);
        return await callRuntime(graphqlContext, {
          server,
          kind: "prompt",
          name: prompt.name,
          input: restoreInputPropertyNames(inputType, fieldArgs.input) ?? {},
          ...(continuation === undefined ? {} : { continuation }),
        });
      },
      extensions: { mcptoapi: { server, kind: "prompt", name: prompt.name } },
    };
    context.routes.push({
      method: "GET",
      path: `query.${rootField}.${promptRoot}.${fieldName}`,
      server,
      kind: "prompt",
      name: prompt.name,
      inputSchema,
      semantics: readSemantics,
    });
  }
  const promptsType = new GraphQLObjectType({
    name: context.typeNames.allocateType(`${serverType}Prompts`),
    fields: promptFields,
  });
  fields[promptRoot] = {
    type: new GraphQLNonNull(promptsType),
    resolve: () => ({}),
  };
};

const compileComplete = (
  context: CompileContext,
  snapshot: ServerSnapshot,
  serverType: string,
  rootField: string,
  completeRoot: string,
  fields: Record<string, GraphQLFieldConfig<unknown, unknown>>,
): void => {
  const server = snapshot.server.name;
  const inputSchema = completeInputSchema();
  const inputType = context.mapper.inputFor(inputSchema, `${serverType}CompleteInput`);
  fields[completeRoot] = {
    type: jsonScalar,
    description: "Complete a prompt or resource argument.",
    args: invocationArgs(inputType, true),
    resolve: async (_source, fieldArgs, graphqlContext) => {
      const continuation = continuationArgument(fieldArgs.continue);
      return await callRuntime(graphqlContext, {
        server,
        kind: "complete",
        name: "complete",
        input: restoreInputPropertyNames(inputType, fieldArgs.input) ?? {},
        ...(continuation === undefined ? {} : { continuation }),
      });
    },
    extensions: { mcptoapi: { server, kind: "complete", name: "complete" } },
  };
  context.routes.push({
    method: "GET",
    path: `query.${rootField}.${completeRoot}`,
    server,
    kind: "complete",
    name: "complete",
    inputSchema,
    semantics: readSemantics,
  });
};

const compileServerNamespace = (
  context: CompileContext,
  mounted: MountedServer,
): ServerNamespace => {
  const snapshot = asMounted(mounted);
  const server = snapshot.server.name;
  const serverType = context.typeNames.allocateType(server);
  const queryRoot = context.queryRootNames.allocate(server);
  const mutationRoot = context.mutationRootNames.allocate(server);
  const subscriptionRoot = context.subscriptionRootNames.allocate(server);
  const queryFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {};
  const mutationFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {};
  const subscriptionFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {};
  const facets = facetsOf(snapshot);
  const queryFieldNames = new NameAllocator("tool");
  const mutationFieldNames = new NameAllocator("tool");
  queryFieldNames.allocate("_empty");
  mutationFieldNames.allocate("_empty");

  if (facets.has("tools")) {
    for (const tool of snapshot.tools) {
      const operation = httpSemantics(tool.annotations).graphql;
      const override = toolInputOverride(context.overrides, server, tool.name);
      if (override?.hide === true) continue;
      const exposedName = override?.rename ?? tool.name;
      const allocator = operation === "query" ? queryFieldNames : mutationFieldNames;
      const fieldName = allocator.allocate(exposedName);
      const config = compileToolField(
        context,
        serverType,
        operation === "query" ? queryRoot : mutationRoot,
        operation,
        server,
        tool,
        override,
        fieldName,
      );
      if (config === undefined) continue;
      const target = operation === "query" ? queryFields : mutationFields;
      target[fieldName] = config;
    }
  }

  if (facets.has("resources") || facets.has("resourceTemplates")) {
    const resourceRoot = queryFieldNames.allocate("resources");
    compileResources(context, snapshot, serverType, queryRoot, resourceRoot, queryFields);
  }
  if (facets.has("prompts")) {
    const promptRoot = queryFieldNames.allocate("prompts");
    compilePrompts(context, snapshot, serverType, queryRoot, promptRoot, queryFields);
  }
  if (facets.has("completions")) {
    const completeRoot = queryFieldNames.allocate("complete");
    compileComplete(context, snapshot, serverType, queryRoot, completeRoot, queryFields);
  }

  if (facets.has("events")) {
    const eventFieldNames = new NameAllocator("event");
    eventFieldNames.allocate("_empty");
    for (const event of snapshot.events) {
      const eventType = pascalGraphqlName(event.name, "Event");
      const inputType = context.mapper.inputFor(event.inputSchema, `${serverType}${eventType}Input`);
      const payloadType = context.mapper.outputFor(event.payloadSchema, `${serverType}${eventType}Payload`);
      const fieldName = eventFieldNames.allocate(event.name);
      subscriptionFields[fieldName] = {
        type: payloadType,
        ...(event.description === undefined ? {} : { description: event.description }),
        args: {
          input: { type: inputRootIsRequired(event.inputSchema) ? nonNullInput(inputType) : inputType },
        },
        subscribe: (_source, fieldArgs, graphqlContext) => {
          const subscribe = isRecord(graphqlContext) && isRecord(graphqlContext.mcptoapi) ? graphqlContext.mcptoapi.subscribe : undefined;
          if (typeof subscribe !== "function") throw subscriptionNotBoundError();
          return subscribe({
            server,
            kind: "event",
            name: event.name,
            input: restoreInputPropertyNames(inputType, fieldArgs.input) ?? {},
          });
        },
        resolve: (payload) => payload,
        extensions: { mcptoapi: { server, kind: "event", name: event.name } },
      };
    }
  }

  if (Object.keys(queryFields).length === 0) queryFields._empty = { type: jsonScalar };
  if (Object.keys(mutationFields).length === 0) mutationFields._empty = { type: jsonScalar };
  if (Object.keys(subscriptionFields).length === 0) subscriptionFields._empty = { type: jsonScalar };

  const hasQuery = Object.keys(queryFields).some((key) => key !== "_empty");
  const hasMutation = Object.keys(mutationFields).some((key) => key !== "_empty");
  const hasSubscription = Object.keys(subscriptionFields).some((key) => key !== "_empty");
  return {
    serverType,
    queryRoot,
    mutationRoot,
    subscriptionRoot,
    hasQuery,
    hasMutation,
    hasSubscription,
    queryFields,
    mutationFields,
    subscriptionFields,
  };
};

export const compileGraphql = Effect.fnUntraced(function* (project: SurfaceProject) {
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

  const typeNames = new NameAllocator("Type");
  for (const reserved of ["JSON", "ContinueInput", "InputRequired", "PageInfo", "Query", "Mutation", "Subscription"]) {
    typeNames.allocate(reserved);
  }
  const context: CompileContext = {
    typeNames,
    mapper: new GraphqlSchemaMapper((wanted) => typeNames.allocateType(wanted)),
    queryRootNames: new NameAllocator("server"),
    mutationRootNames: new NameAllocator("server"),
    subscriptionRootNames: new NameAllocator("server"),
    routes: [],
    overrides: project.overrides,
  };

  context.queryRootNames.allocate("_empty");
  context.mutationRootNames.allocate("_empty");
  context.subscriptionRootNames.allocate("_empty");

  const queryRootFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {};
  const mutationRootFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {};
  const subscriptionRootFields: Record<string, GraphQLFieldConfig<unknown, unknown>> = {};
  const snapshotExtensions: Array<{
    readonly server: string;
    readonly version: string;
    readonly protocolVersion: string;
    readonly digest: string;
    readonly facets: ReadonlyArray<Facet>;
  }> = [];

  for (const mounted of project.servers) {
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

    const namespace = compileServerNamespace(context, mounted);
    if (namespace.hasQuery) {
      const namespaceType = new GraphQLObjectType({
        name: context.typeNames.allocateType(`${namespace.serverType}Query`),
        fields: namespace.queryFields,
      });
      queryRootFields[namespace.queryRoot] = {
        type: new GraphQLNonNull(namespaceType),
        ...(snapshot.server.instructions === undefined ? {} : { description: snapshot.server.instructions }),
        resolve: () => ({}),
      };
    }
    if (namespace.hasMutation) {
      const namespaceType = new GraphQLObjectType({
        name: context.typeNames.allocateType(`${namespace.serverType}Mutation`),
        fields: namespace.mutationFields,
      });
      mutationRootFields[namespace.mutationRoot] = {
        type: new GraphQLNonNull(namespaceType),
        ...(snapshot.server.instructions === undefined ? {} : { description: snapshot.server.instructions }),
        resolve: () => ({}),
      };
    }
    if (namespace.hasSubscription) {
      const namespaceType = new GraphQLObjectType({
        name: context.typeNames.allocateType(`${namespace.serverType}Subscription`),
        fields: namespace.subscriptionFields,
      });
      subscriptionRootFields[namespace.subscriptionRoot] = {
        type: new GraphQLNonNull(namespaceType),
        ...(snapshot.server.instructions === undefined ? {} : { description: snapshot.server.instructions }),
        resolve: () => ({}),
      };
    }
  }

  if (Object.keys(queryRootFields).length === 0) queryRootFields._empty = { type: jsonScalar };
  const queryType = new GraphQLObjectType({ name: "Query", fields: queryRootFields });
  const mutationType = Object.keys(mutationRootFields).length === 0
    ? undefined
    : new GraphQLObjectType({ name: "Mutation", fields: mutationRootFields });
  const subscriptionType = Object.keys(subscriptionRootFields).length === 0
    ? undefined
    : new GraphQLObjectType({ name: "Subscription", fields: subscriptionRootFields });

  const schema = new GraphQLSchema({
    query: queryType,
    mutation: mutationType,
    subscription: subscriptionType,
    types: [jsonScalar, continueInputType, inputRequiredType, pageInfoType],
    extensions: {
      mcptoapi: {
        snapshots: snapshotExtensions,
      },
    },
  });
  const artifact: GraphqlArtifact = { sdl: printSchema(schema), schema };
  return { artifact, routes: context.routes } satisfies CompiledSurface<GraphqlArtifact>;
});

/** Facet projection advertised by a compiled GraphQL artifact, for the surface-kit conformance harness. */
export const graphqlProjectedFacets = (artifact: GraphqlArtifact, server: string): ReadonlySet<Facet> => {
  const metadata = artifact.schema.extensions.mcptoapi;
  if (!isRecord(metadata) || !Array.isArray(metadata.snapshots)) return new Set();
  const snapshot = metadata.snapshots.find((entry) => isRecord(entry) && entry.server === server);
  if (!isRecord(snapshot) || !Array.isArray(snapshot.facets)) return new Set();
  return new Set(snapshot.facets as ReadonlyArray<Facet>);
};

export const graphqlSurfaceCompiler: SurfaceCompiler<GraphqlArtifact> = {
  surface: "graphql",
  compile: compileGraphql,
};
