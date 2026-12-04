import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Context, Layer } from "effect";
import { HttpRouter } from "effect/http";
import {
  ControlConfig,
  ControlHttpLive,
  VaultRootKeyTest,
  controlSqliteLayer,
} from "@mcptoapi/control";

describe("control plane OpenAPI", () => {
  let app: ReturnType<typeof HttpRouter.toWebHandler>;

  beforeAll(async () => {
    const dependencies = Layer.mergeAll(
      controlSqliteLayer(":memory:"),
      VaultRootKeyTest,
      Layer.succeed(ControlConfig, { adminTokenHash: "mtah1|hmac-sha384|invalid" }),
    );
    app = HttpRouter.toWebHandler(ControlHttpLive.pipe(Layer.provide(dependencies)), { disableLogger: true });
    await app.ready();
  });

  afterAll(async () => {
    await app.dispose();
  });

  it("serves the stable OpenAPI document and Scalar documentation", async () => {
    const openApiResponse = await app.handler(
      new Request("http://control.test/api/openapi.json"),
      Context.empty() as never,
    );
    expect(openApiResponse.status).toBe(200);
    expect(openApiResponse.headers.get("content-type")).toContain("application/json");
    expect(await openApiResponse.json()).toMatchSnapshot();

    const docsResponse = await app.handler(new Request("http://control.test/api/docs"), Context.empty() as never);
    expect(docsResponse.status).toBe(200);
    expect(await docsResponse.text()).toContain("openapi");
  });
});
