/**
 * Public Promise API (npm `mcptoapi`): createGateway({ servers }).fetch(request). Effect stays inside.
 */
import { Effect, Layer } from "effect";
import { Digest } from "effect/crypto";
import { HttpRouter } from "effect/http";
import { McpUpstream, McpUpstreamLive } from "@mcptoapi/connector";
import { snapshotDigest, type ServerSnapshot } from "@mcptoapi/ir";
import { GatewayLive, GatewayMemoryLive } from "@mcptoapi/gateway";

export interface GatewayServer {
  readonly slug: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface CreateGatewayOptions {
  readonly servers: ReadonlyArray<GatewayServer>;
}

export interface Gateway {
  readonly fetch: (request: Request) => Promise<Response>;
  readonly ready: () => Promise<void>;
}

interface DiscoveredServer {
  readonly slug: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly snapshot: ServerSnapshot;
  readonly digest: string;
}

const localKey = "mcptoapi-local-key";

const discoverServers = (servers: ReadonlyArray<GatewayServer>) =>
  Effect.gen(function* () {
    const upstream = yield* McpUpstream;
    const discovered: Array<DiscoveredServer> = [];
    for (const server of servers) {
      const target = { url: server.url, ...(server.headers === undefined ? {} : { headers: server.headers }) };
      const snapshot = yield* upstream.discover(target);
      const digest = yield* snapshotDigest(snapshot).pipe(Effect.provide(Digest.layerWebCrypto));
      discovered.push({
        slug: server.slug,
        url: server.url,
        ...(server.headers === undefined ? {} : { headers: server.headers }),
        snapshot,
        digest,
      });
    }
    return discovered;
  }).pipe(Effect.provide(McpUpstreamLive));

/**
 * Discover MCP servers and expose them through the gateway as a Fetch-compatible handler.
 * The memory-port gateway owns one local project; the edge injects its local development key when the caller
 * did not supply one, while an explicit `Authorization` header is left untouched.
 */
export const createGateway = (options: CreateGatewayOptions): Gateway => {
  const startup = (async () => {
    const discovered = await Effect.runPromise(discoverServers(options.servers));
    const credentials = Object.fromEntries(
      discovered
        .filter((server) => server.headers !== undefined)
        .map((server) => [`local-project/${server.slug}`, server.headers!] as const),
    );
    const project = {
      id: "local-project",
      orgId: "local-org",
      slug: "local",
      publicDocs: true,
      servers: discovered.map((server) => ({
        slug: server.slug,
        target: { url: server.url },
        snapshotDigest: server.digest,
        credentialMode: server.headers === undefined ? ("none" as const) : ("shared" as const),
      })),
    };
    const memory = GatewayMemoryLive({
      projects: [project],
      keys: [{ key: localKey, projectId: project.id }],
      snapshots: discovered.map((server) => server.snapshot),
      credentials,
    });
    const layer = GatewayLive.pipe(Layer.provide(Layer.mergeAll(memory, McpUpstreamLive)));
    const app = HttpRouter.toWebHandler(layer, { disableLogger: true });
    await app.ready();
    return app;
  })();

  return {
    ready: () => startup.then(() => undefined),
    fetch: async (request) => {
      const app = await startup;
      if (request.headers.has("authorization")) return app.handler(request);
      const headers = new Headers(request.headers);
      headers.set("authorization", `Bearer ${localKey}`);
      return app.handler(new Request(request, { headers }));
    },
  };
};
