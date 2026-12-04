import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Context, Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";
import { McpUpstream } from "@mcptoapi/connector";
import { CredentialResolver, KeyStore, ProjectStore } from "@mcptoapi/gateway";
import {
  ControlConfig,
  ControlCryptoLive,
  ControlHttpLive,
  VaultRootKeyTest,
  controlSqliteLayer,
  controlStoresSqliteTestLayer,
  hashAdminToken,
  vaultRootKeyTest,
} from "@mcptoapi/control";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const adminToken = "test-admin-token";
const snapshot = {
  ir: "mcptoapi.ir/v0",
  server: { name: "fixture", version: "1.0.0" },
  protocolVersion: "2026-07-28",
  capabilities: { tools: {} },
  tools: [{ name: "echo", inputSchema: { type: "object" } }],
  resources: [],
  resourceTemplates: [],
  prompts: [],
  events: [],
} as const;

const refreshedSnapshot = {
  ...snapshot,
  server: { name: "fixture", version: "1.1.0" },
} as const;

const upstreamTest = Layer.succeed(McpUpstream, McpUpstream.of({
  discover: () => Effect.succeed(refreshedSnapshot),
  callTool: () => Effect.die(new Error("not used")),
  readResource: () => Effect.die(new Error("not used")),
  pollEvents: () => Effect.die(new Error("not used")),
  getPrompt: () => Effect.die(new Error("not used")),
  complete: () => Effect.die(new Error("not used")),
  task: () => Effect.die(new Error("not used")),
  cancelContinuation: () => Effect.void,
}));

describe("control plane HTTP API and SQL stores", () => {
  let directory: string;
  let filename: string;
  let app: ReturnType<typeof HttpRouter.toWebHandler>;
  let orgId = "";
  let projectId = "";
  let createdToken = "";

  const request = (method: string, path: string, body?: unknown, token = adminToken) =>
    app.handler(new Request(`http://control.test${path}`, {
      method,
      headers: {
        ...(token === "" ? {} : { authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), Context.empty() as never);

  const json = async (response: Response) => await response.json() as any;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "mcptoapi-control-"));
    filename = join(directory, "control.sqlite");
    const adminTokenHash = await Effect.runPromise(
      hashAdminToken(vaultRootKeyTest, adminToken).pipe(Effect.provide(ControlCryptoLive)),
    );
    const dependencies = Layer.mergeAll(
      controlSqliteLayer(filename),
      VaultRootKeyTest,
      Layer.succeed(ControlConfig, { adminTokenHash }),
      upstreamTest,
    );
    const routes = ControlHttpLive.pipe(Layer.provide(dependencies));
    app = HttpRouter.toWebHandler(routes, { disableLogger: true });
    await app.ready();
  });

  afterAll(async () => {
    await app.dispose();
    rmSync(directory, { recursive: true, force: true });
  });

  it("rejects missing and invalid bootstrap bearer tokens", async () => {
    expect((await request("GET", "/api/orgs", undefined, "")).status).toBe(401);
    expect((await request("GET", "/api/orgs", undefined, "wrong")).status).toBe(401);
  });

  it("discovers a server URL from the host, pins its snapshot and returns both", async () => {
    const org = await json(await request("POST", "/api/orgs", { slug: "discovery", name: "Discovery" }));
    const discovered = await request("POST", `/api/orgs/${org.id}/discover`, { url: "https://mcp.example.test/mcp" });
    expect(discovered.status).toBe(201);
    const body = await json(discovered);
    expect(body.digest).toMatch(/^sha256:/u);
    expect(body.snapshot.server).toEqual({ name: "fixture", version: "1.1.0" });
    const pinned = await request("GET", `/api/orgs/${org.id}/snapshots/${body.digest}`);
    expect(pinned.status).toBe(200);
    expect((await json(pinned)).server.version).toBe("1.1.0");
    const audit = await json(await request("GET", `/api/orgs/${org.id}/audit`));
    expect(audit.some((entry: any) => entry.action === "snapshot.discover" && entry.resourceId === body.digest)).toBe(true);
    const stdio = await request("POST", `/api/orgs/${org.id}/discover`, { url: "stdio:", transport: "stdio" });
    expect(stdio.status).toBe(400);
  });

  it("manages every resource and round-trips keys and credentials through the gateway stores", async () => {
    const createdOrg = await request("POST", "/api/orgs", { slug: "acme", name: "Acme" });
    expect(createdOrg.status).toBe(201);
    const org = await json(createdOrg);
    orgId = org.id;

    expect((await request("GET", "/api/orgs")).status).toBe(200);
    expect((await json(await request("GET", "/api/orgs"))).some((row: any) => row.id === orgId)).toBe(true);
    const renamed = await request("PATCH", `/api/orgs/${orgId}`, { name: "Acme Industries" });
    expect((await json(renamed)).name).toBe("Acme Industries");

    const createdProject = await request("POST", `/api/orgs/${orgId}/projects`, {
      slug: "internal",
      publicSlug: "acme-public",
      name: "Internal APIs",
      publicDocs: true,
    });
    expect(createdProject.status).toBe(201);
    const project = await json(createdProject);
    projectId = project.id;
    expect(project.publicSlug).toBe("acme-public");
    expect((await json(await request("GET", `/api/orgs/${orgId}/projects`)))).toHaveLength(1);
    const patchedProject = await request("PATCH", `/api/orgs/${orgId}/projects/${projectId}`, { name: "Acme APIs" });
    expect((await json(patchedProject)).name).toBe("Acme APIs");

    const putSnapshot = await request("POST", `/api/orgs/${orgId}/snapshots`, snapshot);
    expect(putSnapshot.status).toBe(201);
    const snapshotRef = await json(putSnapshot);
    expect(snapshotRef.digest).toMatch(/^sha256:/u);
    expect((await request("GET", `/api/orgs/${orgId}/snapshots/${snapshotRef.digest}`)).status).toBe(200);

    const attached = await request("POST", `/api/orgs/${orgId}/projects/${projectId}/servers`, {
      slug: "fixture",
      url: "http://127.0.0.1:1/mcp",
      transport: "streamable-http",
      snapshotDigest: snapshotRef.digest,
      credentialMode: "shared",
    });
    expect(attached.status).toBe(201);
    expect((await json(await request("GET", `/api/orgs/${orgId}/projects/${projectId}/servers`)))).toHaveLength(1);
    expect((await json(await request("GET", `/api/orgs/${orgId}/projects/${projectId}/servers/fixture`))).url)
      .toBe("http://127.0.0.1:1/mcp");
    const updatedServer = await request("PATCH", `/api/orgs/${orgId}/projects/${projectId}/servers/fixture`, {
      url: "http://127.0.0.1:2/mcp",
    });
    expect((await json(updatedServer)).url).toBe("http://127.0.0.1:2/mcp");

    const credential = await request("PUT", `/api/orgs/${orgId}/projects/${projectId}/servers/fixture/credential`, {
      headerName: "authorization",
      value: "Bearer upstream-secret",
    });
    expect(credential.status).toBe(204);

    const keyResponse = await request("POST", `/api/orgs/${orgId}/projects/${projectId}/keys`, {
      name: "integration",
      allow: ["fixture/*"],
    });
    expect(keyResponse.status).toBe(201);
    const key = await json(keyResponse);
    createdToken = key.token;
    expect(createdToken).toMatch(/^mta_live_/u);
    const listedKeys = await json(await request("GET", `/api/orgs/${orgId}/projects/${projectId}/keys`));
    expect(listedKeys[0].prefix).toBe(key.prefix);
    expect(listedKeys[0].token).toBeUndefined();
    expect(listedKeys[0].hash).toBeUndefined();

    const stores = controlStoresSqliteTestLayer(filename);
    const principalOption = await Effect.runPromise(Effect.gen(function* () {
      const keys = yield* KeyStore;
      return yield* keys.verify(createdToken);
    }).pipe(Effect.provide(stores)));
    expect(Option.isSome(principalOption)).toBe(true);
    if (!Option.isSome(principalOption)) throw new Error("principal missing");
    expect(principalOption.value.projectId).toBe(projectId);
    expect(principalOption.value.allow).toEqual(["fixture/*"]);

    const roundTrip = await Effect.runPromise(Effect.gen(function* () {
      const projects = yield* ProjectStore;
      const credentials = yield* CredentialResolver;
      const projectOption = yield* projects.byId(projectId);
      if (Option.isNone(projectOption)) return Option.none();
      const server = projectOption.value.servers.find((row) => row.slug === "fixture");
      if (server === undefined) return Option.none();
      return Option.some(yield* credentials.headersFor(projectOption.value, server, principalOption.value));
    }).pipe(Effect.provide(controlStoresSqliteTestLayer(filename))));
    expect(Option.isSome(roundTrip)).toBe(true);
    if (Option.isSome(roundTrip)) expect(roundTrip.value).toEqual({ authorization: "Bearer upstream-secret" });

    const refreshed = await request("POST", `/api/projects/${projectId}/servers/fixture/refresh`);
    expect(refreshed.status).toBe(200);
    expect((await json(refreshed)).snapshotDigest).not.toBe(snapshotRef.digest);

    const usage = await json(await request("GET", `/api/orgs/${orgId}/projects/${projectId}/usage`));
    expect(usage.some((row: any) => row.keyId === key.id && row.count >= 1)).toBe(true);
    const audit = await json(await request("GET", `/api/orgs/${orgId}/audit`));
    expect(audit.map((row: any) => row.action)).toEqual(expect.arrayContaining([
      "org.create",
      "project.create",
      "project-server.attach",
      "api-key.create",
      "secret.set",
    ]));

    const revoked = await request("POST", `/api/orgs/${orgId}/projects/${projectId}/keys/${key.id}/revoke`);
    expect((await json(revoked)).revokedAt).not.toBeNull();
    const verifyRevoked = await Effect.runPromise(Effect.gen(function* () {
      const keys = yield* KeyStore;
      return yield* keys.verify(createdToken);
    }).pipe(Effect.provide(controlStoresSqliteTestLayer(filename))));
    expect(Option.isNone(verifyRevoked)).toBe(true);

    expect((await request("DELETE", `/api/orgs/${orgId}/projects/${projectId}/servers/fixture/credential`)).status).toBe(204);
    expect((await request("DELETE", `/api/orgs/${orgId}/projects/${projectId}/servers/fixture`)).status).toBe(204);
    expect((await request("DELETE", `/api/orgs/${orgId}/projects/${projectId}`)).status).toBe(204);
    expect((await request("DELETE", `/api/orgs/${orgId}`)).status).toBe(204);
  });

  it("keeps org B from reading org A projects or keys through tenant-scoped queries", async () => {
    const orgA = await json(await request("POST", "/api/orgs", { slug: "tenant-a", name: "Tenant A" }));
    const orgB = await json(await request("POST", "/api/orgs", { slug: "tenant-b", name: "Tenant B" }));
    const projectA = await json(await request("POST", `/api/orgs/${orgA.id}/projects`, {
      slug: "private",
      name: "Private",
    }));
    await request("POST", `/api/orgs/${orgA.id}/projects/${projectA.id}/keys`, { name: "a-key" });

    expect((await request("GET", `/api/orgs/${orgB.id}/projects/${projectA.id}`)).status).toBe(404);
    expect((await request("GET", `/api/orgs/${orgB.id}/projects/${projectA.id}/keys`)).status).toBe(404);
    const listB = await json(await request("GET", `/api/orgs/${orgB.id}/projects`));
    expect(listB.some((row: any) => row.id === projectA.id)).toBe(false);
  });
});
