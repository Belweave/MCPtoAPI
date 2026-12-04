/**
 * Gateway domain errors and their stable RFC 9457 catalog (docs/errors.md). Errors are yielded, never thrown.
 */
import { Schema } from "effect";
import type { ProblemDetails } from "effect/http/ProblemDetails";

export class MissingOrInvalidKey extends Schema.TaggedError<MissingOrInvalidKey>()("MissingOrInvalidKey", {
  reason: Schema.String,
}) {}

export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {
  reason: Schema.String,
  detail: Schema.String,
}) {}

export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", {
  retryAfterSeconds: Schema.Number,
}) {}

export class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", {
  issues: Schema.Array(Schema.String),
}) {}

export class RouteNotFound extends Schema.TaggedError<RouteNotFound>()("RouteNotFound", {
  method: Schema.String,
  path: Schema.String,
}) {}

export class SnapshotMissing extends Schema.TaggedError<SnapshotMissing>()("SnapshotMissing", {
  digest: Schema.String,
}) {}

export class CredentialUnavailable extends Schema.TaggedError<CredentialUnavailable>()("CredentialUnavailable", {
  connectUrl: Schema.String,
}) {}

export class ToolFailed extends Schema.TaggedError<ToolFailed>()("ToolFailed", {
  detail: Schema.String,
  content: Schema.Unknown,
}) {}

export class UpstreamFailure extends Schema.TaggedError<UpstreamFailure>()("UpstreamFailure", {
  kind: Schema.String,
  message: Schema.String,
}) {}

export class CompileFailure extends Schema.TaggedError<CompileFailure>()("CompileFailure", {
  message: Schema.String,
}) {}

export class InvalidContinuation extends Schema.TaggedError<InvalidContinuation>()("InvalidContinuation", {
  reason: Schema.String,
}) {}

export class ContinuationUnavailable extends Schema.TaggedError<ContinuationUnavailable>()("ContinuationUnavailable", {
  reason: Schema.String,
}) {}

export class SamplingNotSupported extends Schema.TaggedError<SamplingNotSupported>()("SamplingNotSupported", {
  detail: Schema.String,
}) {}

export type GatewayError =
  | MissingOrInvalidKey
  | Forbidden
  | RateLimited
  | InvalidInput
  | RouteNotFound
  | SnapshotMissing
  | CredentialUnavailable
  | ToolFailed
  | UpstreamFailure
  | CompileFailure
  | InvalidContinuation
  | ContinuationUnavailable
  | SamplingNotSupported;

export const problemType = (slug: string) => `https://mcptoapi.com/problems/${slug}` as const;

export const toProblem = (error: GatewayError): ProblemDetails => {
  switch (error._tag) {
    case "MissingOrInvalidKey":
      return {
        type: problemType("missing-or-invalid-key"),
        status: 401,
        title: "Missing or invalid API key",
        detail: error.reason,
      };
    case "Forbidden":
      return { type: problemType("forbidden"), status: 403, title: "Forbidden", detail: error.detail, reason: error.reason };
    case "RateLimited":
      return {
        type: problemType("rate-limited"),
        status: 429,
        title: "Rate limit exceeded",
        detail: "Retry after the delay named by Retry-After.",
      };
    case "InvalidInput":
      return { type: problemType("invalid-input"), status: 400, title: "Invalid input", issues: error.issues };
    case "RouteNotFound":
      return {
        type: problemType("route-not-found"),
        status: 404,
        title: "Route not found",
        detail: `${error.method} ${error.path} is not served by this project`,
      };
    case "SnapshotMissing":
      return {
        type: problemType("snapshot-missing"),
        status: 500,
        title: "Snapshot missing",
        detail: `No immutable snapshot is stored for ${error.digest}`,
      };
    case "CredentialUnavailable":
      return {
        type: problemType("credential-missing"),
        status: 401,
        title: "Upstream credential missing",
        connectUrl: error.connectUrl,
      };
    case "ToolFailed":
      return { type: problemType("tool-error"), status: 502, title: "Upstream tool error", detail: error.detail, content: error.content };
    case "UpstreamFailure":
      return {
        type: problemType(error.kind),
        status: 502,
        title: "Upstream call failed",
        detail: error.message,
      };
    case "CompileFailure":
      return { type: problemType("compile-failed"), status: 500, title: "Surface compilation failed", detail: error.message };
    case "InvalidContinuation":
      return { type: problemType("invalid-continuation"), status: 401, title: "Invalid continuation", detail: error.reason };
    case "ContinuationUnavailable":
      return { type: problemType("continuation-unavailable"), status: 410, title: "Continuation unavailable", detail: error.reason };
    case "SamplingNotSupported":
      return { type: problemType("sampling-not-supported"), status: 501, title: "Sampling not supported", detail: error.detail };
  }
};
