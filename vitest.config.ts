import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./apps/site/src", import.meta.url)),
      "cloudflare:workers": fileURLToPath(new URL("./apps/cloud/test/cloudflare-workers-shim.ts", import.meta.url)),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    // Same commit, same result: no retries, shuffled order, seed printed by vitest.
    retry: 0,
    sequence: { shuffle: true },
    // Timeouts detect hangs only; tests never wait on wall-clock time.
    testTimeout: 10_000,
  },
});
