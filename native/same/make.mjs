// Bundles make.ts, keep.ts, shares.ts, time.ts and carry.ts and runs them: node native/same/make.mjs [the folder to write to, instead of native/core/tests]
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "same-"));
let status = 0;
for (const [from, to] of [["make", "same.json"], ["keep", "keep.json"], ["shares", "shares.json"], ["time", "time.json"], ["carry", "carry.json"]]) {
const file = join(dir, `${from}.mjs`);
await build({
  entryPoints: [join(root, `native/same/${from}.ts`)], outfile: file, bundle: true, platform: "node", format: "esm", logLevel: "warning",
  banner: { js: `import { createRequire } from "node:module"; const require = createRequire(import.meta.url); globalThis.window ??= globalThis; globalThis.document ??= { addEventListener() {}, visibilityState: "visible", documentElement: { style: {}, classList: { add() {}, toggle() {} } } }; globalThis.addEventListener ??= () => {}; globalThis.location ??= { hash: "", search: "", href: "" }; globalThis.indexedDB ??= { open: () => ({}) }; { const m = new Map(); globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; }` },
  alias: { "@core": join(root, "nimbus/src/core"), "@config": join(root, "nimbus/src/config.ts"), "idb-keyval": join(root, "native/same/kv.ts") },
  // "More like this" asks the screens for their titles; here they're the made-up ones.
  plugins: [{ name: "titles", setup: (b) => b.onLoad({ filter: /src\/recommend\.ts$/ }, ({ path }) => {
    const code = readFileSync(path, "utf8"), line = 'import { useTitles } from "./data";';
    if (!code.includes(line)) throw new Error("recommend.ts gets its titles another way now");
    return { contents: code.replace(line, "const useTitles = () => (globalThis as any).madeUpTitles as Title[];"), loader: "ts" };
  }) }],
  define: { __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version), __APP_FLAVOR__: JSON.stringify("tv") },
});
status ||= spawnSync(process.execPath, [file, join(process.argv[2] || join(root, "native/core/tests"), to)], { stdio: "inherit" }).status ?? 1;
}
rmSync(dir, { recursive: true, force: true });
process.exit(status);
