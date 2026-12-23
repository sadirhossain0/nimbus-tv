// Bundles make.ts and runs it: node native/same/make.mjs [where to write, instead of native/core/tests/same.json]
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "same-"));
const file = join(dir, "make.mjs");
await build({
  entryPoints: [join(root, "native/same/make.ts")], outfile: file, bundle: true, platform: "node", format: "esm", logLevel: "warning",
  banner: { js: `import { createRequire } from "node:module"; const require = createRequire(import.meta.url); globalThis.window ??= globalThis; globalThis.document ??= { addEventListener() {}, visibilityState: "visible", documentElement: { style: {}, classList: { add() {}, toggle() {} } } }; globalThis.addEventListener ??= () => {}; globalThis.location ??= { hash: "", search: "", href: "" }; globalThis.indexedDB ??= { open: () => ({}) }; { const m = new Map(); globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }` },
  alias: { "@core": join(root, "nimbus/src/core"), "@config": join(root, "nimbus/src/config.ts") },
  // "More like this" asks the screens for their titles; here they're the made-up ones.
  plugins: [{ name: "titles", setup: (b) => b.onLoad({ filter: /src\/recommend\.ts$/ }, ({ path }) => {
    const code = readFileSync(path, "utf8"), line = 'import { useTitles } from "./data";';
    if (!code.includes(line)) throw new Error("recommend.ts gets its titles another way now");
    return { contents: code.replace(line, "const useTitles = () => (globalThis as any).madeUpTitles as Title[];"), loader: "ts" };
  }) }],
  define: { __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version), __APP_FLAVOR__: JSON.stringify("tv") },
});
const r = spawnSync(process.execPath, [file, process.argv[2] || join(root, "native/core/tests/same.json")], { stdio: "inherit" });
rmSync(dir, { recursive: true, force: true });
process.exit(r.status ?? 1);
