import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const testDirectory = fileURLToPath(new URL(".", import.meta.url));
const serverEntry = join(testDirectory, "../src/main.ts");
const httpFixture = join(testDirectory, "fixtures/http-fixture.mjs");
const stdioFixture = join(testDirectory, "fixtures/stdio-echo.mjs");
const adminToken = "test-static-admin-token";
const rootKey = Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString("base64url");

interface StartedChild {
  readonly child: ChildProcess;
  output: string;
}

const startChild = (command: readonly string[], env?: NodeJS.ProcessEnv): StartedChild => {
  const child = spawn(command[0]!, command.slice(1), {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const started: StartedChild = { child, output: "" };
  child.stdout?.on("data", (chunk: Buffer) => {
    started.output += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    started.output += chunk.toString();
  });
  return started;
};

const waitForOutput = (started: StartedChild, pattern: RegExp, label: string) =>
  new Promise<RegExpMatchArray>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`${label} did not start. Output:\n${started.output}`));
    }, 10_000);
    let settled = false;
    const finish = (error?: Error, match?: RegExpMatchArray) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error !== undefined) reject(error);
      else resolve(match!);
    };
    const check = () => {
      const match = pattern.exec(started.output);
      if (match !== null) finish(undefined, match);
    };
    const onData = () => check();
    started.child.stdout?.on("data", onData);
    started.child.stderr?.on("data", onData);
    started.child.once("exit", (code, signal) => {
      finish(new Error(`${label} exited before readiness (code ${String(code)}, signal ${String(signal)}). Output:\n${started.output}`));
    });
    check();
  });

const stopChild = async (started: StartedChild) => {
  if (started.child.exitCode !== null || started.child.killed) return;
  const exited = new Promise<void>((resolve) => started.child.once("exit", () => resolve()));
  started.child.kill("SIGTERM");
  await Promise.race([
    exited,
    new Promise<void>((resolve) => setTimeout(() => {
      if (started.child.exitCode === null) started.child.kill("SIGKILL");
      resolve();
    }, 2_000)),
  ]);
};

const jsonRequest = async (url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  const text = await response.text();
  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { response, body };
};

const objectOf = (value: unknown) => typeof value === "object" && value !== null ? value as Record<string, unknown> : {};

describe("self-host server", () => {
  let fixture: StartedChild;
  let server: StartedChild;
  let fixtureUrl: string;
  let serverUrl: string;
  let temporaryDirectory: string;

  beforeAll(async () => {
    fixture = startChild([process.execPath, httpFixture]);
    const fixtureMatch = await waitForOutput(fixture, /\{"url":"([^"]+)"\}/u, "HTTP fixture");
    fixtureUrl = fixtureMatch[1]!;

    temporaryDirectory = mkdtempSync(join(tmpdir(), "mcptoapi-server-test-"));
    server = startChild([process.execPath, serverEntry], {
      HOST: "127.0.0.1",
      PORT: "0",
      MCPTOAPI_ROOT_KEY: rootKey,
      MCPTOAPI_ADMIN_TOKEN: adminToken,
      MCPTOAPI_SQLITE: join(temporaryDirectory, "server.sqlite"),
    });
    const serverMatch = await waitForOutput(server, /Listening on (http:\/\/\S+)/u, "self-host server");
    serverUrl = serverMatch[1]!;
  }, 20_000);

  afterAll(async () => {
    if (server !== undefined) await stopChild(server);
    if (fixture !== undefined) await stopChild(fixture);
    if (temporaryDirectory !== undefined) rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  it("serves health and browser CORS preflights", async () => {
    const health = await jsonRequest(`${serverUrl}/health`);
    expect(health.response.status).toBe(200);
    expect(objectOf(health.body)).toMatchObject({ ok: true, mode: "self-host" });

    const preflight = await fetch(`${serverUrl}/api/orgs`, {
      method: "OPTIONS",
      headers: {
        origin: "http://localhost:5173",
        "access-control-request-method": "GET",
        "access-control-request-headers": "authorization",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("turns a fixture URL into a callable API and OpenAPI document", async () => {
    const startedAt = performance.now();
    const created = await jsonRequest(`${serverUrl}/v1/try`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ url: fixtureUrl }),
    });
    expect(created.response.status).toBe(201);
    expect(created.response.headers.get("cache-control")).toBe("no-store");
    const trial = objectOf(created.body);
    expect(trial.tools).toBeGreaterThan(0);
    expect(typeof trial.apiKey).toBe("string");
    expect(typeof trial.project).toBe("string");
    expect(typeof trial.expiresAt).toBe("string");

    const openapi = await jsonRequest(String(trial.openapi));
    expect(openapi.response.status).toBe(200);
    expect(objectOf(openapi.body).openapi).toBe("3.1.0");

    const call = await jsonRequest(`${String(trial.baseUrl)}/v1/${String(trial.server)}/read_file?path=a.txt`, {
      headers: { authorization: `Bearer ${String(trial.apiKey)}` },
    });
    expect(call.response.status).toBe(200);
    expect(objectOf(call.body)).toMatchObject({ path: "a.txt", text: "fixture contents for a.txt" });

    const elapsedMs = Math.round(performance.now() - startedAt);
    console.info(`time-to-api: ${elapsedMs}ms`);
    expect(elapsedMs).toBeLessThan(3_000);
  });

  it("refuses unauthenticated try projects that would reach this host's private network", async () => {
    for (const url of [fixtureUrl, "http://169.254.169.254/latest/meta-data", "http://[::ffff:127.0.0.1]:9/mcp", "http://localhost:9/mcp", "http://10.1.2.3/mcp"]) {
      const refused = await jsonRequest(`${serverUrl}/v1/try`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      expect(refused.response.status, url).toBe(403);
      expect(objectOf(refused.body).type, url).toBe("https://mcptoapi.com/problems/private-upstream-admin-required");
    }
  });

  it("requires admin authentication before creating a stdio try project", async () => {
    const command = [process.execPath, stdioFixture];
    const unauthenticated = await jsonRequest(`${serverUrl}/v1/try`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command }),
    });
    expect(unauthenticated.response.status).toBe(401);
    expect(objectOf(unauthenticated.body).type).toBe("https://mcptoapi.com/problems/stdio-admin-required");

    const created = await jsonRequest(`${serverUrl}/v1/try`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ command }),
    });
    expect(created.response.status).toBe(201);
    const trial = objectOf(created.body);
    expect(trial.server).toBe("stdio-echo");

    const call = await jsonRequest(`${String(trial.baseUrl)}/v1/stdio-echo/echo_stdio`, {
      method: "POST",
      headers: { authorization: `Bearer ${String(trial.apiKey)}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "hello" }),
    });
    expect(call.response.status).toBe(200);
    expect(objectOf(call.body).text).toBe("stdio:hello");

    const orgs = await jsonRequest(`${serverUrl}/api/orgs`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(orgs.response.status).toBe(200);
    const org = Array.isArray(orgs.body)
      ? objectOf(orgs.body.find((row) => objectOf(row).slug === trial.project))
      : {};
    const projects = await jsonRequest(`${serverUrl}/api/orgs/${String(org.id)}/projects`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(projects.response.status).toBe(200);
    const project = Array.isArray(projects.body) ? objectOf(projects.body[0]) : {};
    const attached = await jsonRequest(`${serverUrl}/api/orgs/${String(org.id)}/projects/${String(project.id)}/servers/stdio-echo`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(attached.response.status).toBe(200);
    expect(objectOf(attached.body)).toMatchObject({ transport: "stdio", command });
  });
});

describe("self-host server without a trusted proxy", () => {
  let server: StartedChild;
  let serverUrl: string;
  let temporaryDirectory: string;

  beforeAll(async () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "mcptoapi-server-proxy-test-"));
    server = startChild([process.execPath, serverEntry], {
      HOST: "127.0.0.1",
      PORT: "0",
      MCPTOAPI_ROOT_KEY: rootKey,
      MCPTOAPI_SQLITE: join(temporaryDirectory, "server.sqlite"),
    });
    serverUrl = (await waitForOutput(server, /Listening on (http:\/\/\S+)/u, "self-host server"))[1]!;
  }, 20_000);

  afterAll(async () => {
    if (server !== undefined) await stopChild(server);
    if (temporaryDirectory !== undefined) rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  it("rate limits unauthenticated device authorization requests by connection address", async () => {
    const statuses: Array<number> = [];
    for (let index = 0; index < 11; index++) {
      const response = await fetch(`${serverUrl}/oauth/device/code`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${index}` },
        body: JSON.stringify({ client_name: "rate-test" }),
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("rate limits /v1/try by connection address, ignoring forged x-forwarded-for", async () => {
    const statuses: number[] = [];
    for (let index = 0; index < 11; index++) {
      const response = await fetch(`${serverUrl}/v1/try`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `203.0.113.${index}` },
        body: JSON.stringify({ url: "not a url" }),
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(400));
    expect(statuses[10]).toBe(429);
  });
});
