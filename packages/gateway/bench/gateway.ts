/**
 * ADR-0016 overhead bench: paired samples of (gateway round trip) - (direct connector call) against one loopback
 * 2026 fixture. Pairing removes the upstream session cost instead of hiding gateway overhead beneath it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Effect, Layer } from "effect";
import { Digest } from "effect/crypto";
import { HttpRouter } from "effect/http";
import { McpUpstream, McpUpstreamLive } from "@mcptoapi/connector";
import { snapshotDigest } from "@mcptoapi/ir";
import { fixtureSpecs, startFixture } from "@mcptoapi/testing";
import { GatewayLive, GatewayMemoryLive } from "@mcptoapi/gateway";

const iterations = Number(process.env.BENCH_ITERATIONS ?? "200");
const batchSize = Number(process.env.BENCH_BATCH_SIZE ?? "50");
const baselinePath = new URL("./baseline.json", import.meta.url);
const writeBaseline = process.env.BENCH_WRITE_BASELINE === "1";
const regressionNoiseFloorMs = 0.1;

const percentile = (values: ReadonlyArray<number>, p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
};

const round = (value: number) => Math.round(value * 1000) / 1000;

const program = Effect.scoped(Effect.gen(function* () {
  const fixture = yield* startFixture(fixtureSpecs.modern);
  const upstream = yield* McpUpstream;
  const snapshot = yield* upstream.discover({ url: fixture.url });
  const digest = yield* snapshotDigest(snapshot).pipe(Effect.provide(Digest.layerWebCrypto));
  const project = {
    id: "bench-project",
    orgId: "bench-org",
    slug: "bench",
    publicDocs: false,
    servers: [{ slug: "fixture", target: { url: fixture.url }, snapshotDigest: digest, credentialMode: "none" as const }],
  };
  const memory = GatewayMemoryLive({
    projects: [project],
    keys: [{ key: "bench-key", projectId: project.id }],
    snapshots: [snapshot],
  });
  const layer = GatewayLive.pipe(Layer.provide(Layer.mergeAll(memory, McpUpstreamLive)));
  const app = HttpRouter.toWebHandler(layer, { disableLogger: true });
  yield* Effect.addFinalizer(() => Effect.promise(() => app.dispose()));

  const target = { url: fixture.url, protocolVersion: snapshot.protocolVersion };
  const args = { path: "bench.txt" };
  const directOnce = () => upstream.callTool(target, "read_file", args);
  const gatewayOnce = async () => {
    const response = await app.handler(new Request("http://bench.test/v1/fixture/read_file?path=bench.txt", {
      headers: { authorization: "Bearer bench-key" },
    }));
    if (response.status !== 200) throw new Error(`gateway returned ${response.status}`);
    await response.arrayBuffer();
  };
  const timeDirect = Effect.gen(function* () {
    const started = performance.now();
    for (let index = 0; index < batchSize; index++) {
      const outcome = yield* directOnce();
      if (outcome._tag !== "Complete") throw new Error("direct call did not complete");
    }
    return (performance.now() - started) / batchSize;
  });
  const timeGateway = Effect.promise(async () => {
    const started = performance.now();
    for (let index = 0; index < batchSize; index++) await gatewayOnce();
    return (performance.now() - started) / batchSize;
  });

  for (let index = 0; index < 10; index++) {
    yield* timeDirect;
    yield* timeGateway;
  }

  const overheads: Array<number> = [];
  const directSamples: Array<number> = [];
  const gatewaySamples: Array<number> = [];
  for (let index = 0; index < iterations; index++) {
    const directFirst = index % 2 === 0;
    const first = directFirst ? yield* timeDirect : yield* timeGateway;
    const second = directFirst ? yield* timeGateway : yield* timeDirect;
    const direct = directFirst ? first : second;
    const gateway = directFirst ? second : first;
    directSamples.push(direct);
    gatewaySamples.push(gateway);
    overheads.push(gateway - direct);
  }

  return {
    iterations,
    direct: { p50: round(percentile(directSamples, 50)), p99: round(percentile(directSamples, 99)) },
    gateway: { p50: round(percentile(gatewaySamples, 50)), p99: round(percentile(gatewaySamples, 99)) },
    overhead: { p50: round(percentile(overheads, 50)), p99: round(percentile(overheads, 99)) },
  };
}).pipe(Effect.provide(McpUpstreamLive)));

const result = await Effect.runPromise(program);
console.log(`gateway overhead p50 ${result.overhead.p50} ms, p99 ${result.overhead.p99} ms`);
console.log(`direct p50 ${result.direct.p50} ms, gateway p50 ${result.gateway.p50} ms, iterations ${result.iterations}`);

let failed = false;
if (result.overhead.p50 >= 3 || result.overhead.p99 >= 15) {
  console.error(`overhead target missed: p50 < 3 ms and p99 < 15 ms required`);
  failed = true;
}

if (writeBaseline) {
  writeFileSync(baselinePath, `${JSON.stringify({ version: 1, measuredAt: new Date().toISOString(), ...result }, null, 2)}\n`);
  console.log(`baseline written to ${baselinePath.pathname}`);
} else {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as { overhead: { p50: number; p99: number } };
  for (const key of ["p50", "p99"] as const) {
    const allowed = baseline.overhead[key] * 1.1 + regressionNoiseFloorMs;
    if (result.overhead[key] > allowed) {
      // The baseline is one machine's measurement, so it gates only where it was taken (GATEWAY_BENCH_STRICT=1).
      // Everywhere else the ADR-0016 absolute budget above is the gate and this is a signal to look.
      const message = `${key} regression: ${result.overhead[key]} ms exceeds baseline ${baseline.overhead[key]} ms by more than 10%`;
      if (process.env.GATEWAY_BENCH_STRICT === "1") {
        console.error(message);
        failed = true;
      } else {
        console.warn(`warning: ${message} (baseline gates only with GATEWAY_BENCH_STRICT=1)`);
      }
    }
  }
}

if (failed) process.exit(1);
