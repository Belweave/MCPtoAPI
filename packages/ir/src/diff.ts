import { Predicate } from "effect";
import { canonicalJson } from "./digest.ts";
import { httpSemantics } from "./semantics.ts";
import type {
  Capabilities,
  EventType,
  Prompt,
  Resource,
  ResourceTemplate,
  ServerSnapshot,
  Tool,
} from "./schema.ts";

export type SemverBump = "none" | "patch" | "minor" | "major";
export type ChangeBump = Exclude<SemverBump, "none">;
export type ChangeKind = "added" | "removed" | "changed";
export type ChangeEntity = "server" | "capability" | "tool" | "resource" | "resourceTemplate" | "prompt" | "event";

export interface Change {
  readonly bump: ChangeBump;
  readonly kind: ChangeKind;
  readonly entity: ChangeEntity;
  readonly path: string;
  readonly message: string;
}

export interface SnapshotDiff {
  readonly bump: SemverBump;
  readonly changes: Array<Change>;
}

type PromptArgument = NonNullable<Prompt["arguments"]>[number];
type SchemaDirection = "input" | "output";
type Emit = (change: Change) => void;

const bumpRank: Record<SemverBump, number> = { none: 0, patch: 1, minor: 2, major: 3 };

const isRecord = (value: unknown): value is Record<string, unknown> => Predicate.isObject(value) && !Array.isArray(value);

const hasKey = (object: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(object, key);

const jsonEquals = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => jsonEquals(value, b[index]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const aKeys = Object.keys(a).filter((key) => a[key] !== undefined);
  const bKeys = Object.keys(b).filter((key) => b[key] !== undefined);
  return aKeys.length === bKeys.length && aKeys.every((key) => hasKey(b, key) && jsonEquals(a[key], b[key]));
};

const memberPath = (path: string, key: string) => `${path}[${JSON.stringify(key)}]`;

const preview = (value: unknown) => {
  const text = JSON.stringify(value);
  if (text === undefined) return "undefined";
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
};

const emitChange = (
  emit: Emit,
  bump: ChangeBump,
  kind: ChangeKind,
  entity: ChangeEntity,
  path: string,
  message: string,
) => emit({ bump, kind, entity, path, message });

const valueKey = (value: unknown) => String(canonicalJson(value));

const setRelation = (before: ReadonlySet<string>, after: ReadonlySet<string>): "equal" | "narrower" | "wider" | "mixed" => {
  const removed = [...before].filter((value) => !after.has(value));
  const added = [...after].filter((value) => !before.has(value));
  if (removed.length === 0 && added.length === 0) return "equal";
  if (removed.length > 0 && added.length === 0) return "narrower";
  if (removed.length === 0 && added.length > 0) return "wider";
  return "mixed";
};

const constraintBump = (direction: SchemaDirection, narrowing: boolean): ChangeBump =>
  direction === "input" ? (narrowing ? "major" : "minor") : "major";

const schemaNoun = (direction: SchemaDirection) => (direction === "input" ? "accepted input" : "produced output");

const metadataKeys = [
  "title",
  "description",
  "default",
  "deprecated",
  "examples",
  "readOnly",
  "writeOnly",
  "$comment",
] as const;

const dialectKeys = ["$schema", "$id", "$ref", "$anchor", "$dynamicRef", "$dynamicAnchor", "$vocabulary"] as const;

const knownSchemaKeys = new Set([
  ...metadataKeys,
  ...dialectKeys,
  "type",
  "enum",
  "const",
  "properties",
  "patternProperties",
  "additionalProperties",
  "unevaluatedProperties",
  "required",
  "propertyNames",
  "minProperties",
  "maxProperties",
  "dependentRequired",
  "dependentSchemas",
  "items",
  "prefixItems",
  "contains",
  "unevaluatedItems",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minContains",
  "maxContains",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "contentEncoding",
  "contentMediaType",
  "contentSchema",
]);

const stringSet = (value: unknown): ReadonlySet<string> | undefined => {
  if (typeof value === "string") return new Set([value]);
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return new Set(value);
  return undefined;
};

const typeSet = (value: unknown): ReadonlySet<string> | undefined => {
  const types = stringSet(value);
  if (types === undefined) return undefined;
  return new Set([...types].flatMap((type) => (type === "number" ? ["number", "integer"] : [type])));
};

const enumSet = (value: unknown): ReadonlySet<string> | undefined => {
  if (!Array.isArray(value)) return undefined;
  return new Set(value.map(valueKey));
};

const diffSetKeyword = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keyword: "type" | "enum" | "const",
  path: string,
  direction: SchemaDirection,
  entity: ChangeEntity,
  subject: string,
  emit: Emit,
) => {
  const beforeValue = keyword === "const" && hasKey(before, "const") ? [before.const] : before[keyword];
  const afterValue = keyword === "const" && hasKey(after, "const") ? [after.const] : after[keyword];
  if (jsonEquals(beforeValue, afterValue)) return;
  const beforeSet = keyword === "type" ? typeSet(beforeValue) : enumSet(beforeValue);
  const afterSet = keyword === "type" ? typeSet(afterValue) : enumSet(afterValue);
  const relation =
    beforeSet !== undefined && afterSet !== undefined
      ? setRelation(beforeSet, afterSet)
      : beforeSet !== undefined && afterSet === undefined
        ? "wider"
        : beforeSet === undefined && afterSet !== undefined
          ? "narrower"
          : "mixed";
  const narrowing = relation !== "wider";
  const bump = constraintBump(direction, narrowing);
  const action =
    direction === "output"
      ? `changes the ${schemaNoun(direction)} ${keyword}`
      : relation === "wider"
        ? `broadens the ${schemaNoun(direction)} ${keyword}`
        : `narrows the ${schemaNoun(direction)} ${keyword}`;
  emitChange(
    emit,
    bump,
    "changed",
    entity,
    `${path}.${keyword}`,
    `${subject} ${action} at ${path} from ${preview(beforeValue)} to ${preview(afterValue)}.`,
  );
};

const diffBound = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keyword: string,
  lower: boolean,
  path: string,
  direction: SchemaDirection,
  entity: ChangeEntity,
  subject: string,
  emit: Emit,
) => {
  const beforeHas = hasKey(before, keyword) && before[keyword] !== undefined;
  const afterHas = hasKey(after, keyword) && after[keyword] !== undefined;
  const beforeValue = before[keyword];
  const afterValue = after[keyword];
  if (beforeHas === afterHas && (!beforeHas || jsonEquals(beforeValue, afterValue))) return;
  let narrowing: boolean;
  if (!beforeHas && afterHas) narrowing = true;
  else if (beforeHas && !afterHas) narrowing = false;
  else if (typeof beforeValue === "number" && typeof afterValue === "number") {
    narrowing = lower ? afterValue > beforeValue : afterValue < beforeValue;
  } else narrowing = true;
  emitChange(
    emit,
    constraintBump(direction, narrowing),
    "changed",
    entity,
    `${path}.${keyword}`,
    `${subject} ${narrowing ? "tightens" : "relaxes"} ${keyword} at ${path} from ${preview(beforeValue)} to ${preview(afterValue)}.`,
  );
};

const diffOpaqueConstraint = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keyword: string,
  path: string,
  direction: SchemaDirection,
  entity: ChangeEntity,
  subject: string,
  emit: Emit,
) => {
  const beforeHas = hasKey(before, keyword) && before[keyword] !== undefined;
  const afterHas = hasKey(after, keyword) && after[keyword] !== undefined;
  const beforeValue = before[keyword];
  const afterValue = after[keyword];
  if (beforeHas === afterHas && (!beforeHas || jsonEquals(beforeValue, afterValue))) return;
  const narrowing = !beforeHas && afterHas ? true : beforeHas && !afterHas ? false : true;
  emitChange(
    emit,
    constraintBump(direction, narrowing),
    "changed",
    entity,
    `${path}.${keyword}`,
    `${subject} changes the ${keyword} constraint at ${path} from ${preview(beforeValue)} to ${preview(afterValue)}.`,
  );
};

const childSchema = (value: unknown) => (value === undefined || value === true ? {} : value);

const sortedUnionKeys = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();

const diffSchemaObjects = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  direction: SchemaDirection,
  entity: ChangeEntity,
  subject: string,
  emit: Emit,
): void => {
  for (const key of metadataKeys) {
    if (!jsonEquals(before[key], after[key])) {
      emitChange(
        emit,
        "patch",
        "changed",
        entity,
        `${path}.${key}`,
        `${subject} changes schema metadata ${key} at ${path}.`,
      );
    }
  }

  for (const key of dialectKeys) {
    if (!jsonEquals(before[key], after[key])) {
      emitChange(
        emit,
        "major",
        "changed",
        entity,
        `${path}.${key}`,
        `${subject} changes schema reference or dialect keyword ${key} at ${path}.`,
      );
    }
  }

  diffSetKeyword(before, after, "type", path, direction, entity, subject, emit);
  diffSetKeyword(before, after, "enum", path, direction, entity, subject, emit);
  diffSetKeyword(before, after, "const", path, direction, entity, subject, emit);

  for (const [keyword, lower] of [
    ["minimum", true],
    ["exclusiveMinimum", true],
    ["maximum", false],
    ["exclusiveMaximum", false],
    ["minLength", true],
    ["maxLength", false],
    ["minItems", true],
    ["maxItems", false],
    ["minContains", true],
    ["maxContains", false],
    ["minProperties", true],
    ["maxProperties", false],
  ] as const) {
    diffBound(before, after, keyword, lower, path, direction, entity, subject, emit);
  }

  for (const keyword of ["multipleOf", "pattern", "format", "uniqueItems"] as const) {
    diffOpaqueConstraint(before, after, keyword, path, direction, entity, subject, emit);
  }

  diffObjectSchema(before, after, path, direction, entity, subject, emit);
  diffArraySchema(before, after, path, direction, entity, subject, emit);
  diffCompositionSchema(before, after, path, direction, entity, subject, emit);

  for (const keyword of ["propertyNames", "unevaluatedItems", "unevaluatedProperties", "contentSchema"] as const) {
    if (!jsonEquals(before[keyword], after[keyword])) {
      diffSchema(
        childSchema(before[keyword]),
        childSchema(after[keyword]),
        `${path}.${keyword}`,
        direction,
        entity,
        subject,
        emit,
      );
    }
  }

  for (const keyword of ["not", "if", "then", "else", "dependentRequired", "dependentSchemas", "contentEncoding", "contentMediaType"] as const) {
    if (!jsonEquals(before[keyword], after[keyword])) {
      emitChange(
        emit,
        "major",
        "changed",
        entity,
        `${path}.${keyword}`,
        `${subject} changes schema keyword ${keyword} at ${path}; compatibility cannot be proven.`,
      );
    }
  }

  for (const key of sortedUnionKeys(before, after)) {
    if (!knownSchemaKeys.has(key) && !jsonEquals(before[key], after[key])) {
      emitChange(
        emit,
        "major",
        "changed",
        entity,
        `${path}.${key}`,
        `${subject} changes unknown schema keyword ${key} at ${path}; compatibility cannot be proven.`,
      );
    }
  }
};

const diffObjectSchema = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  direction: SchemaDirection,
  entity: ChangeEntity,
  subject: string,
  emit: Emit,
) => {
  const beforeProperties = isRecord(before.properties) ? before.properties : {};
  const afterProperties = isRecord(after.properties) ? after.properties : {};
  const beforeRequired = new Set(Array.isArray(before.required) ? before.required.filter((v) => typeof v === "string") : []);
  const afterRequired = new Set(Array.isArray(after.required) ? after.required.filter((v) => typeof v === "string") : []);

  for (const key of sortedUnionKeys(beforeProperties, afterProperties)) {
    const beforeHas = hasKey(beforeProperties, key);
    const afterHas = hasKey(afterProperties, key);
    const propertyPath = `${path}.properties${memberPath("", key)}`;
    if (beforeHas && !afterHas) {
      emitChange(
        emit,
        "major",
        "removed",
        entity,
        propertyPath,
        `${subject} removes ${direction} property ${JSON.stringify(key)} at ${path}.`,
      );
    } else if (!beforeHas && afterHas) {
      const required = afterRequired.has(key);
      const bump = direction === "input" && required ? "major" : "minor";
      emitChange(
        emit,
        bump,
        "added",
        entity,
        propertyPath,
        `${subject} adds ${required ? "required" : "optional"} ${direction} property ${JSON.stringify(key)} at ${path}.`,
      );
    } else {
      diffSchema(
        childSchema(beforeProperties[key]),
        childSchema(afterProperties[key]),
        propertyPath,
        direction,
        entity,
        subject,
        emit,
      );
    }
  }

  for (const key of [...new Set([...beforeRequired, ...afterRequired])].sort()) {
    const wasRequired = beforeRequired.has(key);
    const isRequired = afterRequired.has(key);
    if (wasRequired === isRequired) continue;
    const bump = direction === "input" ? (isRequired ? "major" : "minor") : isRequired ? "minor" : "major";
    emitChange(
      emit,
      bump,
      "changed",
      entity,
      `${path}.required`,
      isRequired
        ? `${subject} newly requires ${direction} property ${JSON.stringify(key)} at ${path}.`
        : `${subject} no longer requires ${direction} property ${JSON.stringify(key)} at ${path}.`,
    );
  }

  const beforeAdditional = before.additionalProperties === undefined ? true : before.additionalProperties;
  const afterAdditional = after.additionalProperties === undefined ? true : after.additionalProperties;
  if (!jsonEquals(beforeAdditional, afterAdditional)) {
    const additionalPath = `${path}.additionalProperties`;
    if (isRecord(beforeAdditional) && isRecord(afterAdditional)) {
      diffSchema(beforeAdditional, afterAdditional, additionalPath, direction, entity, subject, emit);
    } else {
      let narrowing: boolean;
      if (afterAdditional === false && beforeAdditional !== false) narrowing = true;
      else if (beforeAdditional === false && afterAdditional !== false) narrowing = false;
      else if (beforeAdditional === true && afterAdditional !== true) narrowing = true;
      else if (beforeAdditional !== true && afterAdditional === true) narrowing = false;
      else narrowing = true;
      emitChange(
        emit,
        constraintBump(direction, narrowing),
        "changed",
        entity,
        additionalPath,
        `${subject} ${narrowing ? "narrows" : "broadens"} additional ${direction} properties at ${path} from ${preview(beforeAdditional)} to ${preview(afterAdditional)}.`,
      );
    }
  }

  const beforePatterns = isRecord(before.patternProperties) ? before.patternProperties : {};
  const afterPatterns = isRecord(after.patternProperties) ? after.patternProperties : {};
  for (const key of sortedUnionKeys(beforePatterns, afterPatterns)) {
    const patternPath = `${path}.patternProperties${memberPath("", key)}`;
    if (!hasKey(beforePatterns, key)) {
      emitChange(
        emit,
        constraintBump(direction, true),
        "added",
        entity,
        patternPath,
        `${subject} adds a pattern constraint for ${direction} properties matching ${JSON.stringify(key)} at ${path}.`,
      );
    } else if (!hasKey(afterPatterns, key)) {
      emitChange(
        emit,
        constraintBump(direction, false),
        "removed",
        entity,
        patternPath,
        `${subject} removes the pattern constraint for ${direction} properties matching ${JSON.stringify(key)} at ${path}.`,
      );
    } else {
      diffSchema(childSchema(beforePatterns[key]), childSchema(afterPatterns[key]), patternPath, direction, entity, subject, emit);
    }
  }
};

const diffArraySchema = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  direction: SchemaDirection,
  entity: ChangeEntity,
  subject: string,
  emit: Emit,
) => {
  if (!jsonEquals(before.items, after.items)) {
    diffSchema(childSchema(before.items), childSchema(after.items), `${path}.items`, direction, entity, subject, emit);
  }
  if (!jsonEquals(before.contains, after.contains)) {
    diffSchema(childSchema(before.contains), childSchema(after.contains), `${path}.contains`, direction, entity, subject, emit);
  }
  const beforePrefix = Array.isArray(before.prefixItems) ? before.prefixItems : [];
  const afterPrefix = Array.isArray(after.prefixItems) ? after.prefixItems : [];
  const length = Math.max(beforePrefix.length, afterPrefix.length);
  for (let index = 0; index < length; index++) {
    if (index >= beforePrefix.length || index >= afterPrefix.length) {
      emitChange(
        emit,
        direction === "input" ? (index >= beforePrefix.length ? "major" : "minor") : "major",
        index >= beforePrefix.length ? "added" : "removed",
        entity,
        `${path}.prefixItems[${index}]`,
        `${subject} changes tuple item ${index} at ${path}.`,
      );
    } else {
      diffSchema(
        childSchema(beforePrefix[index]),
        childSchema(afterPrefix[index]),
        `${path}.prefixItems[${index}]`,
        direction,
        entity,
        subject,
        emit,
      );
    }
  }
};

const sameSchemaMultiset = (before: Array<unknown>, after: Array<unknown>) => {
  if (before.length !== after.length) return false;
  const counts = new Map<string, number>();
  for (const value of before) counts.set(valueKey(value), (counts.get(valueKey(value)) ?? 0) + 1);
  for (const value of after) {
    const key = valueKey(value);
    const count = counts.get(key) ?? 0;
    if (count === 0) return false;
    counts.set(key, count - 1);
  }
  return true;
};

const diffCompositionSchema = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  direction: SchemaDirection,
  entity: ChangeEntity,
  subject: string,
  emit: Emit,
) => {
  for (const keyword of ["allOf", "anyOf", "oneOf"] as const) {
    const beforeValue = Array.isArray(before[keyword]) ? before[keyword] : undefined;
    const afterValue = Array.isArray(after[keyword]) ? after[keyword] : undefined;
    if (jsonEquals(beforeValue, afterValue) || (beforeValue !== undefined && afterValue !== undefined && sameSchemaMultiset(beforeValue, afterValue))) {
      continue;
    }
    const compositionPath = `${path}.${keyword}`;
    if (beforeValue !== undefined && afterValue !== undefined && beforeValue.length === afterValue.length) {
      for (let index = 0; index < beforeValue.length; index++) {
        diffSchema(
          childSchema(beforeValue[index]),
          childSchema(afterValue[index]),
          `${compositionPath}[${index}]`,
          direction,
          entity,
          subject,
          emit,
        );
      }
      continue;
    }
    let narrowing = true;
    if (beforeValue === undefined && afterValue !== undefined) narrowing = true;
    else if (beforeValue !== undefined && afterValue === undefined) narrowing = false;
    else if (beforeValue !== undefined && afterValue !== undefined) {
      if (keyword === "allOf") narrowing = afterValue.length > beforeValue.length;
      else if (keyword === "anyOf") narrowing = afterValue.length < beforeValue.length;
    }
    emitChange(
      emit,
      constraintBump(direction, narrowing),
      "changed",
      entity,
      compositionPath,
      `${subject} changes schema composition ${keyword} at ${path}; compatibility cannot be proven.`,
    );
  }
};

const diffSchema = (
  beforeValue: unknown,
  afterValue: unknown,
  path: string,
  direction: SchemaDirection,
  entity: ChangeEntity,
  subject: string,
  emit: Emit,
): void => {
  if (jsonEquals(beforeValue, afterValue)) return;
  const before = beforeValue === true ? {} : beforeValue;
  const after = afterValue === true ? {} : afterValue;
  if (jsonEquals(before, after)) return;
  if (before === false || after === false) {
    const narrowing = after === false;
    emitChange(
      emit,
      constraintBump(direction, narrowing),
      "changed",
      entity,
      path,
      `${subject} ${narrowing ? "narrows" : "broadens"} the ${schemaNoun(direction)} schema at ${path} from ${preview(beforeValue)} to ${preview(afterValue)}.`,
    );
    return;
  }
  if (!isRecord(before) || !isRecord(after)) {
    emitChange(
      emit,
      "major",
      "changed",
      entity,
      path,
      `${subject} changes the ${schemaNoun(direction)} schema at ${path} in a way whose compatibility cannot be proven.`,
    );
    return;
  }
  diffSchemaObjects(before, after, path, direction, entity, subject, emit);
};

const diffNamedField = (
  before: unknown,
  after: unknown,
  bump: ChangeBump,
  entity: ChangeEntity,
  path: string,
  label: string,
  emit: Emit,
) => {
  if (!jsonEquals(before, after)) {
    emitChange(emit, bump, "changed", entity, path, `${label} changed.`);
  }
};

const diffTool = (before: Tool, after: Tool, path: string, emit: Emit) => {
  const subject = `Tool ${JSON.stringify(before.name)}`;
  diffNamedField(before.title, after.title, "patch", "tool", `${path}.title`, `${subject} title`, emit);
  diffNamedField(before.description, after.description, "patch", "tool", `${path}.description`, `${subject} description`, emit);
  diffNamedField(before._meta, after._meta, "patch", "tool", `${path}._meta`, `${subject} metadata`, emit);
  diffSchema(before.inputSchema, after.inputSchema, `${path}.inputSchema`, "input", "tool", subject, emit);

  if (before.outputSchema === undefined && after.outputSchema !== undefined) {
    emitChange(emit, "minor", "added", "tool", `${path}.outputSchema`, `${subject} adds a structured output schema.`);
  } else if (before.outputSchema !== undefined && after.outputSchema === undefined) {
    emitChange(emit, "major", "removed", "tool", `${path}.outputSchema`, `${subject} removes its structured output schema.`);
  } else if (before.outputSchema !== undefined && after.outputSchema !== undefined) {
    diffSchema(before.outputSchema, after.outputSchema, `${path}.outputSchema`, "output", "tool", subject, emit);
  }

  const beforeSemantics = httpSemantics(before.annotations);
  const afterSemantics = httpSemantics(after.annotations);
  if (!jsonEquals(beforeSemantics, afterSemantics)) {
    emitChange(
      emit,
      "major",
      "changed",
      "tool",
      `${path}.annotations`,
      `${subject} changes HTTP semantics from ${beforeSemantics.method} to ${afterSemantics.method}; the route moves.`,
    );
  } else if (!jsonEquals(before.annotations ?? {}, after.annotations ?? {})) {
    emitChange(emit, "patch", "changed", "tool", `${path}.annotations`, `${subject} annotations changed without moving the route.`);
  }
};

const diffResource = (before: Resource, after: Resource, path: string, emit: Emit) => {
  const subject = `Resource ${JSON.stringify(before.uri)}`;
  diffNamedField(before.name, after.name, "patch", "resource", `${path}.name`, `${subject} name`, emit);
  diffNamedField(before.title, after.title, "patch", "resource", `${path}.title`, `${subject} title`, emit);
  diffNamedField(before.description, after.description, "patch", "resource", `${path}.description`, `${subject} description`, emit);
  diffNamedField(before.size, after.size, "patch", "resource", `${path}.size`, `${subject} size`, emit);
  diffNamedField(before._meta, after._meta, "patch", "resource", `${path}._meta`, `${subject} metadata`, emit);
  diffNamedField(before.mimeType, after.mimeType, "major", "resource", `${path}.mimeType`, `${subject} MIME type`, emit);
};

const diffTemplate = (before: ResourceTemplate, after: ResourceTemplate, path: string, emit: Emit) => {
  const subject = `Resource template ${JSON.stringify(before.uriTemplate)}`;
  diffNamedField(before.name, after.name, "patch", "resourceTemplate", `${path}.name`, `${subject} name`, emit);
  diffNamedField(before.title, after.title, "patch", "resourceTemplate", `${path}.title`, `${subject} title`, emit);
  diffNamedField(before.description, after.description, "patch", "resourceTemplate", `${path}.description`, `${subject} description`, emit);
  diffNamedField(before._meta, after._meta, "patch", "resourceTemplate", `${path}._meta`, `${subject} metadata`, emit);
  diffNamedField(before.mimeType, after.mimeType, "major", "resourceTemplate", `${path}.mimeType`, `${subject} MIME type`, emit);
};

const argumentRequired = (argument: PromptArgument) => argument.required ?? false;

const diffPrompt = (before: Prompt, after: Prompt, path: string, emit: Emit) => {
  const subject = `Prompt ${JSON.stringify(before.name)}`;
  diffNamedField(before.title, after.title, "patch", "prompt", `${path}.title`, `${subject} title`, emit);
  diffNamedField(before.description, after.description, "patch", "prompt", `${path}.description`, `${subject} description`, emit);
  diffNamedField(before._meta, after._meta, "patch", "prompt", `${path}._meta`, `${subject} metadata`, emit);

  const beforeArgs = new Map((before.arguments ?? []).map((argument) => [argument.name, argument]));
  const afterArgs = new Map((after.arguments ?? []).map((argument) => [argument.name, argument]));
  for (const name of [...new Set([...beforeArgs.keys(), ...afterArgs.keys()])].sort()) {
    const oldArgument = beforeArgs.get(name);
    const newArgument = afterArgs.get(name);
    const argumentPath = `${path}.arguments${memberPath("", name)}`;
    if (oldArgument === undefined && newArgument !== undefined) {
      emitChange(
        emit,
        argumentRequired(newArgument) ? "major" : "minor",
        "added",
        "prompt",
        argumentPath,
        `${subject} adds ${argumentRequired(newArgument) ? "required" : "optional"} argument ${JSON.stringify(name)}.`,
      );
    } else if (oldArgument !== undefined && newArgument === undefined) {
      emitChange(emit, "major", "removed", "prompt", argumentPath, `${subject} removes argument ${JSON.stringify(name)}.`);
    } else if (oldArgument !== undefined && newArgument !== undefined) {
      if (argumentRequired(oldArgument) !== argumentRequired(newArgument)) {
        emitChange(
          emit,
          argumentRequired(newArgument) ? "major" : "minor",
          "changed",
          "prompt",
          `${argumentPath}.required`,
          argumentRequired(newArgument)
            ? `${subject} newly requires argument ${JSON.stringify(name)}.`
            : `${subject} no longer requires argument ${JSON.stringify(name)}.`,
        );
      }
      diffNamedField(
        oldArgument.description,
        newArgument.description,
        "patch",
        "prompt",
        `${argumentPath}.description`,
        `${subject} argument ${JSON.stringify(name)} description`,
        emit,
      );
    }
  }
};

const diffEvent = (before: EventType, after: EventType, path: string, emit: Emit) => {
  const subject = `Event ${JSON.stringify(before.name)}`;
  diffNamedField(before.description, after.description, "patch", "event", `${path}.description`, `${subject} description`, emit);
  diffNamedField(before._meta, after._meta, "patch", "event", `${path}._meta`, `${subject} metadata`, emit);
  diffSchema(before.inputSchema, after.inputSchema, `${path}.inputSchema`, "input", "event", subject, emit);
  diffSchema(before.payloadSchema, after.payloadSchema, `${path}.payloadSchema`, "output", "event", subject, emit);
  const beforeDelivery = new Set(before.delivery);
  const afterDelivery = new Set(after.delivery);
  for (const delivery of [...new Set([...beforeDelivery, ...afterDelivery])].sort()) {
    const had = beforeDelivery.has(delivery);
    const has = afterDelivery.has(delivery);
    if (had === has) continue;
    emitChange(
      emit,
      has ? "minor" : "major",
      has ? "added" : "removed",
      "event",
      `${path}.delivery`,
      `${subject} ${has ? "adds" : "removes"} ${delivery} delivery.`,
    );
  }
};

const diffCollection = <A>(
  beforeItems: ReadonlyArray<A>,
  afterItems: ReadonlyArray<A>,
  keyOf: (item: A) => string,
  collection: string,
  entity: ChangeEntity,
  noun: string,
  compare: (before: A, after: A, path: string, emit: Emit) => void,
  emit: Emit,
) => {
  const beforeByKey = new Map(beforeItems.map((item) => [keyOf(item), item]));
  const afterByKey = new Map(afterItems.map((item) => [keyOf(item), item]));
  for (const item of beforeItems) {
    const key = keyOf(item);
    const after = afterByKey.get(key);
    const path = `${collection}${memberPath("", key)}`;
    if (after === undefined) {
      emitChange(emit, "major", "removed", entity, path, `${noun} ${JSON.stringify(key)} was removed.`);
    } else {
      compare(item, after, path, emit);
    }
  }
  for (const item of afterItems) {
    const key = keyOf(item);
    if (!beforeByKey.has(key)) {
      emitChange(emit, "minor", "added", entity, `${collection}${memberPath("", key)}`, `${noun} ${JSON.stringify(key)} was added.`);
    }
  }
};

const diffCapabilityFlags = (
  before: unknown,
  after: unknown,
  path: string,
  label: string,
  emit: Emit,
) => {
  if (!isRecord(before) || !isRecord(after)) return;
  for (const key of sortedUnionKeys(before, after)) {
    const beforeEnabled = before[key] === true;
    const afterEnabled = after[key] === true;
    if (beforeEnabled === afterEnabled) continue;
    emitChange(
      emit,
      afterEnabled ? "minor" : "major",
      afterEnabled ? "added" : "removed",
      "capability",
      `${path}.${key}`,
      `${label} ${afterEnabled ? "adds" : "removes"} capability flag ${key}.`,
    );
  }
};

const diffCapabilities = (beforeCapabilities: Capabilities, afterCapabilities: Capabilities, emit: Emit) => {
  const before = beforeCapabilities as unknown as Record<string, unknown>;
  const after = afterCapabilities as unknown as Record<string, unknown>;
  for (const key of sortedUnionKeys(before, after)) {
    const path = `capabilities.${key}`;
    const beforeHas = hasKey(before, key) && before[key] !== undefined;
    const afterHas = hasKey(after, key) && after[key] !== undefined;
    if (!beforeHas && afterHas) {
      emitChange(emit, "minor", "added", "capability", path, `Server adds capability ${key}.`);
    } else if (beforeHas && !afterHas) {
      emitChange(emit, "major", "removed", "capability", path, `Server removes capability ${key}.`);
    } else if (key === "extensions" && isRecord(before[key]) && isRecord(after[key])) {
      const beforeExtensions = before[key] as Record<string, unknown>;
      const afterExtensions = after[key] as Record<string, unknown>;
      for (const extension of sortedUnionKeys(beforeExtensions, afterExtensions)) {
        const extensionPath = `${path}${memberPath("", extension)}`;
        if (!hasKey(beforeExtensions, extension)) {
          emitChange(emit, "minor", "added", "capability", extensionPath, `Server adds extension capability ${extension}.`);
        } else if (!hasKey(afterExtensions, extension)) {
          emitChange(emit, "major", "removed", "capability", extensionPath, `Server removes extension capability ${extension}.`);
        } else if (!jsonEquals(beforeExtensions[extension], afterExtensions[extension])) {
          emitChange(
            emit,
            "major",
            "changed",
            "capability",
            extensionPath,
            `Server changes extension capability ${extension}; compatibility cannot be proven.`,
          );
        }
      }
    } else {
      diffCapabilityFlags(before[key], after[key], path, `Capability ${key}`, emit);
    }
  }
};

const diffServerMetadata = (before: ServerSnapshot, after: ServerSnapshot, emit: Emit) => {
  diffNamedField(before.server.name, after.server.name, "patch", "server", "server.name", "Server name", emit);
  diffNamedField(before.server.version, after.server.version, "patch", "server", "server.version", "Server version", emit);
  diffNamedField(before.server.title, after.server.title, "patch", "server", "server.title", "Server title", emit);
  diffNamedField(before.server.instructions, after.server.instructions, "patch", "server", "server.instructions", "Server instructions", emit);
  diffNamedField(before.protocolVersion, after.protocolVersion, "patch", "server", "protocolVersion", "MCP protocol version", emit);
};

export const diffSnapshots = (before: ServerSnapshot, after: ServerSnapshot): SnapshotDiff => {
  const changes: Array<Change> = [];
  const emit: Emit = (change) => changes.push(change);

  diffServerMetadata(before, after, emit);
  diffCapabilities(before.capabilities, after.capabilities, emit);
  diffCollection(before.tools, after.tools, (tool) => tool.name, "tools", "tool", "Tool", diffTool, emit);
  diffCollection(before.resources, after.resources, (resource) => resource.uri, "resources", "resource", "Resource", diffResource, emit);
  diffCollection(
    before.resourceTemplates,
    after.resourceTemplates,
    (template) => template.uriTemplate,
    "resourceTemplates",
    "resourceTemplate",
    "Resource template",
    diffTemplate,
    emit,
  );
  diffCollection(before.prompts, after.prompts, (prompt) => prompt.name, "prompts", "prompt", "Prompt", diffPrompt, emit);
  diffCollection(before.events, after.events, (event) => event.name, "events", "event", "Event", diffEvent, emit);

  const bump = changes.reduce<SemverBump>(
    (highest, change) => (bumpRank[change.bump] > bumpRank[highest] ? change.bump : highest),
    "none",
  );
  return { bump, changes };
};
