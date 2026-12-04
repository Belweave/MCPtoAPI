import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { buildSync } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outdir = resolve(root, "dist/bundle-check");
const outfile = resolve(outdir, "worker.js");
const budget = 350 * 1024;
const workerAliases = {
  ajv: resolve(root, "src/shims/ajv.ts"),
  "ajv-formats": resolve(root, "src/shims/ajv-formats.ts"),
};

mkdirSync(outdir, { recursive: true });
buildSync({
  entryPoints: [resolve(root, "src/worker.ts")],
  outfile,
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2024",
  minify: true,
  external: ["cloudflare:*", "node:*"],
  conditions: ["workerd", "worker", "browser", "import"],
  alias: workerAliases,
  logLevel: "silent",
});

const raw = readFileSync(outfile);
const gzip = gzipSync(raw);
console.log(`worker bundle: ${raw.length} bytes raw, ${gzip.length} bytes gzip (budget ${budget} bytes gzip)`);
if (gzip.length > budget) {
  console.error(`worker bundle exceeds the 350 KB gzip budget by ${gzip.length - budget} bytes`);
  process.exit(1);
}
