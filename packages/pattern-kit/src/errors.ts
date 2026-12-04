/**
 * Pattern 2: domain errors are `Schema.TaggedError` classes. They are yielded, never thrown, and mapped to
 * RFC 9457 problem+json in exactly one place (`toProblem`). Adding an error without a mapping is a type error.
 */
import { Schema } from "effect";
import type { ProblemDetails } from "effect/http/ProblemDetails";

export class UpstreamUnreachable extends Schema.TaggedError<UpstreamUnreachable>()("UpstreamUnreachable", {
  url: Schema.String,
}) {}

export class ToolNotFound extends Schema.TaggedError<ToolNotFound>()("ToolNotFound", {
  server: Schema.String,
  tool: Schema.String,
}) {}

export class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", {
  issues: Schema.Array(Schema.String),
}) {}

export type DomainError = UpstreamUnreachable | ToolNotFound | InvalidInput;

const TYPE_BASE = "https://mcptoapi.com/problems/";

export const toProblem = (error: DomainError): ProblemDetails => {
  switch (error._tag) {
    case "InvalidInput":
      return { type: `${TYPE_BASE}invalid-input`, status: 400, title: "Invalid input", issues: error.issues };
    case "ToolNotFound":
      return {
        type: `${TYPE_BASE}tool-not-found`,
        status: 404,
        title: "Tool not found",
        detail: `${error.server} has no tool named ${error.tool}`,
      };
    case "UpstreamUnreachable":
      return { type: `${TYPE_BASE}upstream-unreachable`, status: 502, title: "Upstream unreachable" };
  }
};
