# T08: GraphQL surface (`@mcptoapi/surface-graphql`)

Stage S3 · Depends on: T04, T06 · Budget: about 120K tokens

## Goal
IR compiles to a GraphQL schema (graphql 17.1.0) with resolvers that call the gateway's internal call function, and a
property test proves REST ≡ GraphQL ≡ IR.

## Deliverables
- Namespaced root fields (`query { linear { issues } }`). readOnly → Query, others → Mutation, events → Subscription
  (graphql-sse). Types come from `outputSchema` (objects, enums, unions via `oneOf`), with a `JSON` scalar fallback and Relay
  connections for paginated lists. Input types come from `inputSchema`.
- Interactions surface as a union result `InputRequired | <Payload>`.
- Served at `/v1/graphql` with GraphiQL available (assets only, not bundled into the gateway Worker).

## Acceptance
Passes the surface-kit conformance kit. Property test: for generated snapshots, the set of REST operations equals the set of GraphQL fields
and agrees with `httpSemantics`. Compiling 500 tools takes under 50 ms. Breaks are proven.
