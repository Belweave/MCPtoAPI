/** Schema-first public management API definition. */
import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api";
import { ServerSnapshot as IrServerSnapshot } from "@mcptoapi/ir";
import { ControlAuthorization } from "./auth.ts";
import { Conflict, DiscoveryFailed, DiscoveryUnavailable, NotFound } from "./errors.ts";
import {
  ApiKeyCreated,
  ApiKeyMetadata,
  AttachProjectServerInput,
  AuditEntry,
  CreateApiKeyInput,
  CreateOrgInput,
  CreateProjectInput,
  DiscoverServerInput,
  Org,
  Project,
  ProjectServer,
  SetServerCredentialInput,
  Slug,
  SnapshotReference,
  UpdateOrgInput,
  UpdateProjectInput,
  UpdateProjectServerInput,
  UsageCounter,
} from "./model.ts";

const orgParams = { orgId: Schema.String };
const projectParams = { orgId: Schema.String, projectId: Schema.String };
const serverParams = { orgId: Schema.String, projectId: Schema.String, slug: Slug };
const keyParams = { orgId: Schema.String, projectId: Schema.String, keyId: Schema.String };

/** One authenticated group for the whole control plane. Better Auth will replace the middleware implementation later. */
export class ControlApiGroup extends HttpApiGroup.make("control")
  .add(
    HttpApiEndpoint.post("createOrg", "/orgs", {
      payload: CreateOrgInput,
      success: Org.pipe(HttpApiSchema.status(201)),
      error: [Conflict],
    }),
    HttpApiEndpoint.get("listOrgs", "/orgs", {
      success: Schema.Array(Org),
    }),
    HttpApiEndpoint.get("getOrg", "/orgs/:orgId", {
      params: orgParams,
      success: Org,
      error: [NotFound],
    }),
    HttpApiEndpoint.patch("updateOrg", "/orgs/:orgId", {
      params: orgParams,
      payload: UpdateOrgInput,
      success: Org,
      error: [NotFound, Conflict],
    }),
    HttpApiEndpoint.delete("deleteOrg", "/orgs/:orgId", {
      params: orgParams,
      success: HttpApiSchema.NoContent,
      error: [NotFound],
    }),

    HttpApiEndpoint.post("createProject", "/orgs/:orgId/projects", {
      params: orgParams,
      payload: CreateProjectInput,
      success: Project.pipe(HttpApiSchema.status(201)),
      error: [NotFound, Conflict],
    }),
    HttpApiEndpoint.get("listProjects", "/orgs/:orgId/projects", {
      params: orgParams,
      success: Schema.Array(Project),
      error: [NotFound],
    }),
    HttpApiEndpoint.get("getProject", "/orgs/:orgId/projects/:projectId", {
      params: projectParams,
      success: Project,
      error: [NotFound],
    }),
    HttpApiEndpoint.patch("updateProject", "/orgs/:orgId/projects/:projectId", {
      params: projectParams,
      payload: UpdateProjectInput,
      success: Project,
      error: [NotFound, Conflict],
    }),
    HttpApiEndpoint.delete("deleteProject", "/orgs/:orgId/projects/:projectId", {
      params: projectParams,
      success: HttpApiSchema.NoContent,
      error: [NotFound],
    }),

    HttpApiEndpoint.post("putSnapshot", "/orgs/:orgId/snapshots", {
      params: orgParams,
      payload: IrServerSnapshot,
      success: SnapshotReference.pipe(HttpApiSchema.status(201)),
      error: [NotFound],
    }),
    HttpApiEndpoint.post("discoverSnapshot", "/orgs/:orgId/discover", {
      params: orgParams,
      payload: DiscoverServerInput,
      success: Schema.Struct({ digest: Schema.String, snapshot: IrServerSnapshot }).pipe(HttpApiSchema.status(201)),
      error: [NotFound, DiscoveryUnavailable, DiscoveryFailed],
    }),
    HttpApiEndpoint.get("getSnapshot", "/orgs/:orgId/snapshots/:digest", {
      params: { orgId: Schema.String, digest: Schema.String },
      success: IrServerSnapshot,
      error: [NotFound],
    }),

    HttpApiEndpoint.post("attachServer", "/orgs/:orgId/projects/:projectId/servers", {
      params: projectParams,
      payload: AttachProjectServerInput,
      success: ProjectServer.pipe(HttpApiSchema.status(201)),
      error: [NotFound, Conflict],
    }),
    HttpApiEndpoint.get("listServers", "/orgs/:orgId/projects/:projectId/servers", {
      params: projectParams,
      success: Schema.Array(ProjectServer),
      error: [NotFound],
    }),
    HttpApiEndpoint.get("getServer", "/orgs/:orgId/projects/:projectId/servers/:slug", {
      params: serverParams,
      success: ProjectServer,
      error: [NotFound],
    }),
    HttpApiEndpoint.patch("updateServer", "/orgs/:orgId/projects/:projectId/servers/:slug", {
      params: serverParams,
      payload: UpdateProjectServerInput,
      success: ProjectServer,
      error: [NotFound],
    }),
    HttpApiEndpoint.delete("deleteServer", "/orgs/:orgId/projects/:projectId/servers/:slug", {
      params: serverParams,
      success: HttpApiSchema.NoContent,
      error: [NotFound],
    }),
    HttpApiEndpoint.post("refreshServer", "/orgs/:orgId/projects/:projectId/servers/:slug/refresh", {
      params: serverParams,
      success: ProjectServer,
      error: [NotFound, DiscoveryUnavailable, DiscoveryFailed],
    }),
    // Required host-integration shortcut for callers that already know the globally unique project id.
    HttpApiEndpoint.post("refreshServerByProjectId", "/projects/:projectId/servers/:slug/refresh", {
      params: { projectId: Schema.String, slug: Slug },
      success: ProjectServer,
      error: [NotFound, DiscoveryUnavailable, DiscoveryFailed],
    }),

    HttpApiEndpoint.post("createApiKey", "/orgs/:orgId/projects/:projectId/keys", {
      params: projectParams,
      payload: CreateApiKeyInput,
      success: ApiKeyCreated.pipe(HttpApiSchema.status(201)),
      error: [NotFound, Conflict],
    }),
    HttpApiEndpoint.get("listApiKeys", "/orgs/:orgId/projects/:projectId/keys", {
      params: projectParams,
      success: Schema.Array(ApiKeyMetadata),
      error: [NotFound],
    }),
    HttpApiEndpoint.post("revokeApiKey", "/orgs/:orgId/projects/:projectId/keys/:keyId/revoke", {
      params: keyParams,
      success: ApiKeyMetadata,
      error: [NotFound],
    }),

    HttpApiEndpoint.put("setServerCredential", "/orgs/:orgId/projects/:projectId/servers/:slug/credential", {
      params: serverParams,
      payload: SetServerCredentialInput,
      success: HttpApiSchema.NoContent,
      error: [NotFound, Conflict],
    }),
    HttpApiEndpoint.delete("deleteServerCredential", "/orgs/:orgId/projects/:projectId/servers/:slug/credential", {
      params: serverParams,
      success: HttpApiSchema.NoContent,
      error: [NotFound],
    }),

    HttpApiEndpoint.get("listAudit", "/orgs/:orgId/audit", {
      params: orgParams,
      success: Schema.Array(AuditEntry),
      error: [NotFound],
    }),
    HttpApiEndpoint.get("listUsage", "/orgs/:orgId/projects/:projectId/usage", {
      params: projectParams,
      success: Schema.Array(UsageCounter),
      error: [NotFound],
    }),
  )
  .middleware(ControlAuthorization)
  .prefix("/api")
  .annotateMerge(OpenApi.annotations({
    title: "Control plane",
    description: "Organizations, projects, servers, snapshots, API keys, secrets, usage and audit",
  }))
{}

export class ControlApi extends HttpApi.make("mcptoapi-control")
  .add(ControlApiGroup)
  .annotateMerge(OpenApi.annotations({
    title: "MCPtoAPI Control Plane",
    version: "0.0.0",
    description: "The public management API for MCPtoAPI control-plane resources.",
  }))
{}
