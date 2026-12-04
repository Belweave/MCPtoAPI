import { DurableObject, env } from "cloudflare:workers";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, ProblemDetails } from "effect/http";

export class OrgDO extends DurableObject {}
export class HeldCallDO extends DurableObject {}

const regionOf = (source: object): string => {
  const cf = (source as { readonly cf?: { readonly region?: unknown } }).cf;
  return typeof cf?.region === "string" && cf.region.length > 0 ? cf.region : "local";
};

const health = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return HttpServerResponse.jsonUnsafe({
    ok: true,
    buildSha: env.BUILD_SHA ?? "dev",
    region: regionOf(request.source),
  });
});

const gatewayNotImplemented = ProblemDetails.toResponse({
  type: "https://mcptoapi.com/problems/gateway-not-implemented",
  status: 501,
  title: "Gateway not implemented",
  detail: "The T06 gateway application layer has not been mounted yet.",
});

export const AppLive = Layer.mergeAll(
  HttpRouter.add("GET", "/health", health),
  HttpRouter.add("GET", "/v1/*", gatewayNotImplemented),
).pipe(Layer.provide(HttpServer.layerServices));

export const makeWorker = (appLayer: Layer.Layer<never, never, HttpRouter.HttpRouter>) => {
  const app = HttpRouter.toWebHandler(appLayer, { disableLogger: true });
  return {
    fetch: (request: Request) => app.handler(request),
    ready: app.ready,
    dispose: app.dispose,
  };
};

const worker = makeWorker(AppLive);

export default { fetch: worker.fetch };
