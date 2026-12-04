import type { JsonSchemaDocument } from "@mcptoapi/ir";

/**
 * Executor's public `describe` result exposes TypeScript signatures rather than the original JSON
 * Schema documents. This parser is deliberately conservative: constructs it understands become
 * equivalent JSON Schema structure; constructs it cannot represent become `{}` (admission of any
 * JSON value) rather than a guessed restriction.
 */
interface Token {
  readonly kind: "identifier" | "string" | "number" | "punct";
  readonly value: string;
}

const punctuation = new Set(["{", "}", "[", "]", "(", ")", "<", ">", ",", ";", ":", "|", "&", "?", "="]);

const tokenize = (text: string): readonly Token[] => {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (/\s/u.test(char)) {
      index += 1;
      continue;
    }
    if (char === "/" && text.charAt(index + 1) === "/") {
      const end = text.indexOf("\n", index + 2);
      index = end === -1 ? text.length : end + 1;
      continue;
    }
    if (char === "/" && text.charAt(index + 1) === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 2;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      let end = index + 1;
      let value = "";
      while (end < text.length) {
        const current = text.charAt(end);
        if (current === "\\") {
          const escaped = text.charAt(end + 1);
          if (escaped === "n") value += "\n";
          else if (escaped === "r") value += "\r";
          else if (escaped === "t") value += "\t";
          else value += escaped;
          end += 2;
          continue;
        }
        if (current === char) break;
        value += current;
        end += 1;
      }
      tokens.push({ kind: "string", value });
      index = end + 1;
      continue;
    }
    if (/[0-9]/u.test(char) || (char === "-" && /[0-9]/u.test(text.charAt(index + 1)))) {
      let end = index + 1;
      while (end < text.length && /[0-9.eE+-]/u.test(text.charAt(end))) end += 1;
      tokens.push({ kind: "number", value: text.slice(index, end) });
      index = end;
      continue;
    }
    if (/[A-Za-z_$]/u.test(char)) {
      let end = index + 1;
      while (end < text.length && /[A-Za-z0-9_$]/u.test(text.charAt(end))) end += 1;
      tokens.push({ kind: "identifier", value: text.slice(index, end) });
      index = end;
      continue;
    }
    if (punctuation.has(char)) {
      tokens.push({ kind: "punct", value: char });
      index += 1;
      continue;
    }
    // Unknown TypeScript syntax is skipped by the tokenizer. The parser's fallback remains permissive.
    index += 1;
  }
  return tokens;
};

const schema = (fields: Readonly<Record<string, unknown>>): JsonSchemaDocument => ({ ...fields });

const literalSchema = (value: string | number | boolean): JsonSchemaDocument => {
  if (typeof value === "string") return schema({ type: "string", const: value });
  if (typeof value === "number") return schema({ type: "number", const: value });
  return schema({ type: "boolean", const: value });
};

const isNullSchema = (part: JsonSchemaDocument): boolean => part.type === "null";

const unionSchema = (parts: readonly JsonSchemaDocument[]): JsonSchemaDocument => {
  if (parts.length === 0) return schema({});
  if (parts.length === 1) return parts[0] ?? schema({});
  const allLiterals = parts.every((part) => typeof part.const === "string" || typeof part.const === "number" || typeof part.const === "boolean");
  if (allLiterals) {
    const values = parts.map((part) => part.const);
    const types = [...new Set(parts.map((part) => part.type).filter((type): type is string => typeof type === "string"))];
    return schema(types.length === 1 ? { type: types[0], enum: values } : { enum: values });
  }
  const nullCount = parts.filter(isNullSchema).length;
  const nonNull = parts.filter((part) => !isNullSchema(part));
  if (nullCount > 0 && nonNull.length === 1) {
    const only = nonNull[0] ?? {};
    if (typeof only.type === "string") return { ...only, type: [only.type, "null"] };
    if (Array.isArray(only.type)) return { ...only, type: [...new Set([...only.type, "null"])] };
  }
  return schema({ anyOf: [...parts] });
};

class TypeParser {
  private index = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.index];
  }

  private take(): Token | undefined {
    const token = this.tokens[this.index];
    this.index += 1;
    return token;
  }

  private consume(value: string): boolean {
    if (this.peek()?.value !== value) return false;
    this.index += 1;
    return true;
  }

  parse(): JsonSchemaDocument {
    return this.parseUnion();
  }

  private parseUnion(): JsonSchemaDocument {
    const parts = [this.parseIntersection()];
    while (this.consume("|")) parts.push(this.parseIntersection());
    return unionSchema(parts);
  }

  private parseIntersection(): JsonSchemaDocument {
    const parts = [this.parsePostfix()];
    while (this.consume("&")) parts.push(this.parsePostfix());
    return parts.length === 1 ? (parts[0] ?? schema({})) : schema({ allOf: parts });
  }

  private parsePostfix(): JsonSchemaDocument {
    let result = this.parsePrimary();
    while (this.consume("[")) {
      if (!this.consume("]")) {
        // A non-empty bracket here is not an array suffix; leave the type permissive.
        while (this.peek() !== undefined && !this.consume("]")) this.take();
      }
      result = schema({ type: "array", items: result });
    }
    return result;
  }

  private parsePrimary(): JsonSchemaDocument {
    const token = this.take();
    if (token === undefined) return schema({});
    if (token.value === "(") {
      const inner = this.parseUnion();
      this.consume(")");
      return inner;
    }
    if (token.value === "{") return this.parseObject();
    if (token.value === "[") return this.parseTuple();
    if (token.kind === "string") return literalSchema(token.value);
    if (token.kind === "number") {
      const value = Number(token.value);
      return Number.isFinite(value) ? literalSchema(value) : schema({ type: "number" });
    }
    if (token.kind !== "identifier") return schema({});
    switch (token.value) {
      case "string":
        return schema({ type: "string" });
      case "number":
        return schema({ type: "number" });
      case "boolean":
        return schema({ type: "boolean" });
      case "null":
        return schema({ type: "null" });
      case "true":
        return literalSchema(true);
      case "false":
        return literalSchema(false);
      case "object":
        return schema({ type: "object" });
      case "Array":
      case "ReadonlyArray": {
        const item = this.consume("<") ? this.parseUnion() : schema({});
        this.consume(">");
        return schema({ type: "array", items: item });
      }
      case "Record": {
        if (!this.consume("<")) return schema({ type: "object" });
        this.parseUnion();
        this.consume(",");
        const values = this.parseUnion();
        this.consume(">");
        return schema({ type: "object", additionalProperties: values });
      }
      case "Promise": {
        if (!this.consume("<")) return schema({});
        const value = this.parseUnion();
        this.consume(">");
        return value;
      }
      case "unknown":
      case "any":
      case "undefined":
      case "void":
        return schema({});
      default:
        // Named aliases and generics cannot be resolved from a signature alone. Consume their type
        // arguments when present so the parser stays in sync, but admit any JSON value.
        if (this.consume("<")) {
          let depth = 1;
          while (depth > 0 && this.peek() !== undefined) {
            const current = this.take();
            if (current?.value === "<") depth += 1;
            if (current?.value === ">") depth -= 1;
          }
        }
        return schema({});
    }
  }

  private parseTuple(): JsonSchemaDocument {
    const items: JsonSchemaDocument[] = [];
    while (this.peek() !== undefined && this.peek()?.value !== "]") {
      if (this.consume(",") || this.consume(";")) continue;
      items.push(this.parseUnion());
      this.consume(",");
    }
    this.consume("]");
    return schema({ type: "array", prefixItems: items, minItems: items.length, maxItems: items.length });
  }

  private parseObject(): JsonSchemaDocument {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    let additionalProperties: unknown;
    while (this.peek() !== undefined && this.peek()?.value !== "}") {
      if (this.consume(",") || this.consume(";")) continue;
      if (this.peek()?.value === "readonly") this.take();
      if (this.consume("[")) {
        // Index signature: [key: string]: Value. Only the value schema is representable.
        this.take();
        this.consume(":");
        this.take();
        this.consume("]");
        this.consume(":");
        additionalProperties = this.parseUnion();
        if (!this.consume(";")) this.consume(",");
        continue;
      }
      const keyToken = this.take();
      if (keyToken === undefined || (keyToken.kind !== "identifier" && keyToken.kind !== "string")) {
        this.take();
        continue;
      }
      const key = keyToken.value;
      const optional = this.consume("?");
      if (!this.consume(":")) continue;
      properties[key] = this.parseUnion();
      if (!optional) required.push(key);
      if (!this.consume(";")) this.consume(",");
    }
    this.consume("}");
    return schema({
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      ...(additionalProperties === undefined ? {} : { additionalProperties }),
    });
  }
}

/** Parse one TypeScript type expression into a conservative JSON Schema document. */
export const jsonSchemaFromTypeScript = (typeText: string): JsonSchemaDocument => new TypeParser(tokenize(typeText)).parse();

const matchingDelimiter = (text: string, start: number, open: string, close: string): number => {
  let depth = 0;
  let quote: string | undefined;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quote !== undefined) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === open) depth += 1;
    if (char === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
};

const topLevelColon = (text: string): number => {
  let round = 0;
  let curly = 0;
  let square = 0;
  let angle = 0;
  let quote: string | undefined;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quote !== undefined) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(") round += 1;
    if (char === ")") round -= 1;
    if (char === "{") curly += 1;
    if (char === "}") curly -= 1;
    if (char === "[") square += 1;
    if (char === "]") square -= 1;
    if (char === "<") angle += 1;
    if (char === ">") angle -= 1;
    if (char === ":" && round === 0 && curly === 0 && square === 0 && angle === 0) return index;
  }
  return -1;
};

export interface SignatureSchemas {
  readonly inputSchema: JsonSchemaDocument;
  readonly outputSchema?: JsonSchemaDocument;
}

/** Extract `(input: I): Promise<O>` from an Executor describe signature and convert both types. */
export const schemasFromSignature = (signature: string): SignatureSchemas => {
  const openParameters = signature.indexOf("(");
  if (openParameters === -1) return { inputSchema: schema({ type: "object" }) };
  const closeParameters = matchingDelimiter(signature, openParameters, "(", ")");
  if (closeParameters === -1) return { inputSchema: schema({ type: "object" }) };
  const parameters = signature.slice(openParameters + 1, closeParameters).trim();
  let inputType = "{}";
  if (parameters.length > 0) {
    const colon = topLevelColon(parameters);
    inputType = (colon === -1 ? parameters : parameters.slice(colon + 1)).trim();
    const defaultAt = inputType.indexOf("=");
    if (defaultAt !== -1) inputType = inputType.slice(0, defaultAt).trim();
  }
  const inputSchema = jsonSchemaFromTypeScript(inputType === "" ? "{}" : inputType);
  const tail = signature.slice(closeParameters + 1);
  const promise = /Promise\s*</u.exec(tail);
  if (promise === null) return { inputSchema };
  const openOutput = (promise.index ?? 0) + promise[0].length - 1;
  const closeOutput = matchingDelimiter(tail, openOutput, "<", ">");
  if (closeOutput === -1) return { inputSchema };
  const outputType = tail.slice(openOutput + 1, closeOutput).trim();
  return { inputSchema, outputSchema: jsonSchemaFromTypeScript(outputType) };
};
