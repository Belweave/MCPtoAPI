# @mcptoapi/surface-graphql

Compiles IR into a GraphQL schema (`graphql` 17.1.0) with namespaced root fields, Relay connections and subscriptions over events.

Design decisions: ADR-0005 in [docs/adr](../../docs/adr). This package is a compiler only: it never serves HTTP and never imports the gateway.

## Shape

Each mounted server becomes one namespace below each operation root. `httpSemantics(tool.annotations).graphql` chooses the operation:

```graphql
query { linear { list_issues(input: ..., continue: ...) resources { ... } prompts { ... } } }
mutation { linear { create_issue(input: ..., continue: ...) } }
subscription { linear { issue_updated(input: ...) } }
```

The namespace field and type names are valid GraphQL names derived from the project mount slug. URL slugs that are not valid GraphQL names (for example `crm-eu`) are sanitized (`crm_eu`); the route table still uses the original slug in `server` and uses the executable field coordinate in `path` (for example `query.crm_eu.list_issues`).

## Runtime seam

Compiled fields carry resolvers, but this package does not know how to reach an upstream. A host serving the schema provides `context.mcptoapi.call(invocation)`. Tool calls use the connector outcome shape:

- `{ _tag: "Complete", result }` for a completed MCP call;
- `{ _tag: "InputRequired", requestState, inputRequests }` when more input is required.

Subscriptions use `context.mcptoapi.subscribe`. This indirection is the compile/serve boundary; the gateway slice binds these functions without this package depending on `packages/gateway`.

## Result and interaction mapping

Every tool field returns a union of its output object type(s) and:

```graphql
type InputRequired {
  requestState: String!
  inputRequests: JSON!
}
```

Every invocation field has `continue: ContinueInput`, where `ContinueInput` carries `requestState` and `inputResponses`.

GraphQL unions can contain only object types. When a tool has no `outputSchema`, or its output schema does not map to an object type, the compiler emits an output wrapper object with a `value` field. That `value` field is the `JSON` scalar fallback (or the mapped scalar/list when one exists). This is the only way to keep the interaction union representable in GraphQL.

If `result.isError` is true, the resolver throws a `GraphQLError` whose `extensions.problem` is an RFC 9457-shaped object:

```json
{
  "type": "https://mcptoapi.com/problems/upstream-tool-error",
  "title": "Upstream tool returned an error",
  "status": 502,
  "detail": "first text content item, or a generic message",
  "server": "<mount slug>",
  "tool": "<upstream tool name>"
}
```

## JSON Schema mapping

The GraphQL types are structural; validation keywords remain in the lossless IR and in the route table for the gateway's runtime validator.

Input schemas map to input types and output schemas map to output types as follows:

| JSON Schema | GraphQL |
| --- | --- |
| `string` | `String` |
| `number` | `Float` |
| `integer` | `Int` (GraphQL's 32-bit integer type) |
| `boolean` | `Boolean` |
| string-valued `enum` or string `const` | enum type; enum internals preserve the original string values |
| `array` | list; item types are non-null unless the item schema admits `null` |
| `object` with declared properties | object/input object type; `required` properties are non-null unless the property schema admits `null` |
| output `oneOf` object variants | union type; at a tool root the variants are included directly in the tool result union |
| local `$ref` | followed within the same JSON Schema document, including recursive object references |
| empty objects, external refs, `allOf`, `anyOf`, input `oneOf`, mixed type unions, tuples and schemas with no structural type | `JSON` scalar |

Validation constraints (`pattern`, `minimum`, formats, additional JSON Schema annotations and so on) do not alter the GraphQL type. GraphQL input objects cannot express undeclared `additionalProperties`; declared properties are typed and the exact schema remains available in the route table. Non-GraphQL property names are sanitized, collisions receive deterministic numeric suffixes, and generated input object types retain enough metadata for resolvers to restore the original JSON property names before invoking the host.

## Resources, prompts, completions and events

`resources` contains:

- `list(first, after, before, last)`: a Relay-style connection over resource metadata pinned in the snapshot;
- one `JSON` leaf field per advertised resource, which invokes the host read operation;
- `resourceTemplates`, with one typed input field per URI template.

`prompts` contains one leaf per prompt with typed string arguments. `complete` is a single typed completion operation. Events compile to subscription fields with typed input and payload types. Artifact metadata records the advertised facets for `graphqlProjectedFacets` and the surface conformance kit.

## Name allocation

GraphQL names must match `[_A-Za-z][_0-9A-Za-z]*` and must not begin with `__`. The compiler replaces invalid characters with `_`, prefixes leading digits, and prefixes reserved introspection-like names. If two names collide in one namespace, later names receive `_2`, `_3`, ... in snapshot order. Compilation is deterministic: the same snapshot produces byte-identical SDL.

## Overrides and errors

The shared tool overrides are validated for unknown servers/tools. `rename` and `hide` apply to GraphQL fields; `method` and `path` are REST-only and ignored here. Duplicate mount slugs fail with `SurfaceCompileError` (`duplicate-server`).

Rules: see [AGENTS.md](../../AGENTS.md). Tests live in `test/` and reach this package only through its public exports.
