/** API and storage-independent control-plane domain schemas. */
import { Schema } from "effect";

export const Slug = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,62}$/u, {
    message: "Expected a lowercase slug of letters, numbers and hyphens",
  })),
);
export type Slug = typeof Slug.Type;

export const Transport = Schema.Literals(["auto", "streamable-http", "sse", "stdio"]);
export type Transport = typeof Transport.Type;

export const CredentialMode = Schema.Literals(["none", "shared", "per-consumer"]);
export type CredentialMode = typeof CredentialMode.Type;

export const Org = Schema.Struct({
  id: Schema.String,
  slug: Slug,
  name: Schema.String,
  createdAt: Schema.Int,
  updatedAt: Schema.Int,
});
export type Org = typeof Org.Type;

export const CreateOrgInput = Schema.Struct({
  slug: Slug,
  name: Schema.String,
});
export type CreateOrgInput = typeof CreateOrgInput.Type;

export const UpdateOrgInput = Schema.Struct({
  slug: Schema.optionalKey(Slug),
  name: Schema.optionalKey(Schema.String),
});
export type UpdateOrgInput = typeof UpdateOrgInput.Type;

export const Project = Schema.Struct({
  id: Schema.String,
  orgId: Schema.String,
  slug: Slug,
  publicSlug: Slug,
  name: Schema.String,
  publicDocs: Schema.Boolean,
  createdAt: Schema.Int,
  updatedAt: Schema.Int,
});
export type Project = typeof Project.Type;

export const CreateProjectInput = Schema.Struct({
  slug: Slug,
  publicSlug: Schema.optionalKey(Slug),
  name: Schema.String,
  publicDocs: Schema.optionalKey(Schema.Boolean),
});
export type CreateProjectInput = typeof CreateProjectInput.Type;

export const UpdateProjectInput = Schema.Struct({
  slug: Schema.optionalKey(Slug),
  publicSlug: Schema.optionalKey(Slug),
  name: Schema.optionalKey(Schema.String),
  publicDocs: Schema.optionalKey(Schema.Boolean),
});
export type UpdateProjectInput = typeof UpdateProjectInput.Type;

export const ProjectServer = Schema.Struct({
  slug: Slug,
  url: Schema.String,
  transport: Schema.optionalKey(Transport),
  command: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
  snapshotDigest: Schema.String,
  credentialMode: CredentialMode,
  createdAt: Schema.Int,
  updatedAt: Schema.Int,
});
export type ProjectServer = typeof ProjectServer.Type;

export const AttachProjectServerInput = Schema.Struct({
  slug: Slug,
  url: Schema.String,
  transport: Schema.optionalKey(Transport),
  command: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
  snapshotDigest: Schema.String,
  credentialMode: CredentialMode,
});
export type AttachProjectServerInput = typeof AttachProjectServerInput.Type;

export const UpdateProjectServerInput = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  transport: Schema.optionalKey(Transport),
  command: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
  snapshotDigest: Schema.optionalKey(Schema.String),
  credentialMode: Schema.optionalKey(CredentialMode),
});
export type UpdateProjectServerInput = typeof UpdateProjectServerInput.Type;

export const SnapshotReference = Schema.Struct({
  digest: Schema.String,
});
export type SnapshotReference = typeof SnapshotReference.Type;

/** A network MCP server to discover. Stdio upstreams are attached with their command, never discovered by URL. */
export const DiscoverServerInput = Schema.Struct({
  url: Schema.String,
  transport: Schema.optionalKey(Schema.Literals(["auto", "streamable-http", "sse"])),
});
export type DiscoverServerInput = typeof DiscoverServerInput.Type;

export const ApiKeyMetadata = Schema.Struct({
  id: Schema.String,
  orgId: Schema.String,
  projectId: Schema.String,
  name: Schema.String,
  prefix: Schema.String,
  allow: Schema.optionalKey(Schema.Array(Schema.String)),
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  revokedAt: Schema.NullOr(Schema.Int),
  createdAt: Schema.Int,
});
export type ApiKeyMetadata = typeof ApiKeyMetadata.Type;

export const CreateApiKeyInput = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  allow: Schema.optionalKey(Schema.Array(Schema.String)),
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type CreateApiKeyInput = typeof CreateApiKeyInput.Type;

export const ApiKeyCreated = Schema.Struct({
  id: Schema.String,
  orgId: Schema.String,
  projectId: Schema.String,
  name: Schema.String,
  prefix: Schema.String,
  token: Schema.String,
  allow: Schema.optionalKey(Schema.Array(Schema.String)),
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  revokedAt: Schema.NullOr(Schema.Int),
  createdAt: Schema.Int,
});
export type ApiKeyCreated = typeof ApiKeyCreated.Type;

export const SetServerCredentialInput = Schema.Struct({
  headerName: Schema.NonEmptyString,
  value: Schema.String,
});
export type SetServerCredentialInput = typeof SetServerCredentialInput.Type;

export const AuditEntry = Schema.Struct({
  id: Schema.String,
  orgId: Schema.String,
  actor: Schema.String,
  action: Schema.String,
  resourceType: Schema.String,
  resourceId: Schema.String,
  metadata: Schema.Record(Schema.String, Schema.Unknown),
  createdAt: Schema.Int,
});
export type AuditEntry = typeof AuditEntry.Type;

export const UsageCounter = Schema.Struct({
  keyId: Schema.String,
  day: Schema.Int,
  count: Schema.Int,
});
export type UsageCounter = typeof UsageCounter.Type;
