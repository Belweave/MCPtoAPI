/**
 * The connector contract (ADR-0004). Owned by the orchestrator; T02 implements it, the gateway (T06), control
 * plane (T10) and lenses (T09) consume it. Change it only with an ADR note.
 *
 * One Effect service, `McpUpstream`, hides every protocol revision and transport. Callers never see the SDKs.
 */
import { Context, Schema } from "effect";
import type { Effect } from "effect";
import type { ProtocolVersion, ServerSnapshot } from "@mcptoapi/ir";

/** Where an upstream lives and how to authenticate to it. Credentials are already decrypted by the caller. */
export interface UpstreamTarget {
  readonly url: string;
  /** `auto` negotiates: server/discover (2026-07-28) -> initialize (streamable HTTP) -> legacy HTTP+SSE. */
  readonly transport?: "auto" | "streamable-http" | "sse" | "stdio";
  /** Pin the revision recorded in a snapshot to skip negotiation on the hot path. */
  readonly protocolVersion?: ProtocolVersion;
  /** Extra request headers, e.g. `Authorization: Bearer <token>` from the vault. */
  readonly headers?: Readonly<Record<string, string>>;
  /** stdio only (self-host): command line. */
  readonly command?: ReadonlyArray<string>;
}

/** MRTR (2026-07-28) and legacy server-initiated elicitation surface the same way. */
export interface InputRequired {
  readonly _tag: "InputRequired";
  /** Keyed requests exactly as the server sent them (elicitation/create params, etc.). */
  readonly inputRequests: Readonly<Record<string, unknown>>;
  /** Opaque continuation. For 2026 servers it is the server's `requestState`; for legacy servers a held-session handle. */
  readonly requestState: string;
}

export interface Complete<A> {
  readonly _tag: "Complete";
  /** The raw MCP result object, lossless (content, structuredContent, isError, _meta, ttlMs, cacheScope...). */
  readonly result: A;
}

export type Outcome<A> = Complete<A> | InputRequired;

/** Answers to a previous `InputRequired`, passed back on the retried call. */
export interface Continuation {
  readonly requestState: string;
  readonly inputResponses: Readonly<Record<string, unknown>>;
}

export class UpstreamUnreachable extends Schema.TaggedError<UpstreamUnreachable>()("UpstreamUnreachable", {
  url: Schema.String,
  reason: Schema.String,
}) {}

export class ProtocolMismatch extends Schema.TaggedError<ProtocolMismatch>()("ProtocolMismatch", {
  url: Schema.String,
  tried: Schema.Array(Schema.String),
}) {}

/** A JSON-RPC error from the server (not a tool `isError` result, which is a successful `Complete`). */
export class UpstreamError extends Schema.TaggedError<UpstreamError>()("UpstreamError", {
  code: Schema.Number,
  message: Schema.String,
  data: Schema.optionalKey(Schema.Unknown),
}) {}

/** 401 from the upstream. `resourceMetadata` is the RFC 9728 URL from WWW-Authenticate, when present. */
export class AuthRequired extends Schema.TaggedError<AuthRequired>()("AuthRequired", {
  url: Schema.String,
  resourceMetadata: Schema.optionalKey(Schema.String),
}) {}

export type ConnectorError = UpstreamUnreachable | ProtocolMismatch | UpstreamError | AuthRequired;

export type JsonObject = Readonly<Record<string, unknown>>;

/** The UpstreamError message for a held interaction that is unknown, already answered, cancelled or expired. */
export const continuationUnavailableMessage = "The continuation is unknown, already answered or expired";

export type TaskMethod = "tasks/get" | "tasks/update" | "tasks/cancel";

export class McpUpstream extends Context.Service<
  McpUpstream,
  {
    /** Full discovery into a lossless IR snapshot. Paginates every list. Records the negotiated revision. */
    readonly discover: (target: UpstreamTarget) => Effect.Effect<ServerSnapshot, ConnectorError>;
    readonly callTool: (
      target: UpstreamTarget,
      name: string,
      args: JsonObject,
      continuation?: Continuation,
    ) => Effect.Effect<Outcome<JsonObject>, ConnectorError>;
    readonly readResource: (target: UpstreamTarget, uri: string) => Effect.Effect<JsonObject, ConnectorError>;
    /** SEP-3415 polling escape hatch, lossless. Servers without the events extension fail as upstream errors. */
    readonly pollEvents: (
      target: UpstreamTarget,
      cursor: string | null,
      args: JsonObject,
    ) => Effect.Effect<JsonObject, ConnectorError>;
    readonly getPrompt: (
      target: UpstreamTarget,
      name: string,
      args: Readonly<Record<string, string>>,
    ) => Effect.Effect<JsonObject, ConnectorError>;
    readonly complete: (
      target: UpstreamTarget,
      ref: { readonly type: "ref/prompt"; readonly name: string } | { readonly type: "ref/resource"; readonly uri: string },
      argument: { readonly name: string; readonly value: string },
    ) => Effect.Effect<JsonObject, ConnectorError>;
    /** Raw tasks-extension operation (`tasks/get`, `tasks/update`, `tasks/cancel`), lossless. */
    readonly task: (target: UpstreamTarget, method: TaskMethod, params: JsonObject) => Effect.Effect<JsonObject, ConnectorError>;
    /** Releases a legacy held interaction. Stateless 2026 continuations have nothing to release. */
    readonly cancelContinuation: (target: UpstreamTarget, requestState: string) => Effect.Effect<void>;
  }
>()("@mcptoapi/connector/McpUpstream") {}
