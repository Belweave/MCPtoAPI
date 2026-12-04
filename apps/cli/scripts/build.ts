import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = fileURLToPath(new URL("..", import.meta.url));
const rootDirectory = join(packageDirectory, "..", "..");
const distDirectory = join(packageDirectory, "dist");
const require = createRequire(join(packageDirectory, "package.json"));

const run = (command: string, args: ReadonlyArray<string>, cwd: string) => {
  const result = spawnSync(command, [...args], { cwd, encoding: "utf8" });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed\n${result.stdout}${result.stderr}`);
  }
  return result;
};

const exactVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;
const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8")) as {
  readonly dependencies?: Record<string, string>;
};
const dependencies = Object.entries(manifest.dependencies ?? {});
for (const [name, version] of dependencies) {
  if (!exactVersion.test(version)) throw new Error(`${name} must be an exact third-party version in dependencies, got ${version}`);
}
const externals = dependencies.flatMap(([name]) => ["--external", name]);

rmSync(distDirectory, { recursive: true, force: true });
mkdirSync(distDirectory, { recursive: true });
run("bun", [
  "build",
  "src/main.ts",
  "src/sdk.ts",
  "--target",
  "node",
  "--format",
  "esm",
  "--outdir",
  "dist",
  ...externals,
], packageDirectory);
chmodSync(join(distDirectory, "main.js"), 0o755);

const declarationConfig = join(distDirectory, "tsconfig.json");
const declarationOutput = join(distDirectory, "types");
writeFileSync(declarationConfig, `${JSON.stringify({
  extends: "../../../tsconfig.base.json",
  compilerOptions: {
    noEmit: false,
    declaration: true,
    emitDeclarationOnly: true,
    outDir: "./types",
    rootDir: "../../..",
  },
  include: ["../../../packages/sdk/src/index.ts"],
}, null, 2)}\n`);
try {
  const typescriptPackage = require.resolve("typescript/package.json");
  const tsc = join(dirname(typescriptPackage), "bin", "tsc");
  run(process.execPath, [tsc, "-p", declarationConfig], rootDirectory);
  const generated = join(declarationOutput, "packages", "sdk", "src", "index.d.ts");
  if (!existsSync(generated)) throw new Error("TypeScript did not emit the SDK declaration");
  copyFileSync(generated, join(distDirectory, "sdk.d.ts"));
} finally {
  rmSync(declarationConfig, { force: true });
  rmSync(declarationOutput, { recursive: true, force: true });
}

for (const file of ["main.js", "sdk.js"]) {
  const bundle = readFileSync(join(distDirectory, file), "utf8");
  if (/from\s+["']@mcptoapi\//u.test(bundle) || /import\s*\(\s*["']@mcptoapi\//u.test(bundle)) {
    throw new Error(`${file} still imports a private workspace package`);
  }
}
const mainBundle = readFileSync(join(distDirectory, "main.js"), "utf8");
if (!mainBundle.startsWith("#!/usr/bin/env node\n")) throw new Error("dist/main.js lost its node shebang");
const declarations = readFileSync(join(distDirectory, "sdk.d.ts"), "utf8");
if (declarations.includes("@mcptoapi/")) throw new Error("dist/sdk.d.ts references a private workspace package");
console.log("built dist/main.js, dist/sdk.js and dist/sdk.d.ts");
