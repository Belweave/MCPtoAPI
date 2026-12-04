// "Every test ships a break" (ADR-0013).
// For each test file <pkg>/test/<name>.test.ts there must be at least one break:
//   <pkg>/test/breaks/<name>.<label>.patch  - a patch to SOURCE (not the test) that must make the test fail
//   <pkg>/test/breaks/<name>.<label>.json   - { "fails": "<test title that must fail>", "why": "<the mistake it models>" }
// The checker applies each patch, runs the test file, requires a failure naming `fails`, then reverts.
// A test whose breaks never make it fail is decoration and fails the gate.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

type Break = { readonly fails: string; readonly why: string };

const roots = ["packages", "apps"].filter(existsSync);
const testFiles: string[] = [];
for (const root of roots) {
  for (const pkg of readdirSync(root)) {
    const dir = join(root, pkg, "test");
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir)) if (file.endsWith(".test.ts")) testFiles.push(join(dir, file));
  }
}

const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim();
if (dirty !== "" && process.env.BREAKS_ALLOW_DIRTY !== "1") {
  console.error("check-breaks applies patches to tracked files; commit or stash first (or set BREAKS_ALLOW_DIRTY=1).");
  process.exit(2);
}

const failures: string[] = [];
let proven = 0;
for (const testFile of testFiles) {
  const name = basename(testFile, ".test.ts");
  const breaksDir = join(testFile, "..", "breaks");
  const patches = existsSync(breaksDir)
    ? readdirSync(breaksDir).filter((f) => f.startsWith(`${name}.`) && f.endsWith(".patch"))
    : [];
  if (patches.length === 0) {
    failures.push(`${testFile}: no break patch in test/breaks/${name}.<label>.patch`);
    continue;
  }
  for (const patch of patches) {
    const patchPath = join(breaksDir, patch);
    const metaPath = patchPath.replace(/\.patch$/u, ".json");
    if (!existsSync(metaPath)) {
      failures.push(`${patchPath}: missing ${basename(metaPath)} with { fails, why }`);
      continue;
    }
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Break;
    execFileSync("git", ["apply", patchPath]);
    try {
      const out = join(mkdtempSync(join(tmpdir(), "breaks-")), "report.json");
      spawnSync("bunx", ["vitest", "run", testFile, "--reporter=json", `--outputFile=${out}`], { encoding: "utf8" });
      const report = JSON.parse(readFileSync(out, "utf8")) as {
        testResults: { assertionResults: { title: string; status: string }[] }[];
      };
      const failed = report.testResults.flatMap((r) => r.assertionResults).filter((a) => a.status === "failed");
      if (!failed.some((a) => a.title === meta.fails)) {
        failures.push(`${patchPath}: expected "${meta.fails}" to fail; failed: [${failed.map((a) => a.title).join(", ")}]`);
      } else proven++;
    } finally {
      execFileSync("git", ["apply", "-R", patchPath]);
    }
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`breaks: ${proven} proven across ${testFiles.length} test files`);
