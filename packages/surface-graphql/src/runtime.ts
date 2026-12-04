/**
 * Runtime seam used by generated resolvers. The compiler stays independent of the gateway:
 * a host supplies `context.mcptoapi.call` when serving the schema.
 */
import { GraphQLError } from "graphql";
import type { RouteKind } from "@mcptoapi/surface-kit";

export interface GraphqlContinuation {
  readonly requestState: string;
  readonly inputResponses: Readonly<Record<string, unknown>>;
}

export interface GraphqlCallInvocation {
  readonly server: string;
  readonly kind: RouteKind | "event";
  readonly name: string;
  readonly input?: unknown;
  readonly continuation?: GraphqlContinuation;
}

export type GraphqlCall = (invocation: GraphqlCallInvocation) => unknown | Promise<unknown>;

export type GraphqlSubscribe = (
  invocation: GraphqlCallInvocation,
) => AsyncIterable<unknown> | Promise<AsyncIterable<unknown>>;

export interface GraphqlExecutionContext {
  readonly mcptoapi?: {
    readonly call?: GraphqlCall;
    readonly subscribe?: GraphqlSubscribe;
  };
}

export interface InputRequiredOutcome {
  readonly _tag: "InputRequired";
  readonly requestState: string;
  readonly inputRequests: Readonly<Record<string, unknown>>;
}

export interface CompleteOutcome {
  readonly _tag: "Complete";
  readonly result: Readonly<Record<string, unknown>>;
}

export type ToolCallOutcome = InputRequiredOutcome | CompleteOutcome;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isInputRequiredOutcome = (value: unknown): value is InputRequiredOutcome =>
  isRecord(value) && value._tag === "InputRequired" && typeof value.requestState === "string" && isRecord(value.inputRequests);

const isCompleteOutcome = (value: unknown): value is CompleteOutcome =>
  isRecord(value) && value._tag === "Complete" && isRecord(value.result);

const problemError = (
  message: string,
  problem: Readonly<Record<string, unknown>>,
): GraphQLError =>
  new GraphQLError(message, {
    extensions: { problem },
  });

export const runtimeNotBoundError = (): GraphQLError =>
  problemError("GraphQL runtime is not bound.", {
    type: "https://mcptoapi.com/problems/graphql-runtime-not-bound",
    title: "GraphQL runtime is not bound",
    status: 500,
    detail: "The executing context did not provide context.mcptoapi.call.",
  });

export const invalidRuntimeOutcomeError = (): GraphQLError =>
  problemError("GraphQL runtime returned an invalid outcome.", {
    type: "https://mcptoapi.com/problems/graphql-invalid-runtime-outcome",
    title: "GraphQL runtime returned an invalid outcome",
    status: 500,
    detail: "Tool calls must return the connector outcome shape Complete or InputRequired.",
  });

export const subscriptionNotBoundError = (): GraphQLError =>
  problemError("GraphQL subscription runtime is not bound.", {
    type: "https://mcptoapi.com/problems/graphql-subscription-not-bound",
    title: "GraphQL subscription runtime is not bound",
    status: 500,
    detail: "The executing context did not provide context.mcptoapi.subscribe.",
  });

export const callRuntime = async (
  context: unknown,
  invocation: GraphqlCallInvocation,
): Promise<unknown> => {
  const call = isRecord(context) && isRecord(context.mcptoapi) ? context.mcptoapi.call : undefined;
  if (typeof call !== "function") throw runtimeNotBoundError();
  return await call(invocation);
};

export const continuationArgument = (value: unknown): GraphqlContinuation | undefined => {
  if (!isRecord(value) || typeof value.requestState !== "string" || !isRecord(value.inputResponses)) return undefined;
  return { requestState: value.requestState, inputResponses: value.inputResponses };
};

const textDetail = (result: Readonly<Record<string, unknown>>): string => {
  const content = result.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      if (isRecord(item) && item.type === "text" && typeof item.text === "string") return item.text;
    }
  }
  return "The upstream MCP tool returned isError.";
};

export const toolIsError = (
  result: Readonly<Record<string, unknown>>,
  server: string,
  tool: string,
): GraphQLError => {
  const detail = textDetail(result);
  return problemError(detail, {
    type: "https://mcptoapi.com/problems/upstream-tool-error",
    title: "Upstream tool returned an error",
    status: 502,
    detail,
    server,
    tool,
  });
};

/** Maps the connector outcome to either the union's InputRequired branch or the output payload. */
export const toolPayload = (
  outcome: unknown,
  mode: "object" | "json",
  server: string,
  tool: string,
): unknown => {
  if (isInputRequiredOutcome(outcome)) {
    return { requestState: outcome.requestState, inputRequests: outcome.inputRequests };
  }
  if (!isCompleteOutcome(outcome)) throw invalidRuntimeOutcomeError();
  const result = outcome.result;
  if (result.isError === true) throw toolIsError(result, server, tool);
  if (mode === "json") {
    return { value: result.structuredContent === undefined ? result : result.structuredContent };
  }
  return isRecord(result.structuredContent) ? result.structuredContent : {};
};
