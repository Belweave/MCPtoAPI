/**
 * Compiles IR into a GraphQL schema with namespaced root fields, Relay connections and subscriptions over events.
 */
export * from "./compile.ts";
export * from "./runtime.ts";
export { jsonScalar, restoreInputPropertyNames } from "./schema-mapping.ts";
export { sanitizeGraphqlName, pascalGraphqlName, NameAllocator } from "./names.ts";
