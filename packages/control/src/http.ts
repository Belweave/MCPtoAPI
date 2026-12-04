/** HTTP implementation of the management API, with OpenAPI and Scalar routes. */
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api";
import { ControlApi } from "./api.ts";
import { BootstrapAuthnLive, ControlAuthorizationLive, CurrentAdmin } from "./auth.ts";
import { ControlPlane } from "./service.ts";
import { ControlStoresLive } from "./stores.ts";

const withActor = <A, E>(f: (actor: string) => Effect.Effect<A, E>) =>
  Effect.flatMap(CurrentAdmin, (admin) => f(admin.subject));

/** Handlers intentionally depend on ControlPlane only; SQL stays behind the public service boundary. */
export const ControlApiHandlersLive = HttpApiBuilder.group(
  ControlApi,
  "control",
  Effect.fn("ControlApiHandlers")(function* (handlers) {
    const control = yield* ControlPlane;
    return handlers.handleAll({
      createOrg: ({ payload }) => withActor((actor) => control.createOrg(payload, actor)),
      listOrgs: () => control.listOrgs(),
      getOrg: ({ params }) => control.getOrg(params.orgId),
      updateOrg: ({ params, payload }) => withActor((actor) => control.updateOrg(params.orgId, payload, actor)),
      deleteOrg: ({ params }) => withActor((actor) => control.deleteOrg(params.orgId, actor)),

      createProject: ({ params, payload }) => withActor((actor) => control.createProject(params.orgId, payload, actor)),
      listProjects: ({ params }) => control.listProjects(params.orgId),
      getProject: ({ params }) => control.getProject(params.orgId, params.projectId),
      updateProject: ({ params, payload }) =>
        withActor((actor) => control.updateProject(params.orgId, params.projectId, payload, actor)),
      deleteProject: ({ params }) => withActor((actor) => control.deleteProject(params.orgId, params.projectId, actor)),

      putSnapshot: ({ params, payload }) => withActor((actor) => control.putSnapshot(params.orgId, payload, actor)),
      getSnapshot: ({ params }) => control.getSnapshot(params.orgId, params.digest),
      discoverSnapshot: ({ params, payload }) => withActor((actor) => control.discoverSnapshot(params.orgId, payload, actor)),

      attachServer: ({ params, payload }) =>
        withActor((actor) => control.attachServer(params.orgId, params.projectId, payload, actor)),
      listServers: ({ params }) => control.listServers(params.orgId, params.projectId),
      getServer: ({ params }) => control.getServer(params.orgId, params.projectId, params.slug),
      updateServer: ({ params, payload }) =>
        withActor((actor) => control.updateServer(params.orgId, params.projectId, params.slug, payload, actor)),
      deleteServer: ({ params }) =>
        withActor((actor) => control.deleteServer(params.orgId, params.projectId, params.slug, actor)),
      refreshServer: ({ params }) =>
        withActor((actor) => control.refreshServer(params.orgId, params.projectId, params.slug, actor)),
      refreshServerByProjectId: ({ params }) =>
        withActor((actor) => control.refreshServerByProjectId(params.projectId, params.slug, actor)),

      createApiKey: ({ params, payload }) =>
        withActor((actor) => control.createApiKey(params.orgId, params.projectId, payload, actor)),
      listApiKeys: ({ params }) => control.listApiKeys(params.orgId, params.projectId),
      revokeApiKey: ({ params }) =>
        withActor((actor) => control.revokeApiKey(params.orgId, params.projectId, params.keyId, actor)),

      setServerCredential: ({ params, payload }) =>
        withActor((actor) => control.setServerCredential(params.orgId, params.projectId, params.slug, payload, actor)),
      deleteServerCredential: ({ params }) =>
        withActor((actor) => control.deleteServerCredential(params.orgId, params.projectId, params.slug, actor)),

      listAudit: ({ params }) => control.listAudit(params.orgId),
      listUsage: ({ params }) => control.listUsage(params.orgId, params.projectId),
    });
  }),
).pipe(Layer.provide(ControlAuthorizationLive));

const apiRoutes = HttpApiBuilder.layer(ControlApi, { openapiPath: "/api/openapi.json" }).pipe(
  Layer.provide(ControlApiHandlersLive),
);

/** Routes with platform services installed. Provide ControlPlane and Authn, then pass to HttpRouter.toWebHandler. */
export const ControlHttpApiLive = Layer.mergeAll(
  apiRoutes,
  HttpApiScalar.layer(ControlApi, { path: "/api/docs" }),
).pipe(Layer.provide(HttpServer.layerServices));

/**
 * Full bootstrap control-plane API. Requires SqlClient, VaultRootKey and ControlConfig.
 * Better Auth replaces BootstrapAuthnLive in this one composition later.
 */
export const ControlHttpLive = ControlHttpApiLive.pipe(
  Layer.provide(ControlStoresLive),
  Layer.provide(BootstrapAuthnLive),
);
