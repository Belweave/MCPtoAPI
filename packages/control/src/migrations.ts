/** Portable control-plane schema migrations (SQLite, DO-SQLite and D1). */
import { Effect } from "effect";
import { Migrator, SqlClient } from "effect/sql";

const createControlSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`CREATE TABLE IF NOT EXISTS orgs (
    org_id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`.withoutTransform;

  yield* sql`CREATE TABLE IF NOT EXISTS projects (
    org_id TEXT NOT NULL,
    project_id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    public_slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    public_docs INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (org_id, slug)
  )`.withoutTransform;
  yield* sql`CREATE INDEX IF NOT EXISTS projects_org_idx ON projects (org_id)`.withoutTransform;

  yield* sql`CREATE TABLE IF NOT EXISTS project_servers (
    org_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    target_url TEXT NOT NULL,
    transport TEXT,
    snapshot_digest TEXT NOT NULL,
    credential_mode TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, slug)
  )`.withoutTransform;
  yield* sql`CREATE INDEX IF NOT EXISTS project_servers_org_idx ON project_servers (org_id, project_id)`.withoutTransform;

  yield* sql`CREATE TABLE IF NOT EXISTS snapshots (
    org_id TEXT NOT NULL,
    digest TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`.withoutTransform;

  yield* sql`CREATE TABLE IF NOT EXISTS secrets (
    org_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    server_slug TEXT NOT NULL,
    key_id TEXT NOT NULL,
    wrapped_dek TEXT NOT NULL,
    version INTEGER NOT NULL,
    ciphertext TEXT NOT NULL,
    header_name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, server_slug)
  )`.withoutTransform;
  yield* sql`CREATE INDEX IF NOT EXISTS secrets_org_idx ON secrets (org_id, project_id)`.withoutTransform;

  yield* sql`CREATE TABLE IF NOT EXISTS api_keys (
    org_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    key_id TEXT PRIMARY KEY,
    hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    name TEXT NOT NULL,
    allow_json TEXT,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL
  )`.withoutTransform;
  yield* sql`CREATE INDEX IF NOT EXISTS api_keys_org_project_idx ON api_keys (org_id, project_id)`.withoutTransform;

  yield* sql`CREATE TABLE IF NOT EXISTS audit_log (
    org_id TEXT NOT NULL,
    audit_id TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    metadata_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`.withoutTransform;
  yield* sql`CREATE INDEX IF NOT EXISTS audit_log_org_idx ON audit_log (org_id, created_at)`.withoutTransform;

  yield* sql`CREATE TABLE IF NOT EXISTS usage_counters (
    org_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    key_id TEXT NOT NULL,
    day INTEGER NOT NULL,
    call_count INTEGER NOT NULL,
    PRIMARY KEY (key_id, day)
  )`.withoutTransform;
  yield* sql`CREATE INDEX IF NOT EXISTS usage_counters_org_project_idx ON usage_counters (org_id, project_id)`.withoutTransform;

  yield* sql`CREATE TABLE IF NOT EXISTS idempotency (
    org_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    status INTEGER NOT NULL,
    headers_json TEXT NOT NULL,
    body_base64 TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (scope, idempotency_key)
  )`.withoutTransform;
  yield* sql`CREATE INDEX IF NOT EXISTS idempotency_org_idx ON idempotency (org_id, scope)`.withoutTransform;
});

const addProjectServerCommand = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE project_servers ADD COLUMN command_json TEXT`.withoutTransform;
});

const addApiKeyScopes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE api_keys ADD COLUMN scopes_json TEXT`.withoutTransform;
});

export const controlMigrations = {
  "0001_control_core": createControlSchema,
  "0002_project_server_command": addProjectServerCommand,
  "0003_api_key_scopes": addApiKeyScopes,
};

/** Runs pending control migrations against the current generic SqlClient. */
export const runControlMigrations = Migrator.make({})({
  loader: Migrator.fromRecord(controlMigrations),
  table: "control_migrations",
});
