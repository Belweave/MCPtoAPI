/**
 * Bundle-time stand-in for `ajv`. The legacy MCP SDK imports Ajv statically, but the connector always passes its own
 * validator, so Ajv is never constructed. Ajv compiles schemas with `eval`, which Workers forbid.
 */
export default class Ajv {
  constructor() {
    throw new Error("Ajv is not available on Workers; pass a jsonSchemaValidator");
  }
}
