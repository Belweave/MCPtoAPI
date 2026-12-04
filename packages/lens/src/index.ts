/**
 * Declarative lenses (ADR-0006): server-specific adapters derive first-class IR tools without
 * mutating the lossless upstream snapshot. Includes the built-in Executor lens.
 */
export * from "./expression.ts";
export * from "./runtime.ts";
export * from "./type-signature.ts";
export * from "./executor.ts";
