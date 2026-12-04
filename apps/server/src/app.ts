/** Composition of the complete self-host application: control plane, `/v1/try`, gateway, storage and jobs. */
import { Effect, Layer, Redacted } from "effect";
import { createServer } from "node:http";
import { NodeHttpServer } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import { McpUpstreamStdioLive } from "@mcptoapi/connector";
import {
  ControlConfig,
  ControlCryptoLive,
  ControlHttpApiLive,
  ControlStoresLive,
  VaultRootKey,
  controlSqliteLayer,
  hashAdminToken,
} from "@mcptoapi/control";
import { GatewayLive, vaultContinuationSealer } from "@mcptoapi/gateway";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import type { SqlClient, SqlError as SqlErrorModule } from "effect/sql";
import type { SelfHostConfig } from "./config.ts";
import { SelfHostRateLimiterLive } from "./rate-limit.ts";
import { deviceRoutesLayer, SelfHostAuthnLive } from "./device.ts";
import { selfHostTryRouteLayer, TryJobRunnerLive } from "./try.ts";

const health = HttpServerResponse.jsonUnsafe({ ok: true, mode: "self-host" });

type DatabaseLayer = Layer.Layer<SqlClient.SqlClient, SqlErrorModule.SqlError>;

const databaseLayer = (config: SelfHostConfig): DatabaseLayer =>
  (config.databaseUrl === undefined
    ? controlSqliteLayer(config.sqliteFilename)
    : PgClient.layer({ url: Redacted.make(config.databaseUrl) })) as DatabaseLayer;

/** All routes and background work, with host services provided. Requires no services after construction. */
export const makeAppLayer = (config: SelfHostConfig) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const adminTokenHash = config.adminToken === undefined
        ? "mtah1|hmac-sha384|invalid"
        : yield* hashAdminToken(config.rootKey, config.adminToken).pipe(Effect.orDie);
      const rootKeyLayer = Layer.succeed(VaultRootKey, config.rootKey);
      const database = databaseLayer(config);
      const stores = ControlStoresLive.pipe(
        Layer.provide(database),
        Layer.provide(rootKeyLayer),
      );
      const authn = SelfHostAuthnLive.pipe(
        Layer.provide(Layer.mergeAll(
          database,
          rootKeyLayer,
          Layer.succeed(ControlConfig, { adminTokenHash }),
        )),
      );
      const services = Layer.mergeAll(
        stores,
        authn,
        database,
        rootKeyLayer,
        McpUpstreamStdioLive,
        SelfHostRateLimiterLive,
        ControlCryptoLive,
        vaultContinuationSealer(config.rootKey),
      );
      return Layer.mergeAll(
        TryJobRunnerLive,
        HttpRouter.cors({
          allowedMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
          allowedHeaders: ["authorization", "content-type", "accept", "idempotency-key"],
          exposedHeaders: ["link", "retry-after", "x-idempotent-replay"],
          maxAge: 86400,
        }),
        HttpRouter.add("GET", "/health", health),
        selfHostTryRouteLayer({ trustProxy: config.trustProxy, allowPrivate: config.tryAllowPrivate }),
        ControlHttpApiLive,
        deviceRoutesLayer({ trustProxy: config.trustProxy }),
        GatewayLive,
      ).pipe(
        Layer.provideMerge(services),
        Layer.provide(HttpServer.layerServices),
      );
    }).pipe(Effect.provide(ControlCryptoLive)),
  );

/** The Node HTTP server layer for one self-host process. */
export const makeServerLayer = (config: SelfHostConfig) =>
  HttpRouter.serve(makeAppLayer(config), { disableLogger: true }).pipe(
    Layer.provide(NodeHttpServer.layer(createServer, { host: config.host, port: config.port })),
  );
