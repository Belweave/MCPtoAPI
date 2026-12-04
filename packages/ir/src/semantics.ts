/**
 * HTTP semantics derived from MCP tool annotations (ADR-0005).
 *
 * MCP's documented defaults apply when a hint is absent: readOnlyHint=false, destructiveHint=true,
 * idempotentHint=false. So an un-annotated tool is unsafe and non-idempotent: POST.
 * destructive/idempotent hints are only meaningful when the tool is not read-only.
 */
import type { ToolAnnotations } from "./schema.ts";

export type HttpMethod = "GET" | "PUT" | "DELETE" | "POST";

export interface HttpSemantics {
  readonly method: HttpMethod;
  /** Safe methods may be cached and retried freely. */
  readonly safe: boolean;
  /** Idempotent methods may be retried without an Idempotency-Key. */
  readonly idempotent: boolean;
  /** GraphQL placement for the same tool. */
  readonly graphql: "query" | "mutation";
}

export const httpSemantics = (annotations: ToolAnnotations | undefined): HttpSemantics => {
  const readOnly = annotations?.readOnlyHint ?? false;
  if (readOnly) return { method: "GET", safe: true, idempotent: true, graphql: "query" };
  const destructive = annotations?.destructiveHint ?? true;
  const idempotent = annotations?.idempotentHint ?? false;
  if (idempotent && destructive) return { method: "DELETE", safe: false, idempotent: true, graphql: "mutation" };
  if (idempotent) return { method: "PUT", safe: false, idempotent: true, graphql: "mutation" };
  return { method: "POST", safe: false, idempotent: false, graphql: "mutation" };
};
