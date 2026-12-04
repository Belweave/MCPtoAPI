import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { decodeServerSnapshot, facetsOf } from "@mcptoapi/ir";
import {
  expectedSnapshot,
  fixtureEvents,
  fixturePrompts,
  fixtureResources,
  fixtureResourceTemplates,
  fixtureSpecs,
  fixtureTools,
  isLoopbackHost,
  noNetworkGuard,
  normalizeTranscriptMessage,
  replayTranscript,
  startFixture,
  startOAuthFixture,
} from "@mcptoapi/testing";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { createHash } from "node:crypto";
import net from "node:net";

const probeFetch = (url: string) => fetch(url).then(() => "unexpected", (error: unknown) => String(error));
const probeNetConnect = (host: string) => {
  try {
    net.connect(80, host);
    return "unexpected";
  } catch (error) {
    return String(error);
  }
};



const fetchResponse = (input: string, init?: RequestInit) => fetch(input, init);
const postForm = (url: string, form: Record<string, string>) =>
  fetchResponse(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });

const obj = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;
const arr = (value: unknown): unknown[] => value as unknown[];

const modernMeta = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "fixture-zoo-test", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {
    elicitation: { form: {} },
    extensions: { "io.modelcontextprotocol/tasks": {} },
  },
};

const modernCall = async (
  url: string,
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) => {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": method,
      ...(typeof params.uri === "string" ? { "Mcp-Name": params.uri } : {}),
      ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: { ...params, _meta: { ...obj(params._meta), ...modernMeta } },
    }),
  });
  expect(response.status).toBe(200);
  return obj(await response.json());
};

const collectModernList = async (url: string, method: string, key: string) => {
  const values: unknown[] = [];
  let cursor: string | undefined;
  do {
    const response = obj((await modernCall(url, method, cursor === undefined ? {} : { cursor })).result);
    values.push(...arr(response[key]));
    cursor = typeof response.nextCursor === "string" ? response.nextCursor : undefined;
  } while (cursor !== undefined);
  return values;
};

describe("fixture zoo", () => {
  it.effect("2026 fixture advertises the exact snapshot and facets", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const discovery = obj((yield* Effect.promise(() => modernCall(fixture.url, "server/discover"))).result);
      const expected = expectedSnapshot(fixtureSpecs.modern);
      expect(discovery.supportedVersions).toEqual(["2026-07-28"]);
      expect(discovery.capabilities).toEqual(expected.capabilities);
      expect(discovery.instructions).toBe(expected.server.instructions);
      expect(obj(obj(discovery._meta)["io.modelcontextprotocol/serverInfo"])).toEqual({
        name: expected.server.name,
        version: expected.server.version,
      });
      expect(yield* Effect.promise(() => collectModernList(fixture.url, "tools/list", "tools"))).toEqual([...fixtureTools]);
      expect(yield* Effect.promise(() => collectModernList(fixture.url, "resources/list", "resources"))).toEqual([...fixtureResources]);
      const templates = obj((yield* Effect.promise(() => modernCall(fixture.url, "resources/templates/list"))).result);
      expect(templates.resourceTemplates).toEqual([...fixtureResourceTemplates]);
      const prompts = obj((yield* Effect.promise(() => modernCall(fixture.url, "prompts/list"))).result);
      expect(prompts.prompts).toEqual([...fixturePrompts]);
      const events = obj((yield* Effect.promise(() => modernCall(fixture.url, "events/list"))).result);
      expect(events.events).toEqual([...fixtureEvents]);
      const decoded = yield* decodeServerSnapshot(expected);
      expect([...facetsOf(decoded)].sort()).toEqual(
        ["annotations", "completions", "interactions", "prompts", "resourceTemplates", "resources", "structuredOutput", "tools", "ui", "skills", "events", "tasks"].sort(),
      );
    })),
  );

  it.effect("2026 fixture serves content, prompts, completion, isError and cacheable results", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const read = obj((yield* Effect.promise(() =>
        modernCall(fixture.url, "tools/call", { name: "read_file", arguments: { path: "a.txt" } }, { "Mcp-Name": "read_file" }),
      )).result);
      expect(obj(read.structuredContent)).toEqual({ path: "a.txt", text: "fixture contents for a.txt" });
      const bad = obj((yield* Effect.promise(() =>
        modernCall(fixture.url, "tools/call", { name: "write_file", arguments: { path: "bad", text: "x" } }, { "Mcp-Name": "write_file" }),
      )).result);
      expect(bad.isError).toBe(true);
      const media = obj((yield* Effect.promise(() =>
        modernCall(fixture.url, "tools/call", { name: "media_bundle", arguments: {} }, { "Mcp-Name": "media_bundle" }),
      )).result);
      expect(arr(media.content).map((item) => obj(item).type)).toEqual(["image", "audio"]);
      const resource = obj((yield* Effect.promise(() => modernCall(fixture.url, "resources/read", { uri: "fixture://notes/welcome" }))).result);
      expect(resource.ttlMs).toBe(300_000);
      expect(resource.cacheScope).toBe("public");
      expect(arr(resource.contents).length).toBe(1);
      const prompt = obj((yield* Effect.promise(() => modernCall(fixture.url, "prompts/get", { name: "review_diff", arguments: { diff: "+x" } }))).result);
      expect(arr(prompt.messages).length).toBe(1);
      const completion = obj((yield* Effect.promise(() =>
        modernCall(fixture.url, "completion/complete", {
          ref: { type: "ref/prompt", name: "review_diff" },
          argument: { name: "diff", value: "fixture-" },
        }),
      )).result);
      expect(obj(completion.completion).values).toEqual(["fixture-review", "fixture-file"]);
    })),
  );

  it.effect("2026 fixture returns MRTR input_required and accepts inputResponses on retry", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const call = (inputResponses?: unknown) => Effect.promise(() =>
        modernCall(fixture.url, "tools/call", {
          name: "confirm_action",
          arguments: { action: "deploy" },
          ...(inputResponses === undefined ? {} : { inputResponses, requestState: "fixture-state-1" }),
        }, { "Mcp-Name": "confirm_action" }),
      );
      const first = obj((yield* call()).result);
      expect(first.resultType).toBe("input_required");
      expect(obj(obj(first.inputRequests).confirm).method).toBe("elicitation/create");
      const second = obj((yield* call({ confirm: { action: "accept", content: { confirm: true } } })).result);
      expect(obj(arr(second.content)[0]).text).toBe("confirmed deploy");
    })),
  );

  it.effect("2026 fixture exposes ui, skills, events and tasks extensions", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.modern);
      const ui = obj((yield* Effect.promise(() => modernCall(fixture.url, "resources/read", { uri: "ui://fixture/report" }))).result);
      expect(obj(arr(ui.contents)[0]).mimeType).toBe("text/html;profile=mcp-app");
      const skills = obj((yield* Effect.promise(() => modernCall(fixture.url, "skills/list"))).result);
      expect(obj(arr(skills.skills)[0]).uri).toBe("skill://fixture-review/SKILL.md");
      const directory = obj((yield* Effect.promise(() => modernCall(fixture.url, "resources/directory/read", { uri: "skill://fixture-review" }))).result);
      expect(arr(directory.resources).length).toBe(2);
      const poll = obj((yield* Effect.promise(() => modernCall(fixture.url, "events/poll", { arguments: { topic: "fixture" } }))).result);
      expect(obj(arr(poll.events)[0]).name).toBe("fixture.tick");
      const subscribe = obj((yield* Effect.promise(() => modernCall(fixture.url, "events/subscribe", { callbackUrl: "https://client.example/hook" }))).result);
      expect(subscribe.subscriptionId).toBe("fixture-subscription-1");
      const created = obj((yield* Effect.promise(() =>
        modernCall(fixture.url, "tools/call", { name: "long_running", arguments: {} }, { "Mcp-Name": "long_running" }),
      )).result);
      expect(created.resultType).toBe("task");
      const taskId = obj(created.task).taskId;
      const task = obj((yield* Effect.promise(() => modernCall(fixture.url, "tasks/get", { taskId }))).result);
      expect(obj(task.task).status).toBe("completed");
    })),
  );

  it.effect("2025 fixture keeps streamable sessions and performs server-initiated elicitation", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.legacy2025);
      const transport = new StreamableHTTPClientTransport(new URL(fixture.url));
      const client = new Client(
        { name: "fixture-zoo-test", version: "1.0.0" },
        { capabilities: { elicitation: { form: {} } } },
      );
      client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { confirm: true } }));
      yield* Effect.promise(() => client.connect(transport));
      expect(transport.sessionId).toMatch(/^fixture-session-/u);
      expect(client.getServerVersion()).toEqual({ name: "fixture-2025-11-25", version: "1.0.0" });
      const expected = expectedSnapshot(fixtureSpecs.legacy2025);
      expect(client.getServerCapabilities()).toEqual(expected.capabilities);
      const decoded = yield* decodeServerSnapshot(expected);
      expect([...facetsOf(decoded)].sort()).toEqual(
        ["annotations", "completions", "interactions", "prompts", "resourceTemplates", "resources", "structuredOutput", "tools"].sort(),
      );
      const result = yield* Effect.promise(() => client.callTool({ name: "confirm_action", arguments: { action: "deploy" } }));
      expect(obj(arr(result.content)[0]).text).toBe("confirmed deploy");
      yield* Effect.promise(() => client.close());
    })),
  );

  it.effect("2024 fixture speaks HTTP+SSE and pins the 2024-11-05 protocol revision", () =>
    Effect.scoped(Effect.gen(function* () {
      const fixture = yield* startFixture(fixtureSpecs.sse2024);
      const transport = new SSEClientTransport(new URL(fixture.url));
      const client = new Client({ name: "fixture-zoo-test", version: "1.0.0" }, { capabilities: {} });
      yield* Effect.promise(() => client.connect(transport));
      expect(client.getServerVersion()).toEqual({ name: "fixture-2024-11-05", version: "1.0.0" });
      const expected = expectedSnapshot(fixtureSpecs.sse2024);
      expect(client.getServerCapabilities()).toEqual(expected.capabilities);
      const decoded = yield* decodeServerSnapshot(expected);
      expect([...facetsOf(decoded)].sort()).toEqual(
        ["annotations", "completions", "interactions", "prompts", "resourceTemplates", "resources", "structuredOutput", "tools"].sort(),
      );
      const tools = yield* Effect.promise(() => client.listTools());
      expect(tools.tools.length).toBe(3);
      expect(tools.nextCursor).toBe("tools:3");
      const entries = yield* fixture.transcript.entries;
      const initializeOut = entries.find((entry) => {
        const result = obj(entry.message).result;
        return entry.direction === "out" && result !== null && typeof result === "object" && "protocolVersion" in obj(result);
      });
      expect(obj(obj(initializeOut?.message).result).protocolVersion).toBe("2024-11-05");
      yield* Effect.promise(() => client.close());
    })),
  );

  it.effect("transcript entries normalize volatile ids and timestamps and replay through loopback", () =>
    Effect.scoped(Effect.gen(function* () {
      const normalized = normalizeTranscriptMessage({
        jsonrpc: "2.0",
        id: "volatile",
        result: { createdAt: "2026-03-02T01:02:03.000Z" },
      }) as Record<string, unknown>;
      expect(normalized.id).toBe("rpc-1");
      expect(obj(normalized.result).createdAt).toBe("1970-01-01T00:00:00.000Z");
      const fixture = yield* startFixture(fixtureSpecs.modern);
      yield* Effect.promise(() => modernCall(fixture.url, "prompts/list"));
      const transcript = yield* fixture.transcript.entries;
      const replayed = yield* replayTranscript(transcript, (message) =>
        Effect.promise(async () => {
          const request = obj(message);
          const response = await modernCall(fixture.url, String(request.method), obj(request.params));
          return response;
        }),
      );
      const entries = yield* replayed.entries;
      expect(entries.some((entry) => entry.direction === "out" && obj(entry.message).result !== undefined)).toBe(true);
    })),
  );

  it.effect("OAuth fixture serves CIMD and DCR, issues with RFC 9207 iss, and refreshes", () =>
    Effect.scoped(Effect.gen(function* () {
      const as = yield* startOAuthFixture();
      const metadata = obj(yield* Effect.promise(() => fetchResponse(`${as.url}/.well-known/oauth-authorization-server`).then((r) => r.json())));
      expect(metadata.issuer).toBe(as.url);
      expect(metadata.code_challenge_methods_supported).toEqual(["S256"]);

      const redirectUri = "http://127.0.0.1/callback";
      yield* as.registerCimdClient("/clients/review-app", { redirectUris: [redirectUri], client_name: "Review app" });
      const clientId = `${as.url}/clients/review-app`;
      const document = obj(yield* Effect.promise(() => fetchResponse(clientId).then((r) => r.json())));
      expect(document.client_id).toBe(clientId);
      expect(document.client_name).toBe("Review app");

      const verifier = "fixture-verifier-0123456789-0123456789-0123456789";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const authorize = new URL(`${as.url}/authorize`);
      authorize.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        state: "state-1",
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: "fixture.read",
        resource: "http://127.0.0.1/resource",
      }).toString();
      const redirect = yield* Effect.promise(() => fetchResponse(authorize.toString(), { redirect: "manual" }));
      expect(redirect.status).toBe(302);
      const location = new URL(redirect.headers.get("location") ?? "");
      expect(location.searchParams.get("state")).toBe("state-1");
      expect(location.searchParams.get("iss")).toBe(as.url);
      const code = location.searchParams.get("code") ?? "";
      expect(code).toMatch(/^fixture-code-/u);

      const tokenResponse = yield* Effect.promise(() => postForm(`${as.url}/token`, {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      }).then((r) => r.json()));
      expect(tokenResponse.token_type).toBe("Bearer");
      expect(tokenResponse.scope).toBe("fixture.read");
      expect(String(tokenResponse.refresh_token)).toMatch(/^fixture-refresh-/u);
      const refreshResponse = obj(yield* Effect.promise(() => postForm(`${as.url}/token`, {
        grant_type: "refresh_token",
        refresh_token: String(tokenResponse.refresh_token),
        client_id: clientId,
      }).then((r) => r.json())));
      expect(refreshResponse.token_type).toBe("Bearer");

      const dcr = obj(yield* Effect.promise(() => fetchResponse(`${as.url}/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: [redirectUri], client_name: "DCR client" }),
      }).then((r) => r.json())));
      expect(String(dcr.client_id)).toMatch(/^fixture-dcr-/u);
      expect(dcr.redirect_uris).toEqual([redirectUri]);
    })),
  );

  it.effect("no-network guard blocks a named non-loopback host and restores fetch", () =>
    Effect.gen(function* () {
      expect(isLoopbackHost("127.0.0.1")).toBe(true);
      expect(isLoopbackHost("localhost")).toBe(true);
      expect(isLoopbackHost("::1")).toBe(true);
      expect(isLoopbackHost("169.254.169.254")).toBe(false);
      const original = globalThis.fetch;
      const failure = yield* Effect.scoped(Effect.gen(function* () {
        yield* noNetworkGuard;
        expect(globalThis.fetch).not.toBe(original);
        const fetchFailure = yield* Effect.promise(() => probeFetch("http://169.254.169.254/latest"));
        const socketFailure = probeNetConnect("169.254.169.254");
        return `${fetchFailure}\n${socketFailure}`;
      }));
      expect(failure).toContain("169.254.169.254");
      expect(globalThis.fetch).toBe(original);
    }),
  );
});
