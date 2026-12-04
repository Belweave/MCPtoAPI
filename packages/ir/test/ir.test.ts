import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { Digest } from "effect/crypto";
import { decodeServerSnapshot, facetsOf, httpSemantics, irJsonSchema, snapshotDigest } from "@mcptoapi/ir";

const linearLike = {
  ir: "mcptoapi.ir/v0",
  server: { name: "linear", version: "1.0.0" },
  protocolVersion: "2026-07-28",
  capabilities: {
    tools: { listChanged: true },
    resources: {},
    extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
  },
  tools: [
    {
      name: "list_issues",
      inputSchema: { type: "object", properties: { team: { type: "string" } } },
      outputSchema: { type: "object" },
      annotations: { readOnlyHint: true },
    },
    { name: "create_issue", inputSchema: { type: "object", required: ["title"] } },
  ],
  resources: [{ uri: "linear://teams", name: "teams" }],
  resourceTemplates: [],
  prompts: [],
  events: [],
};

const decode = (input: unknown) => decodeServerSnapshot(input);

/** Reverses object key order at every depth, as a server with a different serializer would. */
const reverseKeysDeep = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(reverseKeysDeep)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseKeysDeep(v)]))
      : value;

describe("Capability IR", () => {
  it.effect("decodes a 2026-07-28 snapshot losslessly", () =>
    Effect.gen(function* () {
      const snapshot = yield* decode(linearLike);
      expect(snapshot.tools.map((t) => t.name)).toEqual(["list_issues", "create_issue"]);
      expect(snapshot.capabilities.extensions?.["io.modelcontextprotocol/ui"]).toEqual({
        mimeTypes: ["text/html;profile=mcp-app"],
      });
    }),
  );

  it.effect("keeps fields the IR does not model yet, verbatim", () =>
    Effect.gen(function* () {
      const future = structuredClone(linearLike) as Record<string, any>;
      future.server.websiteUrl = "https://linear.app";
      future.capabilities.experimental = { "vendor/x": { on: true } };
      future.capabilities.tasks = { requests: { tools: { call: {} } } };
      future.capabilities.tools.vendorFlag = 1;
      future.tools[0].icons = [{ src: "https://linear.app/icon.png", mimeType: "image/png" }];
      future.tools[0].execution = { taskSupport: "optional" };
      future.tools[0].annotations.vendorHint = "x";
      future.resources[0].annotations = { audience: ["user"] };
      const snapshot = yield* decode(future);
      expect(snapshot).toEqual(future);
    }),
  );

  it.effect("rejects an unknown protocol version", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(decode({ ...linearLike, protocolVersion: "2099-01-01" }));
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.effect("digest is stable under key reordering", () =>
    Effect.gen(function* () {
      const a = yield* decode(linearLike);
      const b = yield* decode(reverseKeysDeep(linearLike));
      expect(JSON.stringify(b.tools[0]?.inputSchema)).not.toBe(JSON.stringify(a.tools[0]?.inputSchema));
      expect(yield* snapshotDigest(a)).toBe(yield* snapshotDigest(b));
    }).pipe(Effect.provide(Digest.layerWebCrypto)),
  );

  it.effect("digest changes when a tool input schema changes", () =>
    Effect.gen(function* () {
      const a = yield* decode(linearLike);
      const changed = structuredClone(linearLike);
      changed.tools[1]!.inputSchema = { type: "object", required: ["title", "teamId"] };
      const b = yield* decode(changed);
      const [da, db] = [yield* snapshotDigest(a), yield* snapshotDigest(b)];
      expect(da).toMatch(/^sha256:[0-9a-f]{64}$/u);
      expect(da).not.toBe(db);
    }).pipe(Effect.provide(Digest.layerWebCrypto)),
  );

  it("maps annotations to HTTP semantics with MCP defaults", () => {
    expect(httpSemantics({ readOnlyHint: true }).method).toBe("GET");
    expect(httpSemantics({ readOnlyHint: true, destructiveHint: true }).method).toBe("GET");
    expect(httpSemantics({ idempotentHint: true, destructiveHint: false }).method).toBe("PUT");
    expect(httpSemantics({ idempotentHint: true }).method).toBe("DELETE");
    expect(httpSemantics({}).method).toBe("POST");
    expect(httpSemantics(undefined)).toEqual({ method: "POST", safe: false, idempotent: false, graphql: "mutation" });
  });

  it.effect("lights facets only from advertised capabilities", () =>
    Effect.gen(function* () {
      const snapshot = yield* decode(linearLike);
      const facets = facetsOf(snapshot);
      expect([...facets].sort()).toEqual(
        ["annotations", "interactions", "resources", "structuredOutput", "tools", "ui"].sort(),
      );
      const noCaps = yield* decode({ ...linearLike, capabilities: {} });
      expect(facetsOf(noCaps).size).toBe(0);
    }),
  );

  it("publishes the IR as a JSON Schema 2020-12 document", () => {
    const doc = irJsonSchema();
    expect(doc.dialect).toBe("draft-2020-12");
    expect(JSON.stringify(doc.schema)).toContain("protocolVersion");
  });
});
