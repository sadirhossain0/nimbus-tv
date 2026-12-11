// Bundles each tests/*.test.ts with esbuild and runs it in Node. Usage: npm test
import { build } from "esbuild";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const out = mkdtempSync(join(tmpdir(), "nimbus-tv-tests-"));
// Browser storage some modules touch when they load; the tests don't use it.
const banner = `globalThis.indexedDB ??= { open: () => ({}) };
globalThis.localStorage ??= (() => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; })();`;
const only = process.argv[2];
let bad = 0;
for (const f of readdirSync("tests").filter((f) => f.endsWith(".test.ts") && (!only || f.includes(only))).sort()) {
  const file = join(out, f.replace(/\.ts$/, ".mjs"));
  await build({
    entryPoints: [join("tests", f)], outfile: file, bundle: true, platform: "node", format: "esm", logLevel: "warning",
    banner: { js: banner },
    alias: { "@core": resolve("nimbus/src/core"), "@config": resolve("nimbus/src/config.ts") },
    define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_FLAVOR__: JSON.stringify("tv") },
  });
  console.log(`\n# ${f}`);
  if (spawnSync(process.execPath, [file], { stdio: "inherit" }).status !== 0) bad++;
}
rmSync(out, { recursive: true, force: true });
console.log(bad ? `\n${bad} test file(s) failed` : "\nall passed");
process.exit(bad ? 1 : 0);
