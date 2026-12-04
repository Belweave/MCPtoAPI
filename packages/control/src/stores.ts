/** SQL implementations of the management plane and the fixed gateway ports. */
import { Clock, Context, Effect, Layer, Option } from "effect";
import { Aead, Digest, Kdf, Mac, SecureRandom } from "effect/crypto";
import { Base64, Base64Url } from "effect/encoding";
import { SqlClient } from "effect/sql";
import type { SqlError as SqlErrorModule } from "effect/sql";
import { McpUpstream, type UpstreamTarget } from "@mcptoapi/connector";
import {
  CredentialResolver,
  IdempotencyStore,
  KeyStore,
  ProjectStore,
  SnapshotStore,
  type Principal,
  type Project as GatewayProject,
  type ProjectServer as GatewayProjectServer,
} from "@mcptoapi/gateway";
import { canonicalJson, decodeServerSnapshot, snapshotDigest, type ServerSnapshot } from "@mcptoapi/ir";
import {
  createDek,
  decryptSecret,
  deriveTokenPepper,
  encryptSecret,
  generateApiToken,
  hashApiToken,
  isApiToken,
  type DekEnvelope,
} from "@mcptoapi/vault";
import { VaultRootKey } from "./config.ts";
import { ControlCryptoLive } from "./crypto.ts";
import { Conflict, DiscoveryFailed, DiscoveryUnavailable, NotFound } from "./errors.ts";
import { runControlMigrations } from "./migrations.ts";
import type {
  ApiKeyCreated,
  ApiKeyMetadata,
  AuditEntry,
  Org,
  Project,
  ProjectServer,
  UsageCounter,
} from "./model.ts";
import { ControlPlane } from "./service.ts";

type SqlError = SqlErrorModule.SqlError;

interface OrgRow {
  readonly org_id: string;
  readonly slug: string;
  readonly name: string;
  readonly created_at: number;
  readonly updated_at: number;
}

interface ProjectRow {
  readonly org_id: string;
  readonly project_id: string;
  readonly slug: string;
  readonly public_slug: string;
  readonly name: string;
  readonly public_docs: number;
  readonly created_at: number;
  readonly updated_at: number;
}

interface ServerRow {
  readonly org_id: string;
  readonly project_id: string;
  readonly slug: string;
  readonly target_url: string;
  readonly transport: string | null;
  readonly command_json: string | null;
  readonly snapshot_digest: string;
  readonly credential_mode: "none" | "shared" | "per-consumer";
  readonly created_at: number;
  readonly updated_at: number;
}

interface SnapshotRow {
  readonly org_id: string;
  readonly digest: string;
  readonly body: string;
  readonly created_at: number;
}

interface SecretRow {
  readonly org_id: string;
  readonly project_id: string;
  readonly server_slug: string;
  readonly key_id: string;
  readonly wrapped_dek: string;
  readonly version: number;
  readonly ciphertext: string;
  readonly header_name: string;
  readonly created_at: number;
  readonly updated_at: number;
}

interface ApiKeyRow {
  readonly org_id: string;
  readonly project_id: string;
  readonly key_id: string;
  readonly hash: string;
  readonly prefix: string;
  readonly name: string;
  readonly allow_json: string | null;
  readonly scopes_json: string | null;
  readonly revoked_at: number | null;
  readonly created_at: number;
}

interface AuditRow {
  readonly org_id: string;
  readonly audit_id: string;
  readonly actor: string;
  readonly action: string;
  readonly resource_type: string;
  readonly resource_id: string;
  readonly metadata_json: string;
  readonly created_at: number;
}

interface UsageRow {
  readonly key_id: string;
  readonly day: number;
  readonly call_count: number;
}

interface IdempotencyRow {
  readonly status: number;
  readonly headers_json: string;
  readonly body_base64: string;
  readonly expires_at: number;
}

const rowsAs = <A>(rows: ReadonlyArray<unknown>): ReadonlyArray<A> => rows as ReadonlyArray<A>;

const parseStringArray = (json: string | null): ReadonlyArray<string> | undefined =>
  json === null ? undefined : JSON.parse(json) as ReadonlyArray<string>;

const parseCommand = (json: string | null): readonly [string, ...Array<string>] | undefined => {
  const parsed = parseStringArray(json);
  return parsed !== undefined && parsed.length > 0 ? parsed as readonly [string, ...Array<string>] : undefined;
};

const orgFromRow = (row: OrgRow): Org => ({
  id: row.org_id,
  slug: row.slug,
  name: row.name,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const projectFromRow = (row: ProjectRow): Project => ({
  id: row.project_id,
  orgId: row.org_id,
  slug: row.slug,
  publicSlug: row.public_slug,
  name: row.name,
  publicDocs: row.public_docs === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const serverFromRow = (row: ServerRow): ProjectServer => {
  const command = parseCommand(row.command_json);
  return {
    slug: row.slug,
    url: row.target_url,
    ...(row.transport === null ? {} : { transport: row.transport as NonNullable<ProjectServer["transport"]> }),
    ...(command === undefined ? {} : { command }),
    snapshotDigest: row.snapshot_digest,
    credentialMode: row.credential_mode,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const gatewayServerFromRow = (row: ServerRow): GatewayProjectServer => {
  const command = parseCommand(row.command_json);
  return {
    slug: row.slug,
    target: {
      url: row.target_url,
      ...(row.transport === null ? {} : { transport: row.transport as NonNullable<UpstreamTarget["transport"]> }),
      ...(command === undefined ? {} : { command }),
    },
    snapshotDigest: row.snapshot_digest,
    credentialMode: row.credential_mode,
  };
};

const apiKeyMetadataFromRow = (row: ApiKeyRow): ApiKeyMetadata => {
  const allow = parseStringArray(row.allow_json);
  const scopes = parseStringArray(row.scopes_json);
  return {
    id: row.key_id,
    orgId: row.org_id,
    projectId: row.project_id,
    name: row.name,
    prefix: row.prefix,
    ...(allow === undefined ? {} : { allow }),
    ...(scopes === undefined ? {} : { scopes }),
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
};

const auditFromRow = (row: AuditRow): AuditEntry => ({
  id: row.audit_id,
  orgId: row.org_id,
  actor: row.actor,
  action: row.action,
  resourceType: row.resource_type,
  resourceId: row.resource_id,
  metadata: JSON.parse(row.metadata_json) as Readonly<Record<string, unknown>>,
  createdAt: row.created_at,
});

const usageFromRow = (row: UsageRow): UsageCounter => ({
  keyId: row.key_id,
  day: row.day,
  count: row.call_count,
});

const notFound = (resource: string, id: string) => new NotFound({ resource, id });
const conflict = (resource: string, id: string, message: string) => new Conflict({ resource, id, message });

const secretIdFor = (serverSlug: string) => `server:${serverSlug}:shared-credential`;
const dayOf = (epochMillis: number) => Math.floor(epochMillis / 86_400_000);
const maxIdempotencyTtlMs = 24 * 60 * 60 * 1000;

/** Builds the SQL-backed control plane and gateway port implementations. */
const makeStores = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rootKey = yield* VaultRootKey;
  yield* runControlMigrations;
  const pepper = yield* deriveTokenPepper(rootKey);
  const random = yield* SecureRandom.SecureRandom;
  const cryptoContext = Context.empty().pipe(
    Context.add(SecureRandom.SecureRandom, random),
    Context.add(Aead.Aead, yield* Aead.Aead),
    Context.add(Digest.Digest, yield* Digest.Digest),
    Context.add(Kdf.Kdf, yield* Kdf.Kdf),
    Context.add(Mac.Mac, yield* Mac.Mac),
  );
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const exec = <A>(effect: Effect.Effect<A, SqlError>): Effect.Effect<A> => effect.pipe(Effect.orDie);

  const execInsert = <A>(effect: Effect.Effect<A, SqlError>, resource: string, id: string): Effect.Effect<A, Conflict> =>
    effect.pipe(
      Effect.catchTag("SqlError", (error) =>
        error.reason._tag === "UniqueViolation"
          ? Effect.fail(conflict(resource, id, `${resource} already exists`))
          : Effect.die(error)),
    );

  const newId = Effect.fnUntraced(function* (prefix: string) {
    return `${prefix}_${Base64Url.encode(yield* random.randomBytes(16))}`;
  });

  const audit = Effect.fnUntraced(function* (
    orgId: string,
    actor: string,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata: Readonly<Record<string, unknown>> = {},
  ) {
    const auditId = yield* newId("aud");
    const createdAt = yield* Clock.currentTimeMillis;
    yield* exec(sql`
      INSERT INTO audit_log (org_id, audit_id, actor, action, resource_type, resource_id, metadata_json, created_at)
      VALUES (${orgId}, ${auditId}, ${actor}, ${action}, ${resourceType}, ${resourceId}, ${JSON.stringify(metadata)}, ${createdAt})
    `.withoutTransform);
  });

  const orgRow = Effect.fnUntraced(function* (orgId: string) {
    const rows = yield* exec(sql`SELECT * FROM orgs WHERE org_id = ${orgId}`.withoutTransform);
    return rowsAs<OrgRow>(rows)[0];
  });

  const requireOrg = Effect.fnUntraced(function* (orgId: string): Effect.fn.Return<OrgRow, NotFound> {
    const row = yield* orgRow(orgId);
    if (row === undefined) return yield* notFound("org", orgId);
    return row;
  });

  const projectRow = Effect.fnUntraced(function* (orgId: string, projectId: string) {
    const rows = yield* exec(sql`
      SELECT * FROM projects WHERE org_id = ${orgId} AND project_id = ${projectId}
    `.withoutTransform);
    return rowsAs<ProjectRow>(rows)[0];
  });

  const requireProject = Effect.fnUntraced(function* (orgId: string, projectId: string): Effect.fn.Return<ProjectRow, NotFound> {
    const row = yield* projectRow(orgId, projectId);
    if (row === undefined) return yield* notFound("project", projectId);
    return row;
  });

  const serverRow = Effect.fnUntraced(function* (orgId: string, projectId: string, slug: string) {
    const rows = yield* exec(sql`
      SELECT * FROM project_servers
      WHERE org_id = ${orgId} AND project_id = ${projectId} AND slug = ${slug}
    `.withoutTransform);
    return rowsAs<ServerRow>(rows)[0];
  });

  const requireServer = Effect.fnUntraced(function* (
    orgId: string,
    projectId: string,
    slug: string,
  ): Effect.fn.Return<ServerRow, NotFound> {
    const row = yield* serverRow(orgId, projectId, slug);
    if (row === undefined) return yield* notFound("project server", slug);
    return row;
  });

  const apiKeyRow = Effect.fnUntraced(function* (orgId: string, projectId: string, keyId: string) {
    const rows = yield* exec(sql`
      SELECT * FROM api_keys WHERE org_id = ${orgId} AND project_id = ${projectId} AND key_id = ${keyId}
    `.withoutTransform);
    return rowsAs<ApiKeyRow>(rows)[0];
  });

  const secretRow = Effect.fnUntraced(function* (orgId: string, projectId: string, serverSlug: string) {
    const rows = yield* exec(sql`
      SELECT * FROM secrets WHERE org_id = ${orgId} AND project_id = ${projectId} AND server_slug = ${serverSlug}
    `.withoutTransform);
    return rowsAs<SecretRow>(rows)[0];
  });

  const decryptSecretRow = Effect.fnUntraced(function* (row: SecretRow) {
    const secretId = secretIdFor(row.server_slug);
    const envelope: DekEnvelope = { keyId: row.key_id, wrappedDek: row.wrapped_dek };
    const plaintext = yield* decryptSecret(rootKey, envelope, {
      org: row.org_id,
      project: row.project_id,
      secretId,
      version: row.version,
    }, row.ciphertext);
    return decoder.decode(plaintext);
  }, (effect) => effect.pipe(Effect.provideContext(cryptoContext), Effect.orDie));

  const putSnapshotInternal = Effect.fnUntraced(function* (orgId: string, snapshot: ServerSnapshot) {
    const digest = yield* snapshotDigest(snapshot).pipe(Effect.provideContext(cryptoContext), Effect.orDie);
    const createdAt = yield* Clock.currentTimeMillis;
    yield* exec(sql`
      INSERT INTO snapshots (org_id, digest, body, created_at)
      VALUES (${orgId}, ${digest}, ${canonicalJson(snapshot)}, ${createdAt})
      ON CONFLICT(digest) DO NOTHING
    `.withoutTransform);
    return digest;
  });

  const createOrg: ControlPlane["Service"]["createOrg"] = Effect.fnUntraced(function* (input, actor) {
    const id = yield* newId("org");
    const now = yield* Clock.currentTimeMillis;
    yield* execInsert(sql`
      INSERT INTO orgs (org_id, slug, name, created_at, updated_at)
      VALUES (${id}, ${input.slug}, ${input.name}, ${now}, ${now})
    `.withoutTransform, "org", input.slug);
    yield* audit(id, actor, "org.create", "org", id, { slug: input.slug });
    return { id, slug: input.slug, name: input.name, createdAt: now, updatedAt: now };
  });

  const listOrgs: ControlPlane["Service"]["listOrgs"] = Effect.fnUntraced(function* () {
    const rows = yield* exec(sql`SELECT * FROM orgs ORDER BY created_at, org_id`.withoutTransform);
    return rowsAs<OrgRow>(rows).map(orgFromRow);
  });

  const getOrg: ControlPlane["Service"]["getOrg"] = Effect.fnUntraced(function* (orgId) {
    return orgFromRow(yield* requireOrg(orgId));
  });

  const updateOrg: ControlPlane["Service"]["updateOrg"] = Effect.fnUntraced(function* (orgId, input, actor) {
    const current = yield* requireOrg(orgId);
    const next = {
      slug: input.slug ?? current.slug,
      name: input.name ?? current.name,
    };
    const now = yield* Clock.currentTimeMillis;
    yield* execInsert(sql`
      UPDATE orgs SET slug = ${next.slug}, name = ${next.name}, updated_at = ${now}
      WHERE org_id = ${orgId}
    `.withoutTransform, "org", next.slug);
    yield* audit(orgId, actor, "org.update", "org", orgId, next);
    return orgFromRow({ ...current, ...next, updated_at: now });
  });

  const deleteOrg: ControlPlane["Service"]["deleteOrg"] = Effect.fnUntraced(function* (orgId, actor) {
    yield* requireOrg(orgId);
    yield* sql.withTransaction(Effect.gen(function* () {
      yield* exec(sql`DELETE FROM idempotency WHERE org_id = ${orgId}`.withoutTransform);
      yield* exec(sql`DELETE FROM usage_counters WHERE org_id = ${orgId}`.withoutTransform);
      yield* exec(sql`DELETE FROM api_keys WHERE org_id = ${orgId}`.withoutTransform);
      yield* exec(sql`DELETE FROM secrets WHERE org_id = ${orgId}`.withoutTransform);
      yield* exec(sql`DELETE FROM project_servers WHERE org_id = ${orgId}`.withoutTransform);
      yield* exec(sql`DELETE FROM snapshots WHERE org_id = ${orgId}`.withoutTransform);
      yield* exec(sql`DELETE FROM audit_log WHERE org_id = ${orgId}`.withoutTransform);
      yield* exec(sql`DELETE FROM projects WHERE org_id = ${orgId}`.withoutTransform);
      yield* exec(sql`DELETE FROM orgs WHERE org_id = ${orgId}`.withoutTransform);
    })).pipe(Effect.orDie);
    yield* Effect.logDebug(`org ${orgId} deleted by ${actor}`);
  });

  const createProject: ControlPlane["Service"]["createProject"] = Effect.fnUntraced(function* (orgId, input, actor) {
    yield* requireOrg(orgId);
    const id = yield* newId("prj");
    const publicSlug = input.publicSlug ?? input.slug;
    const now = yield* Clock.currentTimeMillis;
    const publicDocs = input.publicDocs === true ? 1 : 0;
    yield* execInsert(sql`
      INSERT INTO projects (org_id, project_id, slug, public_slug, name, public_docs, created_at, updated_at)
      VALUES (${orgId}, ${id}, ${input.slug}, ${publicSlug}, ${input.name}, ${publicDocs}, ${now}, ${now})
    `.withoutTransform, "project", input.slug);
    yield* audit(orgId, actor, "project.create", "project", id, { slug: input.slug, publicSlug });
    return {
      id,
      orgId,
      slug: input.slug,
      publicSlug,
      name: input.name,
      publicDocs: publicDocs === 1,
      createdAt: now,
      updatedAt: now,
    };
  });

  const listProjects: ControlPlane["Service"]["listProjects"] = Effect.fnUntraced(function* (orgId) {
    yield* requireOrg(orgId);
    const rows = yield* exec(sql`
      SELECT * FROM projects WHERE org_id = ${orgId} ORDER BY created_at, project_id
    `.withoutTransform);
    return rowsAs<ProjectRow>(rows).map(projectFromRow);
  });

  const getProject: ControlPlane["Service"]["getProject"] = Effect.fnUntraced(function* (orgId, projectId) {
    return projectFromRow(yield* requireProject(orgId, projectId));
  });

  const updateProject: ControlPlane["Service"]["updateProject"] = Effect.fnUntraced(function* (orgId, projectId, input, actor) {
    const current = yield* requireProject(orgId, projectId);
    const next = {
      slug: input.slug ?? current.slug,
      public_slug: input.publicSlug ?? current.public_slug,
      name: input.name ?? current.name,
      public_docs: input.publicDocs === undefined ? current.public_docs : input.publicDocs ? 1 : 0,
    };
    const now = yield* Clock.currentTimeMillis;
    yield* execInsert(sql`
      UPDATE projects
      SET slug = ${next.slug}, public_slug = ${next.public_slug}, name = ${next.name}, public_docs = ${next.public_docs}, updated_at = ${now}
      WHERE org_id = ${orgId} AND project_id = ${projectId}
    `.withoutTransform, "project", next.slug);
    yield* audit(orgId, actor, "project.update", "project", projectId, {
      slug: next.slug,
      publicSlug: next.public_slug,
      name: next.name,
      publicDocs: next.public_docs === 1,
    });
    return projectFromRow({ ...current, ...next, updated_at: now });
  });

  const deleteProject: ControlPlane["Service"]["deleteProject"] = Effect.fnUntraced(function* (orgId, projectId, actor) {
    yield* requireProject(orgId, projectId);
    yield* sql.withTransaction(Effect.gen(function* () {
      yield* exec(sql`DELETE FROM idempotency WHERE org_id = ${orgId} AND scope IN (
        SELECT key_id FROM api_keys WHERE org_id = ${orgId} AND project_id = ${projectId}
      )`.withoutTransform);
      yield* exec(sql`DELETE FROM usage_counters WHERE org_id = ${orgId} AND project_id = ${projectId}`.withoutTransform);
      yield* exec(sql`DELETE FROM api_keys WHERE org_id = ${orgId} AND project_id = ${projectId}`.withoutTransform);
      yield* exec(sql`DELETE FROM secrets WHERE org_id = ${orgId} AND project_id = ${projectId}`.withoutTransform);
      yield* exec(sql`DELETE FROM project_servers WHERE org_id = ${orgId} AND project_id = ${projectId}`.withoutTransform);
      yield* exec(sql`DELETE FROM projects WHERE org_id = ${orgId} AND project_id = ${projectId}`.withoutTransform);
    })).pipe(Effect.orDie);
    yield* audit(orgId, actor, "project.delete", "project", projectId);
  });

  const putSnapshot: ControlPlane["Service"]["putSnapshot"] = Effect.fnUntraced(function* (orgId, snapshot, actor) {
    yield* requireOrg(orgId);
    const digest = yield* putSnapshotInternal(orgId, snapshot);
    yield* audit(orgId, actor, "snapshot.put", "snapshot", digest);
    return { digest };
  });

  const discoverSnapshot: ControlPlane["Service"]["discoverSnapshot"] = Effect.fnUntraced(function* (orgId, input, actor) {
    yield* requireOrg(orgId);
    const upstream = yield* Effect.serviceOption(McpUpstream);
    if (Option.isNone(upstream)) {
      return yield* new DiscoveryUnavailable({ message: "McpUpstream is not provided to this control-plane host" });
    }
    const target: UpstreamTarget = {
      url: input.url,
      ...(input.transport === undefined ? {} : { transport: input.transport }),
    };
    const snapshot = yield* upstream.value.discover(target).pipe(
      Effect.mapError((error) => new DiscoveryFailed({ message: `${error._tag}: ${error.message}` })),
    );
    const digest = yield* putSnapshotInternal(orgId, snapshot);
    yield* audit(orgId, actor, "snapshot.discover", "snapshot", digest, { url: input.url });
    return { digest, snapshot };
  });

  const getSnapshot: ControlPlane["Service"]["getSnapshot"] = Effect.fnUntraced(function* (orgId, digest) {
    yield* requireOrg(orgId);
    const rows = yield* exec(sql`
      SELECT * FROM snapshots WHERE org_id = ${orgId} AND digest = ${digest}
    `.withoutTransform);
    const row = rowsAs<SnapshotRow>(rows)[0];
    if (row === undefined) return yield* notFound("snapshot", digest);
    return yield* decodeServerSnapshot(JSON.parse(row.body)).pipe(Effect.orDie);
  });

  const attachServer: ControlPlane["Service"]["attachServer"] = Effect.fnUntraced(function* (orgId, projectId, input, actor) {
    yield* requireProject(orgId, projectId);
    const now = yield* Clock.currentTimeMillis;
    yield* execInsert(sql`
      INSERT INTO project_servers (
        org_id, project_id, slug, target_url, transport, command_json, snapshot_digest, credential_mode, created_at, updated_at
      ) VALUES (
        ${orgId}, ${projectId}, ${input.slug}, ${input.url}, ${input.transport ?? null},
        ${input.command === undefined ? null : JSON.stringify(input.command)},
        ${input.snapshotDigest}, ${input.credentialMode}, ${now}, ${now}
      )
    `.withoutTransform, "project server", input.slug);
    yield* audit(orgId, actor, "project-server.attach", "project-server", `${projectId}/${input.slug}`, {
      url: input.url,
      snapshotDigest: input.snapshotDigest,
    });
    return {
      slug: input.slug,
      url: input.url,
      ...(input.transport === undefined ? {} : { transport: input.transport }),
      ...(input.command === undefined ? {} : { command: input.command }),
      snapshotDigest: input.snapshotDigest,
      credentialMode: input.credentialMode,
      createdAt: now,
      updatedAt: now,
    };
  });

  const listServers: ControlPlane["Service"]["listServers"] = Effect.fnUntraced(function* (orgId, projectId) {
    yield* requireProject(orgId, projectId);
    const rows = yield* exec(sql`
      SELECT * FROM project_servers WHERE org_id = ${orgId} AND project_id = ${projectId} ORDER BY slug
    `.withoutTransform);
    return rowsAs<ServerRow>(rows).map(serverFromRow);
  });

  const getServer: ControlPlane["Service"]["getServer"] = Effect.fnUntraced(function* (orgId, projectId, slug) {
    return serverFromRow(yield* requireServer(orgId, projectId, slug));
  });

  const updateServer: ControlPlane["Service"]["updateServer"] = Effect.fnUntraced(function* (orgId, projectId, slug, input, actor) {
    const current = yield* requireServer(orgId, projectId, slug);
    const next = {
      target_url: input.url ?? current.target_url,
      transport: input.transport ?? current.transport,
      command_json: input.command === undefined ? current.command_json : JSON.stringify(input.command),
      snapshot_digest: input.snapshotDigest ?? current.snapshot_digest,
      credential_mode: input.credentialMode ?? current.credential_mode,
    };
    const now = yield* Clock.currentTimeMillis;
    yield* exec(sql`
      UPDATE project_servers
      SET target_url = ${next.target_url}, transport = ${next.transport}, command_json = ${next.command_json},
          snapshot_digest = ${next.snapshot_digest}, credential_mode = ${next.credential_mode}, updated_at = ${now}
      WHERE org_id = ${orgId} AND project_id = ${projectId} AND slug = ${slug}
    `.withoutTransform);
    if (next.credential_mode !== "shared") {
      yield* exec(sql`
        DELETE FROM secrets WHERE org_id = ${orgId} AND project_id = ${projectId} AND server_slug = ${slug}
      `.withoutTransform);
    }
    yield* audit(orgId, actor, "project-server.update", "project-server", `${projectId}/${slug}`, {
      snapshotDigest: next.snapshot_digest,
      credentialMode: next.credential_mode,
    });
    return serverFromRow({ ...current, ...next, updated_at: now });
  });

  const deleteServer: ControlPlane["Service"]["deleteServer"] = Effect.fnUntraced(function* (orgId, projectId, slug, actor) {
    yield* requireServer(orgId, projectId, slug);
    yield* sql.withTransaction(Effect.gen(function* () {
      yield* exec(sql`
        DELETE FROM secrets WHERE org_id = ${orgId} AND project_id = ${projectId} AND server_slug = ${slug}
      `.withoutTransform);
      yield* exec(sql`
        DELETE FROM project_servers WHERE org_id = ${orgId} AND project_id = ${projectId} AND slug = ${slug}
      `.withoutTransform);
    })).pipe(Effect.orDie);
    yield* audit(orgId, actor, "project-server.delete", "project-server", `${projectId}/${slug}`);
  });

  const sharedHeadersFor = Effect.fnUntraced(function* (row: ServerRow) {
    if (row.credential_mode !== "shared") return {} as Readonly<Record<string, string>>;
    const secret = yield* secretRow(row.org_id, row.project_id, row.slug);
    if (secret === undefined) return {} as Readonly<Record<string, string>>;
    return { [secret.header_name]: yield* decryptSecretRow(secret) } as Readonly<Record<string, string>>;
  });

  const refreshServer: ControlPlane["Service"]["refreshServer"] = Effect.fnUntraced(function* (orgId, projectId, slug, actor) {
    const project = yield* requireProject(orgId, projectId);
    const current = yield* requireServer(orgId, projectId, slug);
    const upstream = yield* Effect.serviceOption(McpUpstream);
    if (Option.isNone(upstream)) {
      return yield* new DiscoveryUnavailable({ message: "McpUpstream is not provided to this control-plane host" });
    }
    const headers = yield* sharedHeadersFor(current);
    const command = parseCommand(current.command_json);
    const target: UpstreamTarget = {
      url: current.target_url,
      ...(current.transport === null ? {} : { transport: current.transport as NonNullable<UpstreamTarget["transport"]> }),
      ...(command === undefined ? {} : { command }),
      ...(Object.keys(headers).length === 0 ? {} : { headers }),
    };
    const snapshot = yield* upstream.value.discover(target).pipe(
      Effect.mapError((error) => new DiscoveryFailed({ message: `${error._tag}: ${error.message}` })),
    );
    const digest = yield* putSnapshotInternal(orgId, snapshot);
    const now = yield* Clock.currentTimeMillis;
    yield* exec(sql`
      UPDATE project_servers SET snapshot_digest = ${digest}, updated_at = ${now}
      WHERE org_id = ${orgId} AND project_id = ${projectId} AND slug = ${slug}
    `.withoutTransform);
    yield* audit(orgId, actor, "project-server.refresh", "project-server", `${projectId}/${slug}`, {
      previousSnapshotDigest: current.snapshot_digest,
      snapshotDigest: digest,
      projectSlug: project.slug,
    });
    return serverFromRow({ ...current, snapshot_digest: digest, updated_at: now });
  });

  const refreshServerByProjectId: ControlPlane["Service"]["refreshServerByProjectId"] = Effect.fnUntraced(function* (projectId, slug, actor) {
    const rows = yield* exec(sql`SELECT * FROM projects WHERE project_id = ${projectId}`.withoutTransform);
    const project = rowsAs<ProjectRow>(rows)[0];
    if (project === undefined) return yield* notFound("project", projectId);
    return yield* refreshServer(project.org_id, projectId, slug, actor);
  });

  const createApiKey: ControlPlane["Service"]["createApiKey"] = Effect.fnUntraced(function* (orgId, projectId, input, actor) {
    yield* requireProject(orgId, projectId);
    const keyId = yield* newId("key");
    const generated = yield* generateApiToken(pepper).pipe(Effect.provideContext(cryptoContext), Effect.orDie);
    const now = yield* Clock.currentTimeMillis;
    const name = input.name ?? "API key";
    const allowJson = input.allow === undefined ? null : JSON.stringify(input.allow);
    const scopesJson = input.scopes === undefined ? null : JSON.stringify(input.scopes);
    const prefix = generated.token.slice(0, 20);
    yield* execInsert(sql`
      INSERT INTO api_keys (org_id, project_id, key_id, hash, prefix, name, allow_json, scopes_json, revoked_at, created_at)
      VALUES (${orgId}, ${projectId}, ${keyId}, ${generated.hash}, ${prefix}, ${name}, ${allowJson}, ${scopesJson}, ${null}, ${now})
    `.withoutTransform, "api key", keyId);
    yield* audit(orgId, actor, "api-key.create", "api-key", keyId, { projectId, prefix });
    return {
      id: keyId,
      orgId,
      projectId,
      name,
      prefix,
      token: generated.token,
      ...(input.allow === undefined ? {} : { allow: input.allow }),
      ...(input.scopes === undefined ? {} : { scopes: input.scopes }),
      revokedAt: null,
      createdAt: now,
    } satisfies ApiKeyCreated;
  });

  const listApiKeys: ControlPlane["Service"]["listApiKeys"] = Effect.fnUntraced(function* (orgId, projectId) {
    yield* requireProject(orgId, projectId);
    const rows = yield* exec(sql`
      SELECT * FROM api_keys WHERE org_id = ${orgId} AND project_id = ${projectId} ORDER BY created_at, key_id
    `.withoutTransform);
    return rowsAs<ApiKeyRow>(rows).map(apiKeyMetadataFromRow);
  });

  const revokeApiKey: ControlPlane["Service"]["revokeApiKey"] = Effect.fnUntraced(function* (orgId, projectId, keyId, actor) {
    const current = yield* apiKeyRow(orgId, projectId, keyId);
    if (current === undefined) return yield* notFound("api key", keyId);
    const now = yield* Clock.currentTimeMillis;
    const revokedAt = current.revoked_at ?? now;
    if (current.revoked_at === null) {
      yield* exec(sql`
        UPDATE api_keys SET revoked_at = ${now}
        WHERE org_id = ${orgId} AND project_id = ${projectId} AND key_id = ${keyId}
      `.withoutTransform);
      yield* audit(orgId, actor, "api-key.revoke", "api-key", keyId, { projectId });
    }
    return apiKeyMetadataFromRow({ ...current, revoked_at: revokedAt });
  });

  const setServerCredential: ControlPlane["Service"]["setServerCredential"] = Effect.fnUntraced(function* (
    orgId,
    projectId,
    slug,
    input,
    actor,
  ) {
    yield* requireServer(orgId, projectId, slug);
    const server = yield* requireServer(orgId, projectId, slug);
    if (server.credential_mode !== "shared") {
      return yield* conflict(
        "project server credential",
        `${projectId}/${slug}`,
        "server credentialMode must be shared to store a shared credential",
      );
    }
    const existing = yield* secretRow(orgId, projectId, slug);
    const secretId = secretIdFor(slug);
    const path = { org: orgId, project: projectId, secretId };
    const envelope = existing === undefined
      ? yield* createDek(rootKey, path, 1).pipe(Effect.provideContext(cryptoContext), Effect.orDie)
      : { keyId: existing.key_id, wrappedDek: existing.wrapped_dek } satisfies DekEnvelope;
    const version = existing === undefined ? 1 : existing.version + 1;
    const ciphertext = yield* encryptSecret(rootKey, envelope, { ...path, version }, encoder.encode(input.value)).pipe(
      Effect.provideContext(cryptoContext),
      Effect.orDie,
    );
    const now = yield* Clock.currentTimeMillis;
    if (existing === undefined) {
      yield* exec(sql`
        INSERT INTO secrets (
          org_id, project_id, server_slug, key_id, wrapped_dek, version, ciphertext, header_name, created_at, updated_at
        ) VALUES (
          ${orgId}, ${projectId}, ${slug}, ${envelope.keyId}, ${envelope.wrappedDek}, ${version}, ${ciphertext},
          ${input.headerName}, ${now}, ${now}
        )
      `.withoutTransform);
    } else {
      yield* exec(sql`
        UPDATE secrets
        SET version = ${version}, ciphertext = ${ciphertext}, header_name = ${input.headerName}, updated_at = ${now}
        WHERE org_id = ${orgId} AND project_id = ${projectId} AND server_slug = ${slug}
      `.withoutTransform);
    }
    yield* audit(orgId, actor, "secret.set", "secret", `${projectId}/${slug}`, { headerName: input.headerName, version });
  });

  const deleteServerCredential: ControlPlane["Service"]["deleteServerCredential"] = Effect.fnUntraced(function* (
    orgId,
    projectId,
    slug,
    actor,
  ) {
    yield* requireServer(orgId, projectId, slug);
    const existing = yield* secretRow(orgId, projectId, slug);
    if (existing === undefined) return yield* notFound("secret", `${projectId}/${slug}`);
    yield* exec(sql`
      DELETE FROM secrets WHERE org_id = ${orgId} AND project_id = ${projectId} AND server_slug = ${slug}
    `.withoutTransform);
    yield* audit(orgId, actor, "secret.delete", "secret", `${projectId}/${slug}`);
  });

  const listAudit: ControlPlane["Service"]["listAudit"] = Effect.fnUntraced(function* (orgId) {
    yield* requireOrg(orgId);
    const rows = yield* exec(sql`
      SELECT * FROM audit_log WHERE org_id = ${orgId} ORDER BY created_at DESC, audit_id DESC LIMIT 500
    `.withoutTransform);
    return rowsAs<AuditRow>(rows).map(auditFromRow);
  });

  const listUsage: ControlPlane["Service"]["listUsage"] = Effect.fnUntraced(function* (orgId, projectId) {
    yield* requireProject(orgId, projectId);
    const rows = yield* exec(sql`
      SELECT key_id, day, call_count FROM usage_counters
      WHERE org_id = ${orgId} AND project_id = ${projectId}
      ORDER BY day DESC, key_id
    `.withoutTransform);
    return rowsAs<UsageRow>(rows).map(usageFromRow);
  });

  const controlPlane = ControlPlane.of({
    createOrg,
    listOrgs,
    getOrg,
    updateOrg,
    deleteOrg,
    createProject,
    listProjects,
    getProject,
    updateProject,
    deleteProject,
    putSnapshot,
    getSnapshot,
    attachServer,
    listServers,
    getServer,
    updateServer,
    deleteServer,
    refreshServer,
    refreshServerByProjectId,
    discoverSnapshot,
    createApiKey,
    listApiKeys,
    revokeApiKey,
    setServerCredential,
    deleteServerCredential,
    listAudit,
    listUsage,
  });

  const gatewayProjectFromRows = (project: ProjectRow, servers: ReadonlyArray<ServerRow>): GatewayProject => ({
    id: project.project_id,
    orgId: project.org_id,
    slug: project.public_slug,
    servers: servers.map(gatewayServerFromRow),
    publicDocs: project.public_docs === 1,
  });

  const loadGatewayProject = Effect.fnUntraced(function* (project: ProjectRow) {
    const serverRows = yield* exec(sql`
      SELECT * FROM project_servers WHERE org_id = ${project.org_id} AND project_id = ${project.project_id} ORDER BY slug
    `.withoutTransform);
    return gatewayProjectFromRows(project, rowsAs<ServerRow>(serverRows));
  });

  const keyStore = KeyStore.of({
    verify: Effect.fnUntraced(function* (presented) {
      if (!isApiToken(presented)) return Option.none();
      const hash = yield* hashApiToken(pepper, presented).pipe(Effect.provideContext(cryptoContext), Effect.orDie);
      const rows = yield* exec(sql`
        SELECT * FROM api_keys WHERE hash = ${hash} AND revoked_at IS NULL
      `.withoutTransform);
      const row = rowsAs<ApiKeyRow>(rows)[0];
      if (row === undefined) return Option.none();
      const now = yield* Clock.currentTimeMillis;
      const day = dayOf(now);
      yield* exec(sql`
        INSERT INTO usage_counters (org_id, project_id, key_id, day, call_count)
        VALUES (${row.org_id}, ${row.project_id}, ${row.key_id}, ${day}, 1)
        ON CONFLICT(key_id, day) DO UPDATE SET call_count = call_count + 1
      `.withoutTransform);
      const allow = parseStringArray(row.allow_json);
      const scopes = parseStringArray(row.scopes_json);
      const principal: Principal = {
        keyId: row.key_id,
        orgId: row.org_id,
        projectId: row.project_id,
        ...(allow === undefined ? {} : { allow }),
        ...(scopes === undefined ? {} : { scopes }),
      };
      return Option.some(principal);
    }),
  });

  const projectStore = ProjectStore.of({
    byId: Effect.fnUntraced(function* (projectId) {
      const rows = yield* exec(sql`SELECT * FROM projects WHERE project_id = ${projectId}`.withoutTransform);
      const project = rowsAs<ProjectRow>(rows)[0];
      if (project === undefined) return Option.none();
      return Option.some(yield* loadGatewayProject(project));
    }),
    bySlug: Effect.fnUntraced(function* (slug) {
      const rows = yield* exec(sql`SELECT * FROM projects WHERE public_slug = ${slug}`.withoutTransform);
      const project = rowsAs<ProjectRow>(rows)[0];
      if (project === undefined) return Option.none();
      return Option.some(yield* loadGatewayProject(project));
    }),
  });

  const snapshotStore = SnapshotStore.of({
    get: Effect.fnUntraced(function* (digest) {
      const rows = yield* exec(sql`SELECT body FROM snapshots WHERE digest = ${digest}`.withoutTransform);
      const row = rowsAs<Pick<SnapshotRow, "body">>(rows)[0];
      if (row === undefined) return Option.none();
      const snapshot = yield* decodeServerSnapshot(JSON.parse(row.body)).pipe(Effect.orDie);
      return Option.some(snapshot);
    }),
    put: Effect.fnUntraced(function* (snapshot) {
      // The port has no tenant argument. The runtime writer is the control plane, so use the first project owner
      // when present and the well-known control tenant otherwise; content addressing makes rows immutable either way.
      const digest = yield* snapshotDigest(snapshot).pipe(Effect.provideContext(cryptoContext), Effect.orDie);
      const createdAt = yield* Clock.currentTimeMillis;
      yield* exec(sql`
        INSERT INTO snapshots (org_id, digest, body, created_at)
        VALUES (${"control"}, ${digest}, ${canonicalJson(snapshot)}, ${createdAt})
        ON CONFLICT(digest) DO NOTHING
      `.withoutTransform);
      return digest;
    }),
  });

  const connectUrlFor = (project: GatewayProject, server: GatewayProjectServer) =>
    `/connect/projects/${encodeURIComponent(project.id)}/servers/${encodeURIComponent(server.slug)}`;

  const credentialResolver = CredentialResolver.of({
    headersFor: Effect.fnUntraced(function* (project, server, _principal) {
      if (server.credentialMode === "none") return {};
      const missing = () =>
        Effect.fail({
          _tag: "CredentialMissing" as const,
          connectUrl: connectUrlFor(project, server),
        });
      if (server.credentialMode === "per-consumer") return yield* missing();
      const rows = yield* exec(sql`
        SELECT * FROM secrets WHERE org_id = ${project.orgId} AND project_id = ${project.id} AND server_slug = ${server.slug}
      `.withoutTransform);
      const row = rowsAs<SecretRow>(rows)[0];
      if (row === undefined) return yield* missing();
      const value = yield* decryptSecretRow(row);
      return { [row.header_name]: value };
    }),
  });

  const orgForScope = Effect.fnUntraced(function* (scope: string) {
    const rows = yield* exec(sql`SELECT org_id FROM api_keys WHERE key_id = ${scope}`.withoutTransform);
    return rowsAs<Pick<ApiKeyRow, "org_id">>(rows)[0]?.org_id ?? scope;
  });

  const idempotencyStore = IdempotencyStore.of({
    get: Effect.fnUntraced(function* (scope, key) {
      const orgId = yield* orgForScope(scope);
      const rows = yield* exec(sql`
        SELECT status, headers_json, body_base64, expires_at FROM idempotency
        WHERE org_id = ${orgId} AND scope = ${scope} AND idempotency_key = ${key}
      `.withoutTransform);
      const row = rowsAs<IdempotencyRow>(rows)[0];
      if (row === undefined) return Option.none();
      const now = yield* Clock.currentTimeMillis;
      if (now >= row.expires_at) return Option.none();
      const decoded = Base64.decode(row.body_base64);
      if (decoded._tag !== "Success") return Option.none();
      return Option.some({
        status: row.status,
        headers: JSON.parse(row.headers_json) as Readonly<Record<string, string>>,
        body: decoded.success,
      });
    }),
    put: Effect.fnUntraced(function* (scope, key, response, ttlMs) {
      const orgId = yield* orgForScope(scope);
      const now = yield* Clock.currentTimeMillis;
      const expiresAt = now + Math.min(ttlMs, maxIdempotencyTtlMs);
      yield* exec(sql`
        INSERT INTO idempotency (org_id, scope, idempotency_key, status, headers_json, body_base64, expires_at, created_at)
        VALUES (
          ${orgId}, ${scope}, ${key}, ${response.status}, ${JSON.stringify(response.headers)},
          ${Base64.encode(response.body)}, ${expiresAt}, ${now}
        )
        ON CONFLICT(scope, idempotency_key) DO NOTHING
      `.withoutTransform);
    }),
  });

  return {
    controlPlane,
    keyStore,
    projectStore,
    snapshotStore,
    credentialResolver,
    idempotencyStore,
  };
});

/** One layer providing the SQL-backed management plane plus the fixed gateway ports. Requires SqlClient and VaultRootKey. */
export const ControlStoresLive = Layer.unwrap(
  Effect.map(makeStores, (stores) =>
    Layer.mergeAll(
      Layer.succeed(ControlPlane, stores.controlPlane),
      Layer.succeed(KeyStore, stores.keyStore),
      Layer.succeed(ProjectStore, stores.projectStore),
      Layer.succeed(SnapshotStore, stores.snapshotStore),
      Layer.succeed(CredentialResolver, stores.credentialResolver),
      Layer.succeed(IdempotencyStore, stores.idempotencyStore),
    )),
).pipe(Layer.provide(ControlCryptoLive));

/** Deterministic test root key. Never use this fixed key outside tests. */
export const vaultRootKeyTest = { bytes: new Uint8Array(32).fill(11) };

/** Layer form of `vaultRootKeyTest`. */
export const VaultRootKeyTest = Layer.succeed(VaultRootKey, vaultRootKeyTest);
