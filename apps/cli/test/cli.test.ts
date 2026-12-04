import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const testDirectory = fileURLToPath(new URL(".", import.meta.url));
const cliEntry = join(testDirectory, "../src/main.ts");
const serverEntry = join(testDirectory, "../../server/src/main.ts");
const httpFixture = join(testDirectory, "fixtures/http-fixture.mjs");
const rootKey = Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString("base64url");
const adminToken = "cli-test-admin";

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
    const timeout = setTimeout(() => reject(new Error(`${label} did not produce ${pattern}. Output:\n${started.output}`)), 10_000);
    let settled = false;
    const finish = (error?: Error, match?: RegExpMatchArray) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error === undefined) resolve(match!);
      else reject(error);
    };
    const check = () => {
      const match = pattern.exec(started.output);
      if (match !== null) finish(undefined, match);
    };
    started.child.stdout?.on("data", check);
    started.child.stderr?.on("data", check);
    started.child.once("exit", (code, signal) => {
      finish(new Error(`${label} exited early (code ${String(code)}, signal ${String(signal)}). Output:\n${started.output}`));
    });
    check();
  });

const stopChild = async (started: StartedChild | undefined) => {
  if (started === undefined || started.child.exitCode !== null || started.child.killed) return;
  const exited = new Promise<void>((resolve) => started.child.once("exit", () => resolve()));
  started.child.kill("SIGTERM");
  await Promise.race([
    exited,
    new Promise<void>((resolve) => setTimeout(() => {
      if (started.child.exitCode === null) started.child.kill("SIGKILL");
      resolve();
    }, 1_000)),
  ]);
};

const runCli = (args: readonly string[], configHome: string) => {
  const result = spawnSync(process.execPath, [cliEntry, ...args], {
    env: { ...process.env, MCPTOAPI_CONFIG_HOME: configHome },
    encoding: "utf8",
    timeout: 15_000,
  });
  return { ...result, output: `${result.stdout}${result.stderr}` };
};

const objectOf = (value: unknown) => typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
const firstJsonObject = (output: string) => {
  const start = output.indexOf("{");
  const end = output.indexOf("\n}\n", start);
  return JSON.parse(end === -1 ? output.slice(start) : output.slice(start, end + 2)) as Record<string, unknown>;
};

describe("mcptoapi CLI", () => {
  let fixture: StartedChild | undefined;
  let server: StartedChild | undefined;
  let localGateway: StartedChild | undefined;
  let fixtureUrl = "";
  let serverUrl = "";
  let temporaryDirectory = "";
  let configHome = "";

  beforeAll(async () => {
    fixture = startChild([process.execPath, httpFixture]);
    fixtureUrl = (await waitForOutput(fixture, /\{"url":"([^"]+)"\}/u, "fixture"))[1]!;
    temporaryDirectory = mkdtempSync(join(tmpdir(), "mcptoapi-cli-test-"));
    configHome = join(temporaryDirectory, "config");
    server = startChild([process.execPath, serverEntry], {
      HOST: "127.0.0.1",
      PORT: "0",
      MCPTOAPI_ROOT_KEY: rootKey,
      MCPTOAPI_ADMIN_TOKEN: adminToken,
      MCPTOAPI_SQLITE: join(temporaryDirectory, "server.sqlite"),
    });
    serverUrl = (await waitForOutput(server, /Listening on (http:\/\/\S+)/u, "self-host server"))[1]!;
  }, 20_000);

  afterAll(async () => {
    await stopChild(localGateway);
    await stopChild(server);
    await stopChild(fixture);
    if (temporaryDirectory !== "") rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  it("runs npx-style local gateway journeys against a loopback fixture", async () => {
    localGateway = startChild([process.execPath, cliEntry, fixtureUrl], { MCPTOAPI_CONFIG_HOME: configHome });
    const match = await waitForOutput(localGateway, /REST base URL: (http:\/\/\S+)/u, "local gateway");
    const baseUrl = match[1]!;
    expect(localGateway.output).toContain("OpenAPI:");
    expect(localGateway.output).toContain("mcptoapi-local-key");

    const call = await fetch(`${baseUrl}/v1/server/read_file?path=a.txt`);
    expect(call.status).toBe(200);
    expect(await call.json()).toMatchObject({ path: "a.txt", text: "fixture contents for a.txt" });
    const openapi = await fetch(`${baseUrl}/openapi.json`);
    expect(openapi.status).toBe(200);
    expect(objectOf(await openapi.json()).openapi).toBe("3.1.0");
  });

  it("runs login deploy call events and generates a typechecking client", async () => {
    const login = startChild([process.execPath, cliEntry, "login", "--server", serverUrl, "--json"], { MCPTOAPI_CONFIG_HOME: configHome });
    const loginStart = await waitForOutput(login, /"userCode": "([^"]+)"/u, "login");
    const approval = await fetch(`${serverUrl}/oauth/device/approve`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
      body: JSON.stringify({ user_code: loginStart[1] }),
    });
    expect(approval.status).toBe(200);
    await waitForOutput(login, /"status": "authenticated"/u, "login completion");
    expect(statSync(join(configHome, "auth.json")).mode & 0o777).toBe(0o600);

    const deploy = runCli(["deploy", "--server", serverUrl, fixtureUrl, "--json"], configHome);
    expect(deploy.status, deploy.output).toBe(0);
    const deployed = firstJsonObject(deploy.stdout);
    expect(deployed.baseUrl).toBe(`${serverUrl}/p/api`);
    expect(typeof deployed.snapshotDigest).toBe("string");
    const serverSlug = String(deployed.serverSlug);
    expect(statSync(join(configHome, "deployment.json")).mode & 0o777).toBe(0o600);

    const call = runCli(["call", "--server", serverUrl, serverSlug, "read_file", "--json", JSON.stringify({ path: "a.txt" })], configHome);
    expect(call.status, call.output).toBe(0);
    expect(objectOf(JSON.parse(call.stdout))).toMatchObject({ path: "a.txt", text: "fixture contents for a.txt" });

    const events = runCli(["events", "--server", serverUrl, "tail", "--once", "--json"], configHome);
    expect(events.status, events.output).toBe(0);
    expect(objectOf(JSON.parse(events.stdout))).toMatchObject({ eventId: "fixture-event-1", name: "fixture.tick" });

    const out = join(temporaryDirectory, "client.ts");
    const generated = runCli(["gen", "--server", serverUrl, "ts", "--out", out, "--json"], configHome);
    expect(generated.status, generated.output).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(out, "utf8")).toContain("fixture20260728ReadFile(input:");
    writeFileSync(join(temporaryDirectory, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "es2022", module: "nodenext", moduleResolution: "nodenext", noEmit: true },
      include: ["client.ts"],
    }));
    chmodSync(out, 0o600);
    const typecheck = spawnSync(join(testDirectory, "../../../node_modules/.bin/tsc"), ["-p", join(temporaryDirectory, "tsconfig.json")], { encoding: "utf8" });
    expect(typecheck.status, typecheck.stderr + typecheck.stdout).toBe(0);

    const failure = runCli(["call", "--server", serverUrl, serverSlug, "missing_tool", "--input", "{}"], configHome);
    expect(failure.status).not.toBe(0);
    expect(failure.output).toContain("missing_tool");
  }, 20_000);

  it("logs out by revoking the device token and refuses to send secrets off this machine in clear text", async () => {
    const home = join(temporaryDirectory, "logout-config");
    const login = startChild([process.execPath, cliEntry, "login", "--server", serverUrl, "--json"], { MCPTOAPI_CONFIG_HOME: home });
    const loginStart = await waitForOutput(login, /"userCode": "([^"]+)"/u, "login");
    await fetch(`${serverUrl}/oauth/device/approve`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
      body: JSON.stringify({ user_code: loginStart[1] }),
    });
    await waitForOutput(login, /"status": "authenticated"/u, "login completion");
    const token = String(objectOf(JSON.parse(readFileSync(join(home, "auth.json"), "utf8"))).accessToken);
    const orgs = () => fetch(`${serverUrl}/api/orgs`, { headers: { authorization: `Bearer ${token}` } });
    expect((await orgs()).status).toBe(200);

    const logout = runCli(["logout", "--json"], home);
    expect(logout.status, logout.output).toBe(0);
    expect(existsSync(join(home, "auth.json"))).toBe(false);
    expect((await orgs()).status).toBe(401);

    const remote = runCli(["login", "--server", "http://mcptoapi.example", "--json"], home);
    expect(remote.status).not.toBe(0);
    expect(remote.output).toContain("must use https");
    const exposed = runCli(["serve", fixtureUrl, "--host", "0.0.0.0"], home);
    expect(exposed.status).not.toBe(0);
    expect(exposed.output).toContain("loopback");
  }, 20_000);
});
