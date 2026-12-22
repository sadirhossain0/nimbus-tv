const kept = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
(globalThis as any).addEventListener = () => {};
(globalThis as any).document = { addEventListener: () => {} };
(globalThis as any).window = globalThis;
(globalThis as any).indexedDB = { open: () => ({}) };
const { mergeTime, packTime, unpackTime } = await import("../src/watchTimeBackup");
const { addTime } = await import("../src/watchTime");
import type { WatchLog } from "../src/watchTime";
import { done, eq, ok } from "./t";

const at = (y: number, mo: number, d: number, h = 20, m = 0) => new Date(y, mo - 1, d, h, m).getTime();
const small: WatchLog = { years: {} };
addTime(small, { id: "a1", name: "Low Tide, part 2 | ~ ; end", kind: "movie", ep: "x", secs: 5400, at: at(2028, 2, 29) });
addTime(small, { id: "b2", name: "Harbour", kind: "show", ep: "e1", secs: 1800, at: at(2028, 12, 31, 20) });
addTime(small, { id: "b2", name: "Harbour", kind: "show", ep: "e2", secs: 1800, at: at(2028, 12, 31, 20, 35) });
const s = packTime([["main", small]], 3000);
const back = unpackTime(s).get("main")!.years["2028"];
eq(back.d, { "02-29": 5400, "12-31": 3600 }, "days come back, leap day and the last day too");
eq(back.t, { a1: { n: "Low Tide, part 2 end", k: "movie", s: 5400 }, b2: { n: "Harbour", k: "show", s: 3600 } }, "titles too, in order of time");
eq([back.b!.n, back.b!.s, back.b!.eps.length], ["Harbour", 3600, 2], "and the binge");

// On the device it came from, and restored twice.
eq(mergeTime(small, unpackTime(s).get("main")!), small, "restored where it was made: nothing changes");
const once = mergeTime({ years: {} }, unpackTime(s).get("main")!);
eq(mergeTime(once, unpackTime(s).get("main")!), once, "restored twice: the same");
addTime(once, { id: "b2", name: "Harbour", kind: "show", ep: "e3", secs: 600, at: at(2028, 12, 31, 23) });
eq([once.years["2028"].d["12-31"], once.years["2028"].t.b2.s], [4200, 4200], "watching goes on from what was restored");
eq(mergeTime(once, unpackTime(s).get("main")!), once, "an older backup never makes it smaller");

// A year of watching every day, four hundred titles, three profiles.
const big = (y: number): WatchLog => {
  const log: WatchLog = { years: {} };
  for (const year of [y, y + 1]) for (let i = 0; i < 366; i++) addTime(log, { id: `t${(i * 7) % 400}`, name: `A fairly long title number "${i}"`, kind: "movie", ep: "", secs: 3000 + i * 9, at: at(year, 1, 1) + i * 86_400_000 });
  return log;
};
const logs: [string, WatchLog][] = [["main", big(2026)], ["p2", big(2026)], ["p3", big(2026)]];
for (const room of [3400, 2000, 900, 400, 30_000]) {
  const t = packTime(logs, room);
  const u = unpackTime(t);
  ok(JSON.stringify(t).length <= room, `fits in ${room} (${JSON.stringify(t).length}; ${[...u].map(([p, l]) => `${p}: ${Object.entries(l.years).map(([k, x]) => `${k} with ${Object.keys(x.t).length} titles`).join(", ")}`).join("; ") || "nothing"})`);
}
const u = unpackTime(packTime(logs, 3400)).get("main")!;
const newest = Object.keys(logs[0][1].years).sort().at(-1)!;
ok(packTime(logs, 3400).startsWith(`main|${newest}|`), "whoever is watching and the newest year come first");
ok(Object.keys(u.years).length > 0, "a huge log still leaves something");
eq(packTime([["main", { years: {} }]], 3000), "", "nothing watched: nothing kept");

// Anything can be in a file.
eq([...unpackTime("")].length + [...unpackTime("hello|there;a b|2026|01;main|1999|01;main|2026")].length, 0, "not watch time: skipped");
const odd = unpackTime("main|2026|0aZZ-1zz_|constructor,-5,2,1,x|constructor,1,a,Odd~__proto__,1,a,x~q,9,a,Kind~w,1,-3,Neg~e").get("main")!.years["2026"];
eq(odd, { d: { "01-01": 600, "01-04": 77700 }, t: { constructor: { n: "Odd", k: "show", s: 600 }, q: { n: "Kind", k: "movie", s: 600 } } }, "odd values: skipped");
eq(mergeTime({ years: {} }, { years: { 2026: odd } }).years["2026"].t.constructor.s, 600, "a title with an odd name is fine");
done();
