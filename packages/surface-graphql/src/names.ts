/** GraphQL name sanitization and deterministic collision allocation. */

const invalidNameChars = /[^_0-9A-Za-z]/gu;

/** Makes one valid GraphQL name. Names beginning with `__` are reserved by the specification. */
export const sanitizeGraphqlName = (value: string, fallback = "_"): string => {
  let out = value.replace(invalidNameChars, "_");
  if (out.length === 0) out = fallback;
  if (!/^[_A-Za-z]/u.test(out)) out = `_${out}`;
  if (out.startsWith("__")) out = `x${out}`;
  return out;
};

/** PascalCase type-name base, still passed through collision allocation by callers. */
export const pascalGraphqlName = (value: string, fallback = "Type"): string => {
  const parts = value
    .replace(invalidNameChars, "_")
    .split(/_+/u)
    .filter((part) => part.length > 0);
  let out = parts.map((part) => `${part[0]!.toUpperCase()}${part.slice(1)}`).join("");
  if (out.length === 0) out = fallback;
  if (!/^[_A-Za-z]/u.test(out)) out = `T${out}`;
  if (out.startsWith("__")) out = `T${out.slice(2)}`;
  return out;
};

/** Enum values use a conservative upper-case spelling while retaining their raw value in the enum mapping. */
export const sanitizeEnumValueName = (value: string): string => {
  const out = sanitizeGraphqlName(value.toUpperCase(), "VALUE");
  return out === "TRUE" || out === "FALSE" || out === "NULL" ? `VALUE_${out}` : out;
};

/**
 * Allocates unique names in one GraphQL namespace. Suffixes are positional but deterministic:
 * the same snapshot in the same order always compiles to the same schema.
 */
export class NameAllocator {
  private readonly used = new Set<string>();

  constructor(private readonly fallback = "_") {}

  allocate(wanted: string): string {
    const base = sanitizeGraphqlName(wanted, this.fallback);
    if (!this.used.has(base)) {
      this.used.add(base);
      return base;
    }
    for (let suffix = 2; ; suffix++) {
      const candidate = `${base}_${suffix}`;
      if (!this.used.has(candidate)) {
        this.used.add(candidate);
        return candidate;
      }
    }
  }

  allocateType(wanted: string): string {
    return this.allocate(pascalGraphqlName(wanted, this.fallback === "_" ? "Type" : this.fallback));
  }
}
