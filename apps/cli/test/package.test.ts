import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const testDirectory = fileURLToPath(new URL(".", import.meta.url));
const cliDirectory = join(testDirectory, "..");
const rootDirectory = join(testDirectory, "../../..");
const fixtureEntry = join(testDirectory, "fixtures/http-fixture.mjs");
const deadRegistry = "http://127.0.0.1:9";

interface StartedChild {
  readonly child: ChildProcess;
  output: string;
}

const startChild = (command: readonly string[], options?: { readonly cwd?: string; readonly env?: NodeJS.ProcessEnv }): StartedChild => {
  const child = spawn(command[0]!, command.slice(1), {
    cwd: options?.cwd,
    env: { ...process.env, ...options?.env },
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

const runOrThrow = (command: string, args: readonly string[], options: { readonly cwd: string; readonly env?: NodeJS.ProcessEnv }) => {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    encoding: "utf8",
    timeout: 30_000,
  });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed\n${result.stdout}${result.stderr}`);
  return result;
};

describe("mcptoapi npm package", () => {
  let temporaryDirectory = "";
  let artifactDirectory = "";
  let projectDirectory = "";
  let tarball = "";
  let manifest: Record<string, unknown> = {};

  beforeAll(() => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "mcptoapi-package-test-"));
    runOrThrow("bun", ["run", "build"], { cwd: cliDirectory });

    const packDirectory = join(temporaryDirectory, "pack");
    mkdirSync(packDirectory, { recursive: true });
    runOrThrow("npm", ["pack", "--pack-destination", packDirectory], { cwd: cliDirectory });
    const tarballName = readdirSync(packDirectory).find((file) => file.endsWith(".tgz"));
    if (tarballName === undefined) throw new Error("npm pack did not produce a tarball");
    tarball = join(packDirectory, tarballName);

    artifactDirectory = join(temporaryDirectory, "artifact");
    mkdirSync(artifactDirectory, { recursive: true });
    runOrThrow("tar", ["-xzf", tarball, "-C", artifactDirectory], { cwd: temporaryDirectory });
    manifest = JSON.parse(readFileSync(join(artifactDirectory, "package", "package.json"), "utf8")) as Record<string, unknown>;

    projectDirectory = join(temporaryDirectory, "project");
    mkdirSync(join(projectDirectory, "node_modules"), { recursive: true });
    writeFileSync(join(projectDirectory, "package.json"), `${JSON.stringify({
      name: "mcptoapi-package-test",
      private: true,
      type: "module",
    }, null, 2)}\n`);
    const dependencies = Object.keys(manifest.dependencies as Record<string, string>);
    for (const dependency of dependencies) {
      const source = join(cliDirectory, "node_modules", ...dependency.split("/"));
      if (!existsSync(source)) throw new Error(`workspace dependency install is missing ${dependency}`);
      const target = join(projectDirectory, "node_modules", ...dependency.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      symlinkSync(realpathSync(source), target, "dir");
    }
    runOrThrow("npm", [
      "install",
      "--no-audit",
      "--no-fund",
      "--no-save",
      "--package-lock=false",
      "--ignore-scripts",
      tarball,
    ], {
      cwd: projectDirectory,
      env: { npm_config_registry: deadRegistry },
    });
  }, 30_000);

  afterAll(async () => {
    rmSync(join(cliDirectory, "dist"), { recursive: true, force: true });
    if (temporaryDirectory !== "") rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  it("packs only the publishable npm artifact with bundle metadata and declarations", () => {
    const listing = runOrThrow("tar", ["-tzf", tarball], { cwd: temporaryDirectory }).stdout.trim().split("\n").sort();
    expect(listing).toEqual([
      "package/LICENSE",
      "package/README.md",
      "package/SKILL.md",
      "package/dist/main.js",
      "package/dist/sdk.d.ts",
      "package/dist/sdk.js",
      "package/package.json",
    ]);
    expect(manifest.private).toBeUndefined();
    expect(manifest.bin).toEqual({ mcptoapi: "./dist/main.js" });
    expect(manifest.exports).toEqual({
      ".": { types: "./dist/sdk.d.ts", import: "./dist/sdk.js" },
      "./sdk": { types: "./dist/sdk.d.ts", import: "./dist/sdk.js" },
    });
    expect(manifest.files).toEqual(["dist", "SKILL.md", "README.md", "LICENSE"]);
    expect(manifest.engines).toEqual({ node: ">=22" });
    expect(manifest.repository).toEqual({
      type: "git",
      url: "git+https://github.com/Belweave/MCPtoAPI.git",
      directory: "apps/cli",
    });
    expect(manifest.homepage).toBe("https://mcptoapi.com");
    expect(manifest.keywords).toEqual(expect.arrayContaining(["mcp", "model-context-protocol", "openapi", "cli"]));
    expect(manifest.dependencies).toEqual({
      "@effect/platform-node": "4.2.0",
      "@modelcontextprotocol/client": "2.4.0",
      "@modelcontextprotocol/sdk": "1.32.2",
      effect: "4.2.0",
    });

    const mainBundle = readFileSync(join(artifactDirectory, "package", "dist", "main.js"), "utf8");
    const sdkBundle = readFileSync(join(artifactDirectory, "package", "dist", "sdk.js"), "utf8");
    const declarations = readFileSync(join(artifactDirectory, "package", "dist", "sdk.d.ts"), "utf8");
    expect(mainBundle.startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(mainBundle).not.toMatch(/from\s+["']@mcptoapi\//u);
    expect(sdkBundle).not.toMatch(/from\s+["']@mcptoapi\//u);
    expect(declarations).toContain("createGateway");
    expect(declarations).not.toContain("@mcptoapi/");
  });

  it("installs the tarball without workspace access and runs npx plus a loopback gateway journey", async () => {
    expect(existsSync(join(projectDirectory, "node_modules", "@mcptoapi"))).toBe(false);
    const version = runOrThrow("npx", ["--no-install", "mcptoapi", "--version"], { cwd: projectDirectory });
    expect(version.stdout.trim()).toBe(`mcptoapi v${String(manifest.version)}`);

    const fixture = startChild([process.execPath, fixtureEntry]);
    let gateway: StartedChild | undefined;
    try {
      const fixtureUrl = (await waitForOutput(fixture, /\{"url":"([^"]+)"\}/u, "fixture"))[1]!;
      gateway = startChild(["npx", "--no-install", "mcptoapi", fixtureUrl], { cwd: projectDirectory });
      const baseUrl = (await waitForOutput(gateway, /REST base URL: (http:\/\/\S+)/u, "packaged gateway"))[1]!;
      const call = await fetch(`${baseUrl}/v1/server/read_file?path=a.txt`);
      expect(call.status).toBe(200);
      expect(await call.json()).toMatchObject({ path: "a.txt", text: "fixture contents for a.txt" });
    } finally {
      await stopChild(gateway);
      await stopChild(fixture);
    }
  }, 20_000);

  it("typechecks a consumer importing createGateway from mcptoapi", () => {
    writeFileSync(join(projectDirectory, "use-sdk.ts"), `import { createGateway } from "mcptoapi";

const gateway = createGateway({ servers: [] });
void gateway.ready().then(() => gateway.fetch(new Request("http://localhost/health")));
`);
    writeFileSync(join(projectDirectory, "tsconfig.json"), `${JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        noEmit: true,
        skipLibCheck: true,
        types: [],
      },
      include: ["use-sdk.ts"],
    }, null, 2)}\n`);
    const typecheck = spawnSync(join(rootDirectory, "node_modules", ".bin", "tsc"), ["-p", join(projectDirectory, "tsconfig.json")], {
      cwd: projectDirectory,
      encoding: "utf8",
    });
    expect(typecheck.status, typecheck.stdout + typecheck.stderr).toBe(0);
  });
});
