/**
 * Pattern 4: validate input against a JSON Schema the *server* supplied, at runtime, without `eval` or
 * `new Function` (Cloudflare Workers forbid both, so Ajv-style codegen is out).
 *
 * - Draft-07 and 2020-12 documents are normalized by `effect/JsonSchema`, then imported as an Effect Schema.
 * - Upstream regexes are never executed (`patterns: "ignore"`): a tenant's regex must not burn shared CPU.
 * - Validation is advisory. If a schema cannot be imported, or ignoring patterns could reject valid input
 *   (patterns inside `oneOf`), the validator passes input through and the upstream server decides.
 * - Compile once per (snapshot digest, tool) and reuse: `compileCached`.
 */
import { Effect, JsonSchema, Schema, SchemaRepresentation } from "effect";
import { InvalidInput } from "./errors.ts";

export interface Validator {
  readonly mode: "strict" | "passthrough";
  readonly validate: (input: unknown) => Effect.Effect<unknown, InvalidInput>;
}

const passthrough: Validator = { mode: "passthrough", validate: Effect.succeed };

const hasKey = (value: unknown, key: string): boolean =>
  Array.isArray(value)
    ? value.some((v) => hasKey(v, key))
    : value !== null && typeof value === "object"
      ? Object.entries(value).some(([k, v]) => k === key || hasKey(v, key))
      : false;

const normalize = (schema: Record<string, unknown>) => {
  const dialect = typeof schema.$schema === "string" ? schema.$schema : "";
  return dialect.includes("draft-07") || dialect.includes("draft-04") || "definitions" in schema
    ? JsonSchema.fromSchemaDraft07(schema)
    : JsonSchema.fromSchemaDraft2020_12(schema);
};

export const compileValidator = (schema: Record<string, unknown>): Validator => {
  if (hasKey(schema, "pattern") && hasKey(schema, "oneOf")) return passthrough;
  let codec: Schema.Codec<unknown, unknown>;
  try {
    codec = SchemaRepresentation.fromJsonSchemaDocument(normalize(schema), { patterns: "ignore" }) as Schema.Codec<
      unknown,
      unknown
    >;
  } catch {
    return passthrough;
  }
  const decode = Schema.decodeUnknownEffect(codec);
  return {
    mode: "strict",
    validate: (input) =>
      decode(input).pipe(Effect.mapError((error) => new InvalidInput({ issues: [String(error.message)] }))),
  };
};

/** A bounded LRU of compiled validators keyed by `${snapshotDigest}#${tool}`. */
export const makeValidatorCache = (capacity = 1024) => {
  const cache = new Map<string, Validator>();
  return (key: string, schema: Record<string, unknown>): Validator => {
    const hit = cache.get(key);
    if (hit !== undefined) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const compiled = compileValidator(schema);
    cache.set(key, compiled);
    if (cache.size > capacity) cache.delete(cache.keys().next().value as string);
    return compiled;
  };
};
