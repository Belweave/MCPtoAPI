import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Digest } from "effect/crypto";
import { HttpRouter } from "effect/http";
import { McpUpstream, McpUpstreamLive } from "@mcptoapi/connector";
import { snapshotDigest, type ServerSnapshot } from "@mcptoapi/ir";
import { fixtureSpecs, startFixture, type FixtureHandle, type FixtureSpec } from "@mcptoapi/testing";
import { CredentialResolver, GatewayLive, makeMemoryPorts, type MemoryKeySeed, type MemoryPortsSeed, type Project } from "@mcptoapi/gateway";

const key = "test-key";

type Rig = {
  readonly fixture: FixtureHandle;
  readonly snapshot: ServerSnapshot;
  readonly project: Project;
  readonly app: ReturnType<typeof HttpRouter.toWebHandler>;
};

const makeRig = (
  spec: FixtureSpec,
  options: {
    readonly keys?: ReadonlyArray<MemoryKeySeed>;
    readonly rateLimit?: MemoryPortsSeed["rateLimit"];
    readonly publicDocs?: boolean;
    readonly extraProjects?: ReadonlyArray<Project>;
  } = {},
) =>
  Effect.gen(function* () {
    const fixture = yield* startFixture(spec);
    const upstream = yield* McpUpstream;
    const snapshot = yield* upstream.discover({ url: fixture.url });
    const digest = yield* snapshotDigest(snapshot).pipe(Effect.provide(Digest.layerWebCrypto));
    const project: Project = {
      id: "project-1",
      orgId: "org-1",
      slug: "demo",
      publicDocs: options.publicDocs ?? true,
      servers: [{ slug: "fixture", target: { url: fixture.url }, snapshotDigest: digest, credentialMode: "none" }],
    };
    const memory = makeMemoryPorts({
      projects: [project, ...options.extraProjects ?? []],
      keys: options.keys ?? [{ key, projectId: project.id }],
      snapshots: [snapshot],
      ...(options.rateLimit === undefined ? {} : { rateLimit: options.rateLimit }),
    });
    const layer = GatewayLive.pipe(Layer.provide(Layer.mergeAll(memory.layer, McpUpstreamLive)));
    const app = HttpRouter.toWebHandler(layer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(() => app.dispose()));
    return { fixture, snapshot, project, app } satisfies Rig;
  }).pipe(Effect.provide(McpUpstreamLive));

const authed = (path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${key}`);
  return new Request(`http://demo.test${path}`, { ...init, headers });
};

const json = async (response: Response): Promise<Record<string, unknown>> => (await response.json()) as Record<string, unknown>;

const encodeInput = (value: unknown) => encodeURIComponent(JSON.stringify(value));

const endToEnd = (spec: FixtureSpec) =>
  Effect.scoped(Effect.gen(function* () {
    const rig = yield* makeRig(spec);
    const read = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/read_file?path=a.txt")));
    expect(read.status).toBe(200);
    expect(yield* Effect.promise(() => json(read))).toEqual({ path: "a.txt", text: "fixture contents for a.txt" });

    const resource = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/resources/fixture://notes/welcome")));
    expect(resource.status).toBe(200);
    if (spec.revision === "2026-07-28") expect(resource.headers.get("cache-control")).toBe("private, max-age=300");
    expect(yield* Effect.promise(() => resource.text())).toContain("welcome");

    const prompt = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/prompts/review_diff?diff=%2Bx")));
    expect(prompt.status).toBe(200);
    const promptBody = yield* Effect.promise(() => json(prompt));
    expect(Array.isArray(promptBody.messages)).toBe(true);

    const completionInput = encodeInput({
      ref: { type: "ref/prompt", name: "review_diff" },
      argument: { name: "diff", value: "fixture-" },
    });
    const completion = yield* Effect.promise(() => rig.app.handler(authed(`/v1/fixture/complete?input=${completionInput}`)));
    expect(completion.status).toBe(200);
    const completionBody = yield* Effect.promise(() => json(completion));
    expect(completionBody.completion).toMatchObject({ values: ["fixture-review", "fixture-file"] });

    const badWrite = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/write_file", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "bad", text: "x" }),
    })));
    expect(badWrite.status).toBe(502);
    expect(badWrite.headers.get("content-type")).toContain("application/problem+json");
    expect(yield* Effect.promise(() => json(badWrite))).toMatchObject({ type: "https://mcptoapi.com/problems/tool-error" });

    const image = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/media_bundle", {
      headers: { accept: "image/png" },
    })));
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect((yield* Effect.promise(() => image.arrayBuffer())).byteLength).toBeGreaterThan(8);
  }));

describe("gateway end to end", () => {
  it.effect("serves tools, resources, templates, prompts, completions, media and isError for 2026-07-28", () => endToEnd(fixtureSpecs.modern));
  it.effect("serves tools, resources, templates, prompts, completions, media and isError for 2025-11-25", () => endToEnd(fixtureSpecs.legacy2025));
  it.effect("serves tools, resources, templates, prompts, completions, media and isError for 2024-11-05", () => endToEnd(fixtureSpecs.sse2024));

  it.effect("serves a resource template path end to end", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern);
      const response = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/resources/fixture://files/a.txt")));
      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => response.text())).toContain("fixture contents for a.txt");
    })),
  );

  it.effect("returns 401 when the API key is missing", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern);
      const response = yield* Effect.promise(() => rig.app.handler(new Request("http://demo.test/v1/fixture/read_file?path=a.txt")));
      expect(response.status).toBe(401);
      expect(yield* Effect.promise(() => json(response))).toMatchObject({ type: "https://mcptoapi.com/problems/missing-or-invalid-key" });
    })),
  );

  it.effect("returns 403 when the key allowlist excludes the tool", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern, {
        keys: [{ key, projectId: "project-1", allow: ["fixture/write_file"] }],
      });
      const response = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/read_file?path=a.txt")));
      expect(response.status).toBe(403);
      expect(yield* Effect.promise(() => json(response))).toMatchObject({ type: "https://mcptoapi.com/problems/forbidden" });
    })),
  );

  it.effect("returns 429 with Retry-After when rate limited", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern, { rateLimit: { limit: 1, windowMs: 60_000 } });
      const first = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/read_file?path=a.txt")));
      expect(first.status).toBe(200);
      const second = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/read_file?path=a.txt")));
      expect(second.status).toBe(429);
      expect(second.headers.get("retry-after")).toBe("1");
    })),
  );

  it.effect("returns 400 when input fails the server-supplied schema", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern);
      const response = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/read_file")));
      expect(response.status).toBe(400);
      expect(yield* Effect.promise(() => json(response))).toMatchObject({ type: "https://mcptoapi.com/problems/invalid-input" });
    })),
  );

  it.effect("replays an Idempotency-Key response for 24h", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern);
      const init = {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "write-1" },
        body: JSON.stringify({ path: "once.txt", text: "x" }),
      } satisfies RequestInit;
      const first = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/write_file", init)));
      const second = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/write_file", init)));
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(second.headers.get("x-idempotent-replay")).toBe("true");
      expect(yield* Effect.promise(() => second.text())).toBe(yield* Effect.promise(() => first.text()));
    })),
  );

  it.effect("round trips a 202 input_required continuation", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern);
      const first = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/confirm_action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "deploy" }),
      })));
      expect(first.status).toBe(202);
      const inputRequired = yield* Effect.promise(() => json(first));
      expect(inputRequired.status).toBe("input_required");
      const requestState = (inputRequired.continue as Record<string, unknown>).requestState;
      expect(typeof requestState).toBe("string");
      const second = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/confirm_action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "deploy",
          requestState,
          inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
        }),
      })));
      expect(second.status).toBe(200);
      expect(yield* Effect.promise(() => json(second))).toBe("confirmed deploy");
    })),
  );

  it.effect("streams the final result as SSE when requested", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern);
      const response = yield* Effect.promise(() => rig.app.handler(authed("/v1/fixture/read_file?path=a.txt", {
        headers: { accept: "text/event-stream" },
      })));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/event-stream");
      const body = yield* Effect.promise(() => response.text());
      expect(body).toContain("event: result");
      expect(body).toContain("fixture contents for a.txt");
      const data = body.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
      expect(JSON.parse(data ?? "null")).toMatchObject({ status: "complete", result: { path: "a.txt" } });
    })),
  );

  it.effect("serves project-prefixed routes and rejects a key from the wrong project", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern, {
        extraProjects: [{ id: "project-2", orgId: "org-2", slug: "other", publicDocs: false, servers: [] }],
      });
      const response = yield* Effect.promise(() => rig.app.handler(authed("/p/demo/v1/fixture/read_file?path=prefix.txt")));
      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => json(response))).toMatchObject({ path: "prefix.txt" });
      const foreign = yield* Effect.promise(() => rig.app.handler(new Request("http://other.test/p/other/v1/fixture/read_file?path=x", {
        headers: { authorization: `Bearer ${key}` },
      })));
      expect(foreign.status).toBe(403);
    })),
  );

  it.effect("keeps per-consumer credentials scoped to the key subject", () =>
    Effect.gen(function* () {
      const server = { slug: "fixture", target: { url: "http://upstream.test" }, snapshotDigest: "sha256:test", credentialMode: "per-consumer" as const };
      const project: Project = { id: "project-1", orgId: "org-1", slug: "demo", publicDocs: false, servers: [server] };
      const memory = makeMemoryPorts({
        projects: [project],
        keys: [],
        credentials: {
          "project-1/fixture": { authorization: "Bearer shared" },
          "project-1/fixture/alice": { authorization: "Bearer alice" },
        },
      });
      yield* Effect.gen(function* () {
        const credentials = yield* CredentialResolver;
        const principal = { keyId: "key", orgId: "org-1", projectId: project.id, subject: "alice" };
        expect(yield* credentials.headersFor(project, server, principal)).toEqual({ authorization: "Bearer alice" });
        const anonymous = yield* Effect.flip(credentials.headersFor(project, server, { keyId: "key", orgId: "org-1", projectId: project.id }));
        expect(anonymous.connectUrl).toBe("/connect/demo/fixture");
      }).pipe(Effect.provide(memory.layer));
    }),
  );

  it.effect("serves openapi.json with the request origin and Scalar docs without a key for public docs", () =>
    Effect.scoped(Effect.gen(function* () {
      const rig = yield* makeRig(fixtureSpecs.modern);
      const openapi = yield* Effect.promise(() => rig.app.handler(new Request("http://demo.example.com/openapi.json")));
      expect(openapi.status).toBe(200);
      const artifact = yield* Effect.promise(() => json(openapi));
      expect(artifact.servers).toEqual([{ url: "http://demo.example.com" }]);
      expect(artifact.paths).toHaveProperty(["/v1/fixture/read_file"]);
      const docs = yield* Effect.promise(() => rig.app.handler(new Request("http://demo.example.com/p/demo/docs")));
      expect(docs.status).toBe(200);
      const html = yield* Effect.promise(() => docs.text());
      expect(html).toContain("@scalar/api-reference@1.86.0");
      expect(html).toContain("./openapi.json");
    })),
  );
});
