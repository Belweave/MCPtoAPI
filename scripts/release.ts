import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export type ReleasePart = "major" | "minor" | "patch";

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;

export const bumpVersion = (version: string, part: ReleasePart): string => {
  const match = versionPattern.exec(version);
  if (match === null) throw new Error(`version must be plain semver X.Y.Z, got ${version}`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (part === "major") return `${major + 1}.0.0`;
  if (part === "minor") return `${major}.${minor + 1}.0`;
  if (part === "patch") return `${major}.${minor}.${patch + 1}`;
  throw new Error(`release part must be major, minor or patch, got ${part}`);
};

interface Manifest {
  readonly name?: string;
  readonly private?: boolean;
  readonly version?: string;
  readonly workspaces?: ReadonlyArray<string>;
}

const readManifest = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Manifest;

const workspaceManifests = (root: string) => {
  const rootManifest = readManifest(join(root, "package.json"));
  const paths: string[] = [];
  for (const pattern of rootManifest.workspaces ?? []) {
    if (pattern.endsWith("/*")) {
      const parent = join(root, pattern.slice(0, -2));
      if (!existsSync(parent)) continue;
      for (const entry of readdirSync(parent, { withFileTypes: true })) {
        const manifest = join(parent, entry.name, "package.json");
        if (entry.isDirectory() && existsSync(manifest)) paths.push(manifest);
      }
    } else {
      const manifest = join(root, pattern, "package.json");
      if (existsSync(manifest)) paths.push(manifest);
    }
  }
  return paths;
};

const git = (root: string, args: ReadonlyArray<string>) =>
  execFileSync("git", [...args], { cwd: root, encoding: "utf8" }).trim();

export const release = (part: ReleasePart, root = join(fileURLToPath(new URL(".", import.meta.url)), "..")) => {
  if (!["major", "minor", "patch"].includes(part)) throw new Error("usage: bun run release <major|minor|patch>");
  if (git(root, ["rev-parse", "--abbrev-ref", "HEAD"]) !== "main") throw new Error("releases must be cut from the main branch");
  if (git(root, ["status", "--porcelain"]) !== "") throw new Error("release requires a clean worktree");

  const publishable = workspaceManifests(root)
    .filter((path) => readManifest(path).private !== true)
    .sort();
  if (!publishable.some((path) => basename(path) === "package.json" && relative(root, path) === join("apps", "cli", "package.json"))) {
    throw new Error("apps/cli/package.json must be publishable before cutting a release");
  }
  const versions = new Set(publishable.map((path) => readManifest(path).version));
  if (versions.size !== 1) throw new Error("publishable package versions diverged");
  const current = [...versions][0];
  if (current === undefined) throw new Error("no publishable package version found");
  const next = bumpVersion(current, part);
  const tag = `v${next}`;
  if (git(root, ["tag", "--list", tag]) !== "") throw new Error(`${tag} already exists locally`);

  for (const path of publishable) {
    const manifest = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    manifest.version = next;
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  const relativeManifests = publishable.map((path) => relative(root, path));
  git(root, ["add", "--", ...relativeManifests]);
  git(root, ["commit", "-m", `Release ${tag}`]);
  git(root, ["tag", "-a", tag, "-m", `Release ${tag}`]);
  return { version: next, tag, pushCommand: `git push origin main ${tag}` };
};

const scriptPath = realpathSync(fileURLToPath(import.meta.url));
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === scriptPath) {
  try {
    const result = release(process.argv[2] as ReleasePart);
    console.log(`Created ${result.tag}. Push it with:\n${result.pushCommand}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
