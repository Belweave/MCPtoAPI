import { describe, expect, it } from "vitest";
import { AppLive, makeWorker } from "@mcptoapi/cloud";

describe("cloud worker scaffold", () => {
  it("serves health as JSON with build sha and region", async () => {
    const worker = makeWorker(AppLive);
    try {
      const response = await worker.fetch(new Request("http://worker.test/health"));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(await response.json()).toEqual({ ok: true, buildSha: "dev", region: "local" });
    } finally {
      await worker.dispose();
    }
  });

  it("answers GET /v1/* with a 501 problem+json placeholder", async () => {
    const worker = makeWorker(AppLive);
    try {
      const response = await worker.fetch(new Request("http://worker.test/v1/demo/tools/echo"));
      expect(response.status).toBe(501);
      expect(response.headers.get("content-type")).toContain("application/problem+json");
      expect(await response.json()).toMatchObject({
        type: "https://mcptoapi.com/problems/gateway-not-implemented",
        status: 501,
        title: "Gateway not implemented",
      });
    } finally {
      await worker.dispose();
    }
  });
});
