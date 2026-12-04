/**
 * Runtime validation for server-supplied JSON Schemas without eval. Copied from the pattern kit:
 * upstream regexes are ignored and unimportable schemas pass through to the upstream.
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
    ? value.some((entry) => hasKey(entry, key))
    : value !== null && typeof value === "object"
      ? Object.entries(value).some(([name, entry]) => name === key || hasKey(entry, key))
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
    codec = SchemaRepresentation.fromJsonSchemaDocument(normalize(schema), { patterns: "ignore" }) as Schema.Codec<unknown, unknown>;
  } catch {
    return passthrough;
  }
  const decode = Schema.decodeUnknownEffect(codec);
  return {
    mode: "strict",
    validate: (input) => decode(input).pipe(Effect.mapError((error) => new InvalidInput({ issues: [String(error.message)] }))),
  };
};

/** Bounded isolate LRU keyed by `${snapshotDigest}#${kind}#${name}`. */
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
