// Checks parse.ts against scripts/release-names.mjs. Run: npm run check:names
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import names from "./release-names.mjs";

const dir = mkdtempSync(join(tmpdir(), "names-"));
const out = join(dir, "parse.mjs");
await build({ entryPoints: [new URL("../src/parse.ts", import.meta.url).pathname], bundle: true, format: "esm", outfile: out, logLevel: "error" });
const { parseName } = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

const norm = (s) => (s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
let bad = 0;
for (const [name, want] of names) {
  const p = parseName(name);
  const ok =
    [].concat(want.t).map(norm).includes(norm(p.title)) &&
    (want.y === undefined || p.year === want.y) &&
    (want.s === undefined || p.season === want.s) &&
    (want.noE ? p.episode === undefined : want.e === undefined || p.episode === want.e);
  if (!ok) {
    bad++;
    console.log(`✗ ${name}\n    want ${JSON.stringify(want)}\n    got  ${JSON.stringify({ t: p.title, y: p.year, s: p.season, e: p.episode })}`);
  }
}
console.log(`${names.length - bad}/${names.length} names read right`);
process.exit(bad ? 1 : 0);
