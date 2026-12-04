import type { HeldCallDO, OrgDO } from "./worker.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      SNAPSHOTS: KVNamespace;
      KEYS: KVNamespace;
      BLOBS: R2Bucket;
      RATE_LIMITER: RateLimit;
      ORG_DO: DurableObjectNamespace<OrgDO>;
      HELD_CALL_DO: DurableObjectNamespace<HeldCallDO>;
      WEBHOOKS: Queue;
      BUILD_SHA?: string;
    }
  }
}

export {};
