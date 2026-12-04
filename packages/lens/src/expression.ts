/**
 * The tiny pure expression language available to declarative lenses (ADR-0006).
 * It can reshape JSON input only: there are no effects, no eval, no property lookup outside the
 * scope explicitly supplied by the lens runtime, and no user-defined functions.
 */
export type LensExpression =
  | { readonly op: "input" }
  | { readonly op: "path" }
  | { readonly op: "literal"; readonly value: unknown }
  | { readonly op: "get"; readonly of: LensExpression; readonly key: string }
  | { readonly op: "object"; readonly fields: Readonly<Record<string, LensExpression>> }
  | { readonly op: "array"; readonly items: readonly LensExpression[] };

export interface LensExpressionScope {
  readonly input: unknown;
  readonly path?: string;
}

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

/** Evaluate a lens expression. Missing object fields are `undefined`; nothing is coerced. */
export const evaluateLensExpression = (expression: LensExpression, scope: LensExpressionScope): unknown => {
  switch (expression.op) {
    case "input":
      return scope.input;
    case "path":
      return scope.path;
    case "literal":
      return expression.value;
    case "get": {
      const value = evaluateLensExpression(expression.of, scope);
      return record(value)?.[expression.key];
    }
    case "object":
      return Object.fromEntries(
        Object.entries(expression.fields).map(([key, field]) => [key, evaluateLensExpression(field, scope)]),
      );
    case "array":
      return expression.items.map((item) => evaluateLensExpression(item, scope));
  }
};
