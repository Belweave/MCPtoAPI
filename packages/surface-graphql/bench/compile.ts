/**
 * ADR-0016 compile bench: IR -> OpenAPI and IR -> GraphQL for one 500-tool server, each under 50 ms (median of 7
 * warm runs). It runs serially in its own process, after the test suite, so parallel test workers do not share the CPU
 * with the timed compiles.
 */
import { Effect } from "effect";
import { Digest } from "effect/crypto";
import { decodeServerSnapshot } from "@mcptoapi/ir";
import { compileGraphql } from "@mcptoapi/surface-graphql";
import { compileRest } from "@mcptoapi/surface-rest";

const budgetMs = 50;
const toolCount = 500;
const runs = 7;

const tools = Array.from({ length: toolCount }, (_, index) => ({
  name: `tool_${index}`,
  inputSchema: {
    type: "object",
    properties: { q: { type: "string" }, limit: { type: "integer" } },
    required: ["q"],
  },
  ...(index % 2 === 0 ? { outputSchema: { type: "object", properties: { ok: { type: "boolean" } } } } : {}),
  ...(index % 3 === 0 ? { annotations: { readOnlyHint: true } } : {}),
}));

const snapshot = await Effect.runPromise(
  decodeServerSnapshot({
    ir: "mcptoapi.ir/v0",
    server: { name: "bench", version: "1.0.0" },
    protocolVersion: "2025-11-25",
    capabilities: { tools: {} },
    tools,
    resources: [],
    resourceTemplates: [],
    prompts: [],
    events: [],
  }),
);
const servers = [{ slug: "bench", snapshot }];

const measure = async (label: string, compile: () => Promise<{ readonly routes: ReadonlyArray<unknown> }>) => {
  const warm = await compile();
  if (warm.routes.length !== toolCount) throw new Error(`${label}: expected ${toolCount} routes, got ${warm.routes.length}`);
  const times: Array<number> = [];
  for (let index = 0; index < runs; index++) {
    const started = performance.now();
    await compile();
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(runs / 2)]!;
  console.log(`${label} compile: ${toolCount} tools median ${median.toFixed(2)} ms, runs [${times.map((time) => time.toFixed(2)).join(", ")}] ms`);
  return median;
};

const rest = await measure("openapi", () => Effect.runPromise(compileRest({ servers }).pipe(Effect.provide(Digest.layerWebCrypto))));
const graphqlMedian = await measure("graphql", () => Effect.runPromise(compileGraphql({ servers }).pipe(Effect.provide(Digest.layerWebCrypto))));

const over = [["openapi", rest], ["graphql", graphqlMedian]].filter(([, median]) => (median as number) >= budgetMs);
if (over.length > 0) {
  console.error(`compile budget exceeded (${budgetMs} ms): ${over.map(([label, median]) => `${label} ${(median as number).toFixed(2)} ms`).join(", ")}`);
  process.exit(1);
}
