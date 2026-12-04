import { fileURLToPath } from "node:url";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect, Redacted } from "effect";

const stages = ["dev", "staging", "prod"] as const;
type Stage = (typeof stages)[number];

const isStage = (stage: string): stage is Stage => (stages as readonly string[]).includes(stage);
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const buildSha = process.env.BUILD_SHA ?? "dev";
/** 256-bit base64url root key per stage, from the deployer's environment; bound as a secret_text, never committed. */
const rootKeyFor = (stage: string) => process.env[`MCPTOAPI_ROOT_KEY_${stage.toUpperCase()}`];

export default Alchemy.Stack(
  "MCPtoAPI",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(accountId === undefined ? {} : { accountId }),
  },
  Effect.gen(function* () {
    const stageName = yield* Alchemy.Stage;
    if (!isStage(stageName)) {
      return yield* Effect.die(new Error(`unsupported stage "${stageName}"; expected dev, staging or prod`));
    }
    const stage = stageName as Stage;

    const snapshots = yield* Cloudflare.KV.Namespace("Snapshots", {
      title: `mcptoapi-${stage}-snapshots`,
    });
    const keys = yield* Cloudflare.KV.Namespace("Keys", {
      title: `mcptoapi-${stage}-keys`,
    });
    const blobs = yield* Cloudflare.R2.Bucket("Blobs", {
      name: `mcptoapi-${stage}-blobs`,
    });
    const webhooks = yield* Cloudflare.Queues.Queue("Webhooks", {
      name: `mcptoapi-${stage}-webhooks`,
    });

    const rootKey = rootKeyFor(stage);
    if (rootKey === undefined) {
      return yield* Effect.die(new Error(`MCPTOAPI_ROOT_KEY_${stage.toUpperCase()} is not set`));
    }

    const gateway = yield* Cloudflare.Worker("Gateway", {
      name: `mcptoapi-gateway-${stage}`,
      main: "./src/worker.ts",
      // The legacy MCP SDK imports Ajv statically; the connector never constructs it (see src/shims/ajv.ts).
      build: {
        input: {
          resolve: {
            alias: {
              ajv: fileURLToPath(new URL("./src/shims/ajv.ts", import.meta.url)),
              "ajv-formats": fileURLToPath(new URL("./src/shims/ajv-formats.ts", import.meta.url)),
            },
          },
        },
      },
      compatibility: {
        date: "2026-12-01",
        flags: ["nodejs_compat", "webcrypto_modern_algorithms"],
      },
      env: {
        SNAPSHOTS: snapshots,
        KEYS: keys,
        BLOBS: blobs,
        RATE_LIMITER: Cloudflare.RateLimit("RATE_LIMITER", {
          namespaceId: 1001,
          simple: { limit: 600, period: 60 },
        }),
        // /v1/try dials arbitrary public upstreams, so it gets a much tighter per-address budget.
        TRY_LIMITER: Cloudflare.RateLimit("TRY_LIMITER", {
          namespaceId: 1002,
          simple: { limit: 10, period: 60 },
        }),
        ROOT_KEY: Redacted.make(rootKey),
        ORG_DO: Cloudflare.DurableObject("OrgDO", { className: "OrgDO", storage: "sqlite" }),
        HELD_CALL_DO: Cloudflare.DurableObject("HeldCallDO", { className: "HeldCallDO", storage: "sqlite" }),
        WEBHOOKS: webhooks,
        BUILD_SHA: buildSha,
      },
      // Staging: the API on one custom domain (DNS + certificate managed by Cloudflare); projects are addressed as
      // /p/{slug}. Two-level wildcards (x.staging.mcptoapi.com) are not covered by Universal SSL, so prod alone uses
      // {project}.mcptoapi.com. The site owns staging.mcptoapi.com.
      ...(stage === "staging" ? { domain: "api-staging.mcptoapi.com" } : {}),
    });

    return { stage, url: gateway.url };
  }),
);
