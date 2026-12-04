/**
 * JSON Schema to GraphQL type mapping. The mapper is deliberately structural:
 * validation keywords stay in the IR route table and are enforced by the gateway;
 * GraphQL types carry shape only.
 */
import { Predicate } from "effect";
import {
  GraphQLBoolean,
  GraphQLEnumType,
  GraphQLFloat,
  GraphQLInputObjectType,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLString,
  GraphQLUnionType,
  isListType,
  isNonNullType,
  isInputObjectType,
  isObjectType,
  valueFromASTUntyped,
} from "graphql";
import type {
  GraphQLInputType,
  GraphQLNullableInputType,
  GraphQLNullableOutputType,
  GraphQLObjectType as GraphQLObjectTypeType,
  GraphQLOutputType,
} from "graphql";
import { NameAllocator, pascalGraphqlName, sanitizeEnumValueName } from "./names.ts";

export const jsonScalar = new GraphQLScalarType({
  name: "JSON",
  description: "Arbitrary JSON. Used where JSON Schema has no faithful GraphQL type.",
  serialize: (value) => value,
  parseValue: (value) => value,
  parseLiteral: (ast, variables) => valueFromASTUntyped(ast, variables),
  coerceOutputValue: (value) => value,
  coerceInputValue: (value) => value,
  coerceInputLiteral: (ast) => valueFromASTUntyped(ast),
});

const isSchemaRecord = (value: unknown): value is Record<string, unknown> =>
  Predicate.isObject(value) && !Array.isArray(value);

const nonNullInput = (type: GraphQLInputType): GraphQLInputType =>
  isNonNullType(type) ? type : new GraphQLNonNull(type as GraphQLNullableInputType);

const nonNullOutput = (type: GraphQLOutputType): GraphQLOutputType =>
  isNonNullType(type) ? type : new GraphQLNonNull(type as GraphQLNullableOutputType);

const stringValues = (value: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(value) && value.every((entry): entry is string => typeof entry === "string") ? value : undefined;

const schemaAllowsNull = (schema: Record<string, unknown>): boolean => {
  const type = schema.type;
  return type === "null" || (Array.isArray(type) && type.includes("null"));
};

const withSuffix = (hint: string, suffix: string): string => (hint.endsWith(suffix) ? hint : `${hint}${suffix}`);

const typeNames = (schema: Record<string, unknown>): ReadonlyArray<string> => {
  const type = schema.type;
  if (typeof type === "string") return [type];
  if (Array.isArray(type)) return type.filter((entry): entry is string => typeof entry === "string");
  return [];
};

const pointerPart = (part: string): string => part.replace(/~1/gu, "/").replace(/~0/gu, "~");

const resolveLocalRef = (
  root: Record<string, unknown>,
  ref: string,
): { readonly found: boolean; readonly value?: unknown } => {
  if (!ref.startsWith("#")) return { found: false };
  if (ref === "#") return { found: true, value: root };
  if (!ref.startsWith("#/")) return { found: false };
  let current: unknown = root;
  for (const rawPart of ref.slice(2).split("/")) {
    if (!isSchemaRecord(current) && !Array.isArray(current)) return { found: false };
    const part = pointerPart(rawPart);
    current = Array.isArray(current) ? current[Number(part)] : current[part];
    if (current === undefined) return { found: false };
  }
  return { found: true, value: current };
};

const variantScore = (schema: unknown, value: unknown): number => {
  if (!isSchemaRecord(schema) || !isSchemaRecord(value)) return -1;
  const required = stringValues(schema.required) ?? [];
  if (!required.every((key) => key in value)) return -1;
  const properties = isSchemaRecord(schema.properties) ? Object.keys(schema.properties) : [];
  let score = required.length * 10;
  for (const key of properties) if (key in value) score += 1;
  return score;
};

export const resolveVariantType = (
  variants: ReadonlyArray<unknown>,
  types: ReadonlyArray<GraphQLObjectTypeType>,
  value: unknown,
): string => {
  let bestIndex = 0;
  let bestScore = -1;
  for (const [index, variant] of variants.entries()) {
    const score = variantScore(variant, value);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }
  return types[bestIndex]!.name;
};

class DocumentWalker {
  private readonly inputMemo = new WeakMap<object, GraphQLInputType>();
  private readonly outputMemo = new WeakMap<object, GraphQLOutputType>();

  constructor(
    private readonly root: Record<string, unknown>,
    private readonly allocateTypeName: (wanted: string) => string,
  ) {}

  private resolve(schema: Record<string, unknown>, hint: string): { readonly schema: Record<string, unknown>; readonly hint: string } {
    const ref = schema.$ref;
    if (typeof ref !== "string") return { schema, hint };
    const resolved = resolveLocalRef(this.root, ref);
    if (!resolved.found || !isSchemaRecord(resolved.value)) return { schema: {}, hint };
    const leaf = ref.split("/").at(-1);
    if (leaf === undefined || leaf === "") return { schema: resolved.value, hint };
    const leafName = pascalGraphqlName(pointerPart(leaf));
    return {
      schema: resolved.value,
      hint: hint.endsWith(leafName) ? hint : `${hint}${leafName}`,
    };
  }

  inputType(rawSchema: unknown, hint: string): GraphQLInputType {
    if (!isSchemaRecord(rawSchema)) return jsonScalar;
    const resolved = this.resolve(rawSchema, hint);
    const schema = resolved.schema;
    hint = resolved.hint;
    const memoized = this.inputMemo.get(schema);
    if (memoized !== undefined) return memoized;

    const enumValues = stringValues(schema.enum);
    if (enumValues !== undefined && enumValues.length > 0) {
      return this.enumType(enumValues, withSuffix(hint, "Enum"));
    }
    if (typeof schema.const === "string") return this.enumType([schema.const], withSuffix(hint, "Enum"));

    if (Array.isArray(schema.allOf) || Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf)) return jsonScalar;

    const types = typeNames(schema).filter((type) => type !== "null");
    const inferred = types[0] ?? (isSchemaRecord(schema.properties) ? "object" : schema.items !== undefined ? "array" : undefined);
    if (types.length > 1) return jsonScalar;

    if (inferred === "string") return GraphQLString;
    if (inferred === "number") return GraphQLFloat;
    if (inferred === "integer") return GraphQLInt;
    if (inferred === "boolean") return GraphQLBoolean;
    if (inferred === "array") {
      const itemSchema = schema.items;
      const item = this.inputType(itemSchema, `${hint}Item`);
      const nullableItems = isSchemaRecord(itemSchema) && schemaAllowsNull(itemSchema);
      return new GraphQLList(nullableItems ? item : nonNullInput(item));
    }
    if (inferred === "object") return this.inputObject(schema, hint);
    return jsonScalar;
  }

  outputType(rawSchema: unknown, hint: string): GraphQLOutputType {
    if (!isSchemaRecord(rawSchema)) return jsonScalar;
    const resolved = this.resolve(rawSchema, hint);
    const schema = resolved.schema;
    hint = resolved.hint;
    const memoized = this.outputMemo.get(schema);
    if (memoized !== undefined) return memoized;

    const enumValues = stringValues(schema.enum);
    if (enumValues !== undefined && enumValues.length > 0) {
      return this.enumType(enumValues, withSuffix(hint, "Enum"));
    }
    if (typeof schema.const === "string") return this.enumType([schema.const], withSuffix(hint, "Enum"));

    if (Array.isArray(schema.oneOf)) {
      const variants: Record<string, unknown>[] = [];
      const objects: GraphQLObjectTypeType[] = [];
      for (const [index, rawVariant] of schema.oneOf.entries()) {
        const variant = isSchemaRecord(rawVariant) ? this.resolve(rawVariant, `${hint}Variant${index + 1}`) : undefined;
        if (variant === undefined) return jsonScalar;
        const mapped = this.outputType(variant.schema, variant.hint);
        if (!isObjectType(mapped)) return jsonScalar;
        variants.push(variant.schema);
        objects.push(mapped);
      }
      if (objects.length === 0) return jsonScalar;
      return new GraphQLUnionType({
        name: this.allocateTypeName(withSuffix(hint, "Union")),
        types: objects,
        resolveType: (value) => resolveVariantType(variants, objects, value),
      });
    }
    if (Array.isArray(schema.allOf) || Array.isArray(schema.anyOf)) return jsonScalar;

    const types = typeNames(schema).filter((type) => type !== "null");
    const inferred = types[0] ?? (isSchemaRecord(schema.properties) ? "object" : schema.items !== undefined ? "array" : undefined);
    if (types.length > 1) return jsonScalar;

    if (inferred === "string") return GraphQLString;
    if (inferred === "number") return GraphQLFloat;
    if (inferred === "integer") return GraphQLInt;
    if (inferred === "boolean") return GraphQLBoolean;
    if (inferred === "array") {
      const itemSchema = schema.items;
      const item = this.outputType(itemSchema, `${hint}Item`);
      const nullableItems = isSchemaRecord(itemSchema) && schemaAllowsNull(itemSchema);
      return new GraphQLList(nullableItems ? item : nonNullOutput(item));
    }
    if (inferred === "object") return this.outputObject(schema, hint);
    return jsonScalar;
  }

  private enumType(values: ReadonlyArray<string>, hint: string): GraphQLEnumType {
    const names = new NameAllocator("VALUE");
    return new GraphQLEnumType({
      name: this.allocateTypeName(hint),
      values: Object.fromEntries(
        values.map((value) => {
          const name = names.allocate(sanitizeEnumValueName(value));
          return [name, { value }];
        }),
      ),
    });
  }

  private inputObject(schema: Record<string, unknown>, hint: string): GraphQLInputType {
    const properties = isSchemaRecord(schema.properties) ? Object.entries(schema.properties) : [];
    if (properties.length === 0) return jsonScalar;
    const required = new Set(stringValues(schema.required) ?? []);
    const objectType = new GraphQLInputObjectType({
      name: this.allocateTypeName(hint),
      ...(typeof schema.description === "string" ? { description: schema.description } : {}),
      fields: () => {
        const fieldNames = new NameAllocator();
        return Object.fromEntries(
          properties.map(([sourceName, propertySchema]) => {
            const fieldName = fieldNames.allocate(sourceName);
            const child = this.inputType(propertySchema, `${hint}${pascalGraphqlName(sourceName)}`);
            const type = required.has(sourceName) && !schemaAllowsNull(isSchemaRecord(propertySchema) ? propertySchema : {})
              ? nonNullInput(child)
              : child;
            return [
              fieldName,
              {
                type,
                ...(isSchemaRecord(propertySchema) && typeof propertySchema.description === "string"
                  ? { description: propertySchema.description }
                  : {}),
                extensions: { mcptoapiName: sourceName },
              },
            ];
          }),
        );
      },
    });
    this.inputMemo.set(schema, objectType);
    return objectType;
  }

  private outputObject(schema: Record<string, unknown>, hint: string): GraphQLOutputType {
    const properties = isSchemaRecord(schema.properties) ? Object.entries(schema.properties) : [];
    if (properties.length === 0) return jsonScalar;
    const required = new Set(stringValues(schema.required) ?? []);
    const objectType = new GraphQLObjectType({
      name: this.allocateTypeName(hint),
      ...(typeof schema.description === "string" ? { description: schema.description } : {}),
      fields: () => {
        const fieldNames = new NameAllocator();
        return Object.fromEntries(
          properties.map(([sourceName, propertySchema]) => {
            const fieldName = fieldNames.allocate(sourceName);
            const child = this.outputType(propertySchema, `${hint}${pascalGraphqlName(sourceName)}`);
            const type = required.has(sourceName) && !schemaAllowsNull(isSchemaRecord(propertySchema) ? propertySchema : {})
              ? nonNullOutput(child)
              : child;
            return [
              fieldName,
              {
                type,
                ...(isSchemaRecord(propertySchema) && typeof propertySchema.description === "string"
                  ? { description: propertySchema.description }
                  : {}),
                resolve: (source: unknown) => (isSchemaRecord(source) ? source[sourceName] : undefined),
                extensions: { mcptoapiName: sourceName },
              },
            ];
          }),
        );
      },
    });
    this.outputMemo.set(schema, objectType);
    return objectType;
  }
}

/** Stateful type mapper for one project compile. Type names are allocated globally across servers. */
export class GraphqlSchemaMapper {
  constructor(private readonly allocateTypeName: (wanted: string) => string) {}

  inputFor(schema: Record<string, unknown>, hint: string): GraphQLInputType {
    return new DocumentWalker(schema, this.allocateTypeName).inputType(schema, hint);
  }

  outputFor(schema: Record<string, unknown>, hint: string): GraphQLOutputType {
    return new DocumentWalker(schema, this.allocateTypeName).outputType(schema, hint);
  }
}

/** Restores original JSON property names after GraphQL input coercion renamed them to valid GraphQL names. */
export const restoreInputPropertyNames = (type: GraphQLInputType, value: unknown): unknown => {
  if (value === null || value === undefined) return value;
  if (isNonNullType(type)) return restoreInputPropertyNames(type.ofType, value);
  if (isListType(type)) {
    return Array.isArray(value) ? value.map((entry) => restoreInputPropertyNames(type.ofType, entry)) : value;
  }
  if (!isInputObjectType(type) || !isSchemaRecord(value)) return value;
  const fields = type.getFields();
  const restored: Record<string, unknown> = {};
  for (const [fieldName, child] of Object.entries(value)) {
    const field = fields[fieldName];
    const original = typeof field?.extensions.mcptoapiName === "string" ? field.extensions.mcptoapiName : fieldName;
    restored[original] = field === undefined ? child : restoreInputPropertyNames(field.type, child);
  }
  return restored;
};
