// Fails when any workspace package.json declares a dependency with a range instead of an exact version.
// Exact pins + bunfig minimumReleaseAge are the supply-chain policy (ADR-0013).
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const fields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides"] as const;
const exact = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;

const manifests = ["package.json"];
for (const root of ["packages", "apps"]) {
  if (!existsSync(root)) continue;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const file = join(root, entry.name, "package.json");
    if (entry.isDirectory() && existsSync(file)) manifests.push(file);
  }
}

const problems: string[] = [];
for (const file of manifests) {
  const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  for (const field of fields) {
    const deps = manifest[field];
    if (typeof deps !== "object" || deps === null) continue;
    for (const [name, spec] of Object.entries(deps as Record<string, string>)) {
      if (spec === "workspace:*" || exact.test(spec)) continue;
      problems.push(`${file} ${field}.${name} = "${spec}" (pin an exact version)`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`exact versions: ${manifests.length} manifests ok`);
