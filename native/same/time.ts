/** Watch time in the settings backup: the web app's answers, for native/core/tests/time_same.rs. */
import { writeFileSync } from "node:fs";
import { mergeTime, packTime, unpackTime } from "../../src/watchTimeBackup";
import type { WatchLog, Year } from "../../src/watchTime";

let seed = 4711;
const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };
const one = <T,>(a: T[]) => a[rnd(a.length)];
const NAMES = ["Glass Harbor", "Night; Shift | two", "Moon~Courier", " Fern  &\tFrost ", "“Long, Tide”", "é♫ Paper".repeat(9), "", "x\u00a0y"];
const id = () => `a${(1 + rnd(900)).toString(36)}`;
const year = (y: number): Year => {
  const d: Year["d"] = {};
  for (let i = rnd(120); i > 0; i--) d[new Date(Date.UTC(y, 0, 1) + rnd(366) * 864e5).toISOString().slice(5, 10)] = one([20, 59, 60, 3600, 7261, 90_000]);
  const t: Year["t"] = {};
  for (let i = rnd(rnd(12) ? 25 : 500); i > 0; i--) t[id()] = { n: one(NAMES), k: one(["movie", "show"]), s: rnd(9000) };
  return { d, t, ...(rnd(2) ? { b: { id: id(), n: one(NAMES), s: rnd(40_000), eps: Array.from({ length: 1 + rnd(9) }, (_, i) => `e${i}`), at: 1.76e12 + rnd(1e9) } } : {}) };
};
const log = (): WatchLog => ({ years: Object.fromEntries([2024, 2025, 2026].filter(() => rnd(3)).map((y) => [y, year(y)])) });
const seen = (m: Map<string, WatchLog>) => [...m];

const packs = Array.from({ length: 24 }, () => {
  const logs = Array.from({ length: 1 + rnd(3) }, (_, i) => [["main", "maya0001", "kids-1"][i], log()] as [string, WatchLog]);
  const room = one([80, 400, 1500, 3700, 30_000]);
  const text = packTime(logs, room);
  return { logs, room, text, back: seen(unpackTime(text)) };
});
// Someone else's file: pieces of real ones, cut and mixed.
const odd = Array.from({ length: 200 }, () => {
  let s = one(packs).text;
  for (let i = 1 + rnd(6); i > 0; i--) { const at = rnd(s.length + 1); s = s.slice(0, at) + one(["|", ";", "~", ",", "_", "Z", "é", "zz", "", "2031|", "a b"]) + s.slice(at + rnd(4)); }
  s = s.slice(0, 500);
  return { text: s, back: seen(unpackTime(s)) };
});
const merges = Array.from({ length: 12 }, () => { const [here, from] = [log(), log()]; return { here, from, both: mergeTime(here, from) }; });
writeFileSync(process.argv[2], JSON.stringify({ packs, odd, merges }));
