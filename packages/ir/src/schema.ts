/**
 * Capability IR v0: a lossless model of what one MCP server advertises.
 *
 * Rules (ADR-0002):
 * - Lossless: every field the server sent is kept, including unknown `_meta` and extension payloads.
 * - JSON Schemas from the server are opaque documents (JSON Schema 2020-12); the IR never rewrites them.
 * - Surfaces light up from advertised capabilities only (see `tiers.ts`), never from guesses.
 */
import { Schema } from "effect";

/** Every protocol revision the connector negotiates (ADR-0004). Newest last. */
export const ProtocolVersion = Schema.Literals([
  "2024-11-05",
  "2025-03-26",
  "2025-06-18",
  "2025-11-25",
  "2026-07-28",
]);
export type ProtocolVersion = typeof ProtocolVersion.Type;

/** An opaque JSON Schema document as sent by the server. */
export const JsonSchemaDocument = Schema.Record(Schema.String, Schema.Unknown);
export type JsonSchemaDocument = typeof JsonSchemaDocument.Type;

/** Opaque `_meta` / extension payloads, preserved verbatim. */
export const Meta = Schema.Record(Schema.String, Schema.Unknown);

/**
 * Every object the server sends is open: known fields are typed, unknown fields (new spec fields such as `icons` or
 * `execution`, vendor additions) are kept verbatim. A closed struct would silently drop them and break losslessness.
 */
const open = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Unknown)]);

export const ToolAnnotations = open({
  title: Schema.optionalKey(Schema.String),
  readOnlyHint: Schema.optionalKey(Schema.Boolean),
  destructiveHint: Schema.optionalKey(Schema.Boolean),
  idempotentHint: Schema.optionalKey(Schema.Boolean),
  openWorldHint: Schema.optionalKey(Schema.Boolean),
});
export type ToolAnnotations = typeof ToolAnnotations.Type;

export const Tool = open({
  name: Schema.NonEmptyString,
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  inputSchema: JsonSchemaDocument,
  outputSchema: Schema.optionalKey(JsonSchemaDocument),
  annotations: Schema.optionalKey(ToolAnnotations),
  _meta: Schema.optionalKey(Meta),
});
export type Tool = typeof Tool.Type;

export const Resource = open({
  uri: Schema.NonEmptyString,
  name: Schema.String,
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  mimeType: Schema.optionalKey(Schema.String),
  size: Schema.optionalKey(Schema.Number),
  _meta: Schema.optionalKey(Meta),
});
export type Resource = typeof Resource.Type;

export const ResourceTemplate = open({
  uriTemplate: Schema.NonEmptyString,
  name: Schema.String,
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  mimeType: Schema.optionalKey(Schema.String),
  _meta: Schema.optionalKey(Meta),
});
export type ResourceTemplate = typeof ResourceTemplate.Type;

export const PromptArgument = open({
  name: Schema.NonEmptyString,
  description: Schema.optionalKey(Schema.String),
  required: Schema.optionalKey(Schema.Boolean),
});

export const Prompt = open({
  name: Schema.NonEmptyString,
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  arguments: Schema.optionalKey(Schema.Array(PromptArgument)),
  _meta: Schema.optionalKey(Meta),
});
export type Prompt = typeof Prompt.Type;

/** `io.modelcontextprotocol/events` event types (SEP-3415). */
export const EventDelivery = Schema.Literals(["poll", "push", "webhook"]);
export const EventType = open({
  name: Schema.NonEmptyString,
  description: Schema.optionalKey(Schema.String),
  inputSchema: JsonSchemaDocument,
  payloadSchema: JsonSchemaDocument,
  delivery: Schema.Array(EventDelivery),
  _meta: Schema.optionalKey(Meta),
});
export type EventType = typeof EventType.Type;

/** Capabilities exactly as negotiated; `extensions` keyed by identifier (e.g. `io.modelcontextprotocol/ui`). */
export const Capabilities = open({
  tools: Schema.optionalKey(open({ listChanged: Schema.optionalKey(Schema.Boolean) })),
  resources: Schema.optionalKey(
    open({
      subscribe: Schema.optionalKey(Schema.Boolean),
      listChanged: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  prompts: Schema.optionalKey(open({ listChanged: Schema.optionalKey(Schema.Boolean) })),
  completions: Schema.optionalKey(Meta),
  logging: Schema.optionalKey(Meta),
  extensions: Schema.optionalKey(Schema.Record(Schema.String, Meta)),
});
export type Capabilities = typeof Capabilities.Type;

export const ServerInfo = open({
  name: Schema.NonEmptyString,
  version: Schema.String,
  title: Schema.optionalKey(Schema.String),
  instructions: Schema.optionalKey(Schema.String),
});

/** One immutable observation of one upstream server. Content-addressed by `snapshotDigest`. */
export const ServerSnapshot = Schema.Struct({
  ir: Schema.Literal("mcptoapi.ir/v0"),
  server: ServerInfo,
  protocolVersion: ProtocolVersion,
  capabilities: Capabilities,
  tools: Schema.Array(Tool),
  resources: Schema.Array(Resource),
  resourceTemplates: Schema.Array(ResourceTemplate),
  prompts: Schema.Array(Prompt),
  events: Schema.Array(EventType),
});
export type ServerSnapshot = typeof ServerSnapshot.Type;

export const decodeServerSnapshot = Schema.decodeUnknownEffect(ServerSnapshot);

/** The IR as a JSON Schema 2020-12 document: the open spec published at mcptoapi.com/ir/v0 (ADR-0002). */
export const irJsonSchema = () => Schema.toJsonSchemaDocument(ServerSnapshot);
