/** SQLite-backed test/self-host convenience layers. */
import { Layer } from "effect";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { ControlStoresLive, VaultRootKeyTest } from "./stores.ts";

/** Generic SQLite client for tests or a single-process self-host deployment. */
export const controlSqliteLayer = (filename: string) => SqliteClient.layer({ filename });

/** Control stores over SQLite with the deterministic test root key. `:memory:` is independent per layer build. */
export const controlStoresSqliteTestLayer = (filename = ":memory:") =>
  ControlStoresLive.pipe(
    Layer.provide(controlSqliteLayer(filename)),
    Layer.provide(VaultRootKeyTest),
  );

/** In-memory control stores for tests. */
export const ControlStoresMemoryLive = controlStoresSqliteTestLayer();
