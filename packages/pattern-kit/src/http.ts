/**
 * Pattern 3: one `effect/http` HttpRouter app layer, served three ways from the same code:
 *   - Cloudflare Workers: `HttpRouter.toWebHandler(AppLive)` built at module scope, `fetch: app.handler`.
 *   - Node self-host: `HttpRouter.serve(AppLive)` + `NodeHttpServer.layer` from `@effect/platform-node`.
 *   - Tests: the same web handler called with `new Request(...)`. Real HTTP semantics, no socket, no network.
 * Handlers fail with domain errors; the route maps them to problem+json via `toProblem` at the edge.
 */
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, ProblemDetails } from "effect/http";
import { type DomainError, InvalidInput, ToolNotFound, toProblem } from "./errors.ts";
import { makeValidatorCache } from "./json-schema.ts";

const tools: Record<string, Record<string, unknown>> = {
  echo: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
};
const validatorFor = makeValidatorCache();

const respondProblem = (error: DomainError) => Effect.succeed(ProblemDetails.toResponse(toProblem(error)));

const callTool = Effect.gen(function* () {
  const { tool = "" } = yield* HttpRouter.params;
  const schema = tools[tool];
  if (schema === undefined) return yield* new ToolNotFound({ server: "demo", tool });
  const body = yield* HttpServerRequest.HttpServerRequest.pipe(
    Effect.flatMap((request) => request.json),
    Effect.mapError(() => new InvalidInput({ issues: ["body must be JSON"] })),
  );
  const input = yield* validatorFor(`demo#${tool}`, schema).validate(body);
  return HttpServerResponse.jsonUnsafe({ result: input });
}).pipe(Effect.catchTags({ ToolNotFound: respondProblem, InvalidInput: respondProblem }));

export const AppLive = Layer.mergeAll(
  HttpRouter.add("GET", "/health", HttpServerResponse.jsonUnsafe({ ok: true })),
  HttpRouter.add("POST", "/v1/demo/:tool", callTool),
).pipe(Layer.provide(HttpServer.layerServices));

/** Build once per isolate/process. Workers: `export default { fetch: makeWebHandler().handler }`. */
export const makeWebHandler = () => HttpRouter.toWebHandler(AppLive, { disableLogger: true });
