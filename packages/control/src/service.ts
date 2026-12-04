/** Management-plane service implemented by the SQL control store. */
import { Context } from "effect";
import type { Effect } from "effect";
import type { ServerSnapshot } from "@mcptoapi/ir";
import type { Conflict, DiscoveryFailed, DiscoveryUnavailable, NotFound } from "./errors.ts";
import type {
  DiscoverServerInput,
  ApiKeyCreated,
  ApiKeyMetadata,
  AttachProjectServerInput,
  AuditEntry,
  CreateApiKeyInput,
  CreateOrgInput,
  CreateProjectInput,
  Org,
  Project,
  ProjectServer,
  SetServerCredentialInput,
  SnapshotReference,
  UpdateOrgInput,
  UpdateProjectInput,
  UpdateProjectServerInput,
  UsageCounter,
} from "./model.ts";

/** The public management operations backing the HTTP API. SQL and vault failures are defects; domain failures are typed. */
export class ControlPlane extends Context.Service<ControlPlane, {
  readonly createOrg: (input: CreateOrgInput, actor: string) => Effect.Effect<Org, Conflict>;
  readonly listOrgs: () => Effect.Effect<ReadonlyArray<Org>>;
  readonly getOrg: (orgId: string) => Effect.Effect<Org, NotFound>;
  readonly updateOrg: (orgId: string, input: UpdateOrgInput, actor: string) => Effect.Effect<Org, NotFound | Conflict>;
  readonly deleteOrg: (orgId: string, actor: string) => Effect.Effect<void, NotFound>;

  readonly createProject: (orgId: string, input: CreateProjectInput, actor: string) => Effect.Effect<Project, NotFound | Conflict>;
  readonly listProjects: (orgId: string) => Effect.Effect<ReadonlyArray<Project>, NotFound>;
  readonly getProject: (orgId: string, projectId: string) => Effect.Effect<Project, NotFound>;
  readonly updateProject: (
    orgId: string,
    projectId: string,
    input: UpdateProjectInput,
    actor: string,
  ) => Effect.Effect<Project, NotFound | Conflict>;
  readonly deleteProject: (orgId: string, projectId: string, actor: string) => Effect.Effect<void, NotFound>;

  readonly putSnapshot: (orgId: string, snapshot: ServerSnapshot, actor: string) => Effect.Effect<SnapshotReference, NotFound>;
  readonly getSnapshot: (orgId: string, digest: string) => Effect.Effect<ServerSnapshot, NotFound>;
  /** Discovers a network MCP server from this host and pins its snapshot, without attaching it to a project. */
  readonly discoverSnapshot: (
    orgId: string,
    input: DiscoverServerInput,
    actor: string,
  ) => Effect.Effect<{ readonly digest: string; readonly snapshot: ServerSnapshot }, NotFound | DiscoveryUnavailable | DiscoveryFailed>;

  readonly attachServer: (
    orgId: string,
    projectId: string,
    input: AttachProjectServerInput,
    actor: string,
  ) => Effect.Effect<ProjectServer, NotFound | Conflict>;
  readonly listServers: (orgId: string, projectId: string) => Effect.Effect<ReadonlyArray<ProjectServer>, NotFound>;
  readonly getServer: (orgId: string, projectId: string, slug: string) => Effect.Effect<ProjectServer, NotFound>;
  readonly updateServer: (
    orgId: string,
    projectId: string,
    slug: string,
    input: UpdateProjectServerInput,
    actor: string,
  ) => Effect.Effect<ProjectServer, NotFound>;
  readonly deleteServer: (orgId: string, projectId: string, slug: string, actor: string) => Effect.Effect<void, NotFound>;
  readonly refreshServer: (
    orgId: string,
    projectId: string,
    slug: string,
    actor: string,
  ) => Effect.Effect<ProjectServer, NotFound | DiscoveryUnavailable | DiscoveryFailed>;
  readonly refreshServerByProjectId: (projectId: string, slug: string, actor: string) => Effect.Effect<ProjectServer, NotFound | DiscoveryUnavailable | DiscoveryFailed>;

  readonly createApiKey: (
    orgId: string,
    projectId: string,
    input: CreateApiKeyInput,
    actor: string,
  ) => Effect.Effect<ApiKeyCreated, NotFound | Conflict>;
  readonly listApiKeys: (orgId: string, projectId: string) => Effect.Effect<ReadonlyArray<ApiKeyMetadata>, NotFound>;
  readonly revokeApiKey: (orgId: string, projectId: string, keyId: string, actor: string) => Effect.Effect<ApiKeyMetadata, NotFound>;

  readonly setServerCredential: (
    orgId: string,
    projectId: string,
    slug: string,
    input: SetServerCredentialInput,
    actor: string,
  ) => Effect.Effect<void, NotFound | Conflict>;
  readonly deleteServerCredential: (orgId: string, projectId: string, slug: string, actor: string) => Effect.Effect<void, NotFound>;

  readonly listAudit: (orgId: string) => Effect.Effect<ReadonlyArray<AuditEntry>, NotFound>;
  readonly listUsage: (orgId: string, projectId: string) => Effect.Effect<ReadonlyArray<UsageCounter>, NotFound>;
}>()("@mcptoapi/control/ControlPlane") {}
