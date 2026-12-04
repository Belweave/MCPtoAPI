/** Effect CLI command tree. Public output is either stable JSON (`--json`) or concise human text. */
import { createGateway } from "@mcptoapi/sdk";
import { McpUpstreamStdioLive, McpUpstream } from "@mcptoapi/connector";
import { decodeServerSnapshot, httpSemantics } from "@mcptoapi/ir";
import { compileTsClient } from "@mcptoapi/surface-ts";
import { NodeServices } from "@effect/platform-node";
import { Clock, Console, DateTime, Effect, FileSystem, Layer, Option } from "effect";
import { Digest } from "effect/crypto";
import { Argument, Command, Flag } from "effect/cli";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { deleteAuth, fail, readAuth, readDeployment, requireAuth, writeAuth, writeDeployment } from "./config.ts";
import { formPost, httpJson } from "./http.ts";

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const asArray = (value: unknown): ReadonlyArray<unknown> => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === "string" ? value : undefined;

const packageVersion = () => {
  const manifest = asRecord(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")));
  return typeof manifest.version === "string" ? manifest.version : "0.0.0";
};

const normalizeServer = (value: string) => value.replace(/\/+$/u, "");
const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const isLoopbackHost = (host: string) => loopbackHosts.has(host.toLowerCase()) || /^127\.\d+\.\d+\.\d+$/u.test(host);
/** The CLI sends device codes, access tokens and API keys to this server, so plain http is only allowed on loopback. */
const defaultServer = (option: Option.Option<string>) =>
  Effect.gen(function* () {
    const raw = normalizeServer(Option.getOrElse(option, () => "http://localhost:3000"));
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return yield* fail(`--server must be an absolute URL, got ${raw}`);
    }
    if (url.username !== "" || url.password !== "") return yield* fail("--server must not embed credentials");
    if (url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname))) return raw;
    return yield* fail(`--server must use https unless it is on this machine (got ${raw})`);
  });

const emit = (json: boolean, data: unknown, human: string) =>
  json ? Console.log(JSON.stringify(data, null, 2)) : Console.log(human);

const parseJsonObject = (raw: string, what: string) =>
  Effect.try({
    try: () => {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("not an object");
      return value as Record<string, unknown>;
    },
    catch: () => fail(`${what} must be a JSON object`),
  });

const management = (
  serverUrl: string,
  token: string,
  method: string,
  path: string,
  body?: unknown,
) => httpJson(method, `${serverUrl}/api${path}`, { bearer: token, ...(body === undefined ? {} : { body }) });

const slugOf = (name: unknown) => {
  const slug = (typeof name === "string" ? name : "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 40)
    .replace(/-+$/u, "");
  return slug.length > 0 ? slug : "server";
};

const cli = Command.make("mcptoapi").pipe(
  Command.withSharedFlags({
    json: Flag.Boolean("json").pipe(Flag.withDescription("Print machine-readable JSON"), Flag.withDefault(false)),
    server: Flag.String("server").pipe(Flag.withDescription("MCPtoAPI control server URL"), Flag.optional),
  }),
  Command.withDescription("Compile MCP servers into REST APIs"),
);

const serve = Command.make(
  "serve",
  {
    url: Argument.String("url").pipe(Argument.withDescription("Streamable HTTP or SSE MCP server URL")),
    port: Flag.Int("port").pipe(Flag.withDescription("Loopback port; 0 chooses a free port"), Flag.withDefault(0)),
    host: Flag.String("host").pipe(Flag.withDescription("Loopback host"), Flag.withDefault("127.0.0.1")),
  },
  Effect.fn(function* ({ host, port, url }) {
    const root = yield* cli;
    // The local gateway answers without a key, so it must never listen beyond this machine.
    if (!isLoopbackHost(host)) return yield* fail(`--host must be a loopback address (got ${host})`);
    const app = createGateway({ servers: [{ slug: "server", url }] });
    yield* Effect.tryPromise({
      try: () => app.ready(),
      catch: (cause) => fail(`Could not discover ${url}: ${cause instanceof Error ? cause.message : String(cause)}`),
    });
    const listening = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () => new Promise<{ readonly server: Server; readonly port: number }>((resolve, reject) => {
          const server = createServer((nodeRequest, nodeResponse) => {
            const method = nodeRequest.method ?? "GET";
            const origin = `http://${nodeRequest.headers.host ?? "localhost"}`;
            const headers = new Headers();
            for (const [name, value] of Object.entries(nodeRequest.headers)) {
              if (typeof value === "string") headers.set(name, value);
              else if (Array.isArray(value)) headers.set(name, value.join(", "));
            }
            const body = method === "GET" || method === "HEAD" ? undefined : Readable.toWeb(nodeRequest) as ReadableStream;
            const request = new Request(new URL(nodeRequest.url ?? "/", origin), {
              method,
              headers,
              ...(body === undefined ? {} : { body, duplex: "half" } as RequestInit),
            });
            void app.fetch(request).then(async (response) => {
              nodeResponse.statusCode = response.status;
              response.headers.forEach((value, name) => nodeResponse.setHeader(name, value));
              nodeResponse.end(new Uint8Array(await response.arrayBuffer()));
            }, (error: unknown) => {
              nodeResponse.statusCode = 500;
              nodeResponse.end(error instanceof Error ? error.message : String(error));
            });
          });
          server.once("error", reject);
          server.listen(port, host, () => {
            const address = server.address();
            resolve({ server, port: typeof address === "object" && address !== null ? address.port : port });
          });
        }),
        catch: (cause) => fail(`Could not listen on ${host}:${port}: ${cause instanceof Error ? cause.message : String(cause)}`),
      }),
      ({ server }) => Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))),
    );
    const baseUrl = `http://${host}:${listening.port}`;
    yield* emit(root.json, {
      baseUrl,
      openapi: `${baseUrl}/openapi.json`,
      docs: `${baseUrl}/docs`,
      apiKey: "mcptoapi-local-key",
      upstream: url,
    }, `MCPtoAPI local gateway\n  REST base URL: ${baseUrl}\n  OpenAPI:       ${baseUrl}/openapi.json\n  Docs:          ${baseUrl}/docs\n  API key:       mcptoapi-local-key\n\nPress Ctrl+C to stop.`);
    return yield* Effect.never;
  }),
).pipe(Command.withDescription("Start a local gateway for one MCP server"));

const login = Command.make(
  "login",
  {
    clientName: Flag.String("client-name").pipe(Flag.withDefault("mcptoapi-cli"), Flag.withDescription("OAuth client display name")),
  },
  Effect.fn(function* ({ clientName }) {
    const root = yield* cli;
    const serverUrl = yield* defaultServer(root.server);
    const device = yield* formPost(`${serverUrl}/oauth/device/code`, { client_name: clientName });
    if (device.status !== 200) return yield* fail(`Device authorization failed: ${text(asRecord(device.body).error_description) ?? `HTTP ${device.status}`}`);
    const body = asRecord(device.body);
    const deviceCode = text(body.device_code);
    const userCode = text(body.user_code);
    if (deviceCode === undefined || userCode === undefined) return yield* fail("The authorization server returned an incomplete device response");
    const verification = text(body.verification_uri_complete) ?? text(body.verification_uri) ?? "/device";
    const verificationUrl = new URL(verification, serverUrl).toString();
    yield* emit(root.json, {
      status: "pending",
      userCode,
      verificationUrl,
      expiresIn: body.expires_in,
    }, `Open ${verificationUrl}\nEnter code ${userCode}, then approve the device. Waiting…`);
    const poll = Effect.gen(function* (): Effect.fn.Return<Record<string, unknown>, ReturnType<typeof fail>, never> {
      const token = yield* formPost(`${serverUrl}/oauth/token`, {
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: deviceCode,
      });
      const tokenBody = asRecord(token.body);
      if (token.status === 200 && typeof tokenBody.access_token === "string") return tokenBody;
      const error = text(tokenBody.error);
      if (error === "authorization_pending") {
        yield* Effect.sleep("250 millis");
        return yield* poll;
      }
      if (error === "slow_down") {
        yield* Effect.sleep("500 millis");
        return yield* poll;
      }
      return yield* fail(`Login failed: ${text(tokenBody.error_description) ?? error ?? `HTTP ${token.status}`}`);
    });
    const token = yield* poll;
    const accessToken = token.access_token as string;
    yield* writeAuth({ serverUrl, accessToken, obtainedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)) });
    yield* emit(root.json, { status: "authenticated", serverUrl }, `Logged in to ${serverUrl}. Token stored in ${process.env.MCPTOAPI_CONFIG_HOME ?? "~/.config/mcptoapi"} with mode 0600.`);
  }),
).pipe(Command.withDescription("Log in with the RFC 8628 device-code flow"));

const logout = Command.make(
  "logout",
  {},
  Effect.fn(function* () {
    const root = yield* cli;
    const auth = yield* readAuth;
    if (Option.isNone(auth)) {
      return yield* emit(root.json, { status: "logged-out" }, "Not logged in.");
    }
    const revoked = yield* formPost(`${auth.value.serverUrl}/oauth/revoke`, { token: auth.value.accessToken });
    if (revoked.status !== 200) return yield* fail(`Could not revoke the token at ${auth.value.serverUrl}: HTTP ${revoked.status}`);
    yield* deleteAuth;
    yield* emit(root.json, { status: "logged-out", serverUrl: auth.value.serverUrl }, `Logged out of ${auth.value.serverUrl}. The token is revoked.`);
  }),
).pipe(Command.withDescription("Revoke the stored token and forget it"));

const deploy = Command.make(
  "deploy",
  {
    url: Argument.String("url").pipe(Argument.withDescription("MCP server URL")),
    org: Flag.String("org").pipe(Flag.withDefault("local"), Flag.withDescription("Organization slug")),
    project: Flag.String("project").pipe(Flag.withDefault("api"), Flag.withDescription("Project slug")),
    name: Flag.String("name").pipe(Flag.optional, Flag.withDescription("Display name")),
  },
  Effect.fn(function* ({ name, org: orgSlug, project: projectSlug, url }) {
    const root = yield* cli;
    const serverUrl = yield* defaultServer(root.server);
    const auth = yield* requireAuth(serverUrl);
    const upstream = yield* McpUpstream;
    const snapshot = yield* upstream.discover({ url }).pipe(
      Effect.mapError((error) => fail(`Could not discover ${url}: ${error.message}`)),
    );
    const orgs = asArray(yield* management(serverUrl, auth.accessToken, "GET", "/orgs"));
    let org = orgs.map(asRecord).find((row) => row.slug === orgSlug);
    if (org === undefined) {
      org = asRecord(yield* management(serverUrl, auth.accessToken, "POST", "/orgs", { slug: orgSlug, name: Option.getOrElse(name, () => "Local") }));
    }
    const orgId = text(org.id);
    if (orgId === undefined) return yield* fail("The control plane returned an organization without an id");
    const projects = asArray(yield* management(serverUrl, auth.accessToken, "GET", `/orgs/${orgId}/projects`));
    let project = projects.map(asRecord).find((row) => row.slug === projectSlug);
    if (project === undefined) {
      project = asRecord(yield* management(serverUrl, auth.accessToken, "POST", `/orgs/${orgId}/projects`, {
        slug: projectSlug,
        publicSlug: projectSlug,
        name: Option.getOrElse(name, () => "MCPtoAPI"),
        publicDocs: true,
      }));
    }
    const projectId = text(project.id);
    const publicSlug = text(project.publicSlug);
    if (projectId === undefined || publicSlug === undefined) return yield* fail("The control plane returned a project without ids");
    const snapshotRef = asRecord(yield* management(serverUrl, auth.accessToken, "POST", `/orgs/${orgId}/snapshots`, snapshot));
    const digest = text(snapshotRef.digest);
    if (digest === undefined) return yield* fail("The control plane did not return a snapshot digest");
    const serverSlug = slugOf(snapshot.server.name);
    const servers = asArray(yield* management(serverUrl, auth.accessToken, "GET", `/orgs/${orgId}/projects/${projectId}/servers`));
    const existing = servers.map(asRecord).find((row) => row.slug === serverSlug);
    const serverPayload = { url, snapshotDigest: digest, credentialMode: "none" };
    if (existing === undefined) {
      yield* management(serverUrl, auth.accessToken, "POST", `/orgs/${orgId}/projects/${projectId}/servers`, { slug: serverSlug, ...serverPayload });
    } else {
      yield* management(serverUrl, auth.accessToken, "PATCH", `/orgs/${orgId}/projects/${projectId}/servers/${serverSlug}`, serverPayload);
    }
    const key = asRecord(yield* management(serverUrl, auth.accessToken, "POST", `/orgs/${orgId}/projects/${projectId}/keys`, { name: "mcptoapi deploy" }));
    const apiKey = text(key.token);
    if (apiKey === undefined) return yield* fail("The control plane did not return an API key");
    const baseUrl = `${serverUrl}/p/${publicSlug}`;
    const deployment = {
      serverUrl,
      orgId,
      orgSlug,
      projectId,
      projectSlug,
      projectPublicSlug: publicSlug,
      serverSlug,
      upstreamUrl: url,
      snapshotDigest: digest,
      apiKey,
      baseUrl,
    };
    yield* writeDeployment(deployment);
    yield* emit(root.json, {
      ...deployment,
      apiKey: undefined,
      openapi: `${baseUrl}/openapi.json`,
    }, `Deployed ${url}\n  REST base URL: ${baseUrl}\n  OpenAPI:       ${baseUrl}/openapi.json\n  API key:       ${apiKey}\n\nSaved as the default deployment.`);
  }, Effect.provide(McpUpstreamStdioLive)),
).pipe(Command.withDescription("Discover an MCP server and deploy it to the control plane"));

const deploymentOrFail = Effect.gen(function* () {
  const deployment = yield* readDeployment;
  if (Option.isNone(deployment)) return yield* fail("No default deployment. Run mcptoapi deploy first (or pass explicit flags where supported).");
  return deployment.value;
});

const call = Command.make(
  "call",
  {
    server: Argument.String("server").pipe(Argument.withDescription("Deployed server slug")),
    tool: Argument.String("tool").pipe(Argument.withDescription("Tool name")),
    input: Flag.String("input").pipe(Flag.withDefault("{}"), Flag.withDescription("JSON input object")),
    apiKey: Flag.String("api-key").pipe(Flag.optional, Flag.withDescription("Gateway API key override")),
    baseUrl: Flag.String("base-url").pipe(Flag.optional, Flag.withDescription("Gateway base URL override")),
  },
  Effect.fn(function* ({ apiKey, baseUrl, input, server, tool }) {
    const root = yield* cli;
    const deployment = yield* deploymentOrFail;
    const inputObject = yield* parseJsonObject(input, "--input");
    const auth = yield* requireAuth(deployment.serverUrl);
    const snapshotValue = yield* management(
      deployment.serverUrl,
      auth.accessToken,
      "GET",
      `/orgs/${deployment.orgId}/snapshots/${encodeURIComponent(deployment.snapshotDigest)}`,
    );
    const snapshot = yield* decodeServerSnapshot(snapshotValue).pipe(Effect.mapError((error) => fail(`Stored snapshot is invalid: ${error.message}`)));
    const toolIr = snapshot.tools.find((candidate) => candidate.name === tool);
    if (toolIr === undefined) return yield* fail(`Tool ${tool} is not in the deployed snapshot`);
    const method = httpSemantics(toolIr.annotations).method;
    const base = normalizeServer(Option.getOrElse(baseUrl, () => deployment.baseUrl));
    const path = `${base}/v1/${encodeURIComponent(server)}/${encodeURIComponent(tool)}`;
    const key = Option.getOrElse(apiKey, () => deployment.apiKey);
    const result = method === "GET"
      ? yield* httpJson("GET", `${path}?input=${encodeURIComponent(JSON.stringify(inputObject))}`, { bearer: key })
      : yield* httpJson(method, path, { bearer: key, body: inputObject });
    yield* emit(root.json, result, JSON.stringify(result, null, 2));
  }),
).pipe(Command.withDescription("Call a deployed tool"));

const eventsTail = Command.make(
  "tail",
  {
    input: Flag.String("input").pipe(Flag.withDefault("{}"), Flag.withDescription("JSON event filter/input object")),
    url: Flag.String("url").pipe(Flag.optional, Flag.withDescription("Upstream MCP URL override")),
    once: Flag.Boolean("once").pipe(Flag.withDefault(false), Flag.withDescription("Print the first poll result and exit")),
  },
  Effect.fn(function* ({ input, once, url }) {
    const root = yield* cli;
    const deployment = yield* deploymentOrFail;
    const targetUrl = Option.getOrElse(url, () => deployment.upstreamUrl);
    const args = yield* parseJsonObject(input, "--input");
    const upstream = yield* McpUpstream;
    const loop = Effect.fnUntraced(function* (cursor: string | null): Effect.fn.Return<void, ReturnType<typeof fail>, never> {
      const result = yield* upstream.pollEvents({ url: targetUrl }, cursor, args).pipe(
        Effect.mapError((error) => fail(`Could not poll events from ${targetUrl}: ${error.message}`)),
      );
      const events = asArray(result.events);
      for (const event of events) {
        yield* emit(root.json, event, JSON.stringify(event));
      }
      if (events.length === 0) yield* emit(root.json, result, JSON.stringify(result));
      if (once) return;
      const nextCursor = typeof result.cursor === "string" ? result.cursor : cursor;
      const waitMs = typeof result.nextPollMs === "number" && result.nextPollMs >= 0 ? Math.min(result.nextPollMs, 1000) : 1000;
      yield* Effect.sleep(`${waitMs} millis`);
      return yield* loop(nextCursor);
    });
    yield* loop(null);
  }, Effect.provide(McpUpstreamStdioLive)),
).pipe(Command.withDescription("Tail poll-delivered MCP events"));

const events = Command.make("events").pipe(
  Command.withSubcommands([eventsTail]),
  Command.withDescription("Inspect deployed server events"),
);

const genTs = Command.make(
  "ts",
  {
    snapshot: Flag.String("snapshot").pipe(Flag.optional, Flag.withDescription("Read an IR snapshot JSON file instead of the default deployment")),
    out: Flag.String("out").pipe(Flag.optional, Flag.withDescription("Write the client to this file instead of stdout")),
  },
  Effect.fn(function* ({ out, snapshot }) {
    const root = yield* cli;
    let ir;
    let serverSlug = "server";
    if (Option.isSome(snapshot)) {
      const fs = yield* FileSystem.FileSystem;
      const raw = yield* fs.readFileString(snapshot.value).pipe(Effect.orDie);
      ir = yield* decodeServerSnapshot(JSON.parse(raw)).pipe(Effect.mapError((error) => fail(`Snapshot is invalid: ${error.message}`)));
      serverSlug = slugOf(ir.server.name);
    } else {
      const deployment = yield* deploymentOrFail;
      const auth = yield* requireAuth(deployment.serverUrl);
      const value = yield* management(
        deployment.serverUrl,
        auth.accessToken,
        "GET",
        `/orgs/${deployment.orgId}/snapshots/${encodeURIComponent(deployment.snapshotDigest)}`,
      );
      ir = yield* decodeServerSnapshot(value).pipe(Effect.mapError((error) => fail(`Stored snapshot is invalid: ${error.message}`)));
      serverSlug = deployment.serverSlug;
    }
    const compiled = yield* compileTsClient({ servers: [{ slug: serverSlug, snapshot: ir }] }).pipe(
      Effect.provide(Digest.layerWebCrypto),
      Effect.mapError((error) => fail(error.message)),
    );
    if (Option.isSome(out)) {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(out.value, compiled.artifact).pipe(Effect.orDie);
      yield* emit(root.json, { out: out.value, bytes: compiled.artifact.length }, `Wrote ${out.value}`);
    } else {
      yield* Console.log(compiled.artifact);
    }
  }),
).pipe(Command.withDescription("Generate a dependency-free typed TypeScript client"));

const gen = Command.make("gen").pipe(
  Command.withSubcommands([genTs]),
  Command.withDescription("Generate clients and agent artifacts"),
);

export const mcptoapi = cli.pipe(
  Command.withSubcommands([serve, login, logout, deploy, call, events, gen]),
);

const commandNames = new Set(["serve", "login", "logout", "deploy", "call", "events", "gen", "help", "--help", "-h", "--version"]);

/** npm's advertised shorthand `npx mcptoapi <url>` is sugar for `mcptoapi serve <url>`. `call --json` remains the
 * input flag required by the documented interface; use `--input` when machine output is also needed. */
export const normalizeArgv = (argv: ReadonlyArray<string>): ReadonlyArray<string> => {
  const first = argv[0];
  if (first !== undefined && !commandNames.has(first) && /^https?:\/\//u.test(first)) return ["serve", ...argv];
  if (argv[0] === "call") {
    const copy = [...argv];
    for (let index = 3; index < copy.length; index++) {
      if (copy[index] === "--json" && index + 1 < copy.length && !copy[index + 1]!.startsWith("-")) {
        copy[index] = "--input";
      }
    }
    return copy;
  }
  return argv;
};

export const runCli = (argv: ReadonlyArray<string>) =>
  Command.runWith(mcptoapi, { version: packageVersion() })(normalizeArgv(argv)).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(NodeServices.layer, McpUpstreamStdioLive)),
  );
