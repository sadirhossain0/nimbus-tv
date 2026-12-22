const kept = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
import { addTime, readTime, timeKey, watchTimer, type WatchLog, type Watched } from "../src/watchTime";
import { title } from "./fixtures";
import { done, eq, ok } from "./t";

const at = (mo: number, d: number, h: number, m = 0, y = 2026) => new Date(y, mo - 1, d, h, m).getTime();
const ep = (e: string, secs: number, when: number, id = "show"): Watched => ({ id, name: id, kind: "show", ep: e, secs, at: when });

const log: WatchLog = { years: {} };
addTime(log, { id: "film", name: "Low Tide", kind: "movie", ep: "x", secs: 600, at: at(12, 22, 20) });
addTime(log, { id: "film", name: "Low Tide", kind: "movie", ep: "x", secs: 300, at: at(12, 23, 20) });
eq(log.years["2026"].d, { "12-22": 600, "12-23": 300 }, "time per day");
eq(log.years["2026"].t.film, { n: "Low Tide", k: "movie", s: 900 }, "time per title");
ok(!log.years["2026"].b && !log.now, "a film isn't a binge");

addTime(log, ep("e1", 1200, at(12, 24, 20)));
ok(!log.years["2026"].b, "one episode isn't a binge");
addTime(log, ep("e2", 1200, at(12, 24, 20, 25)));
eq([log.years["2026"].b!.s, log.years["2026"].b!.eps.length], [2400, 2], "two in a row are");
addTime(log, ep("e3", 60, at(12, 24, 21, 30)));
eq([log.years["2026"].b!.s, log.now!.eps.length], [2400, 1], "a long break starts over; the longest stays");
addTime(log, ep("e1", 60, at(1, 1, 9, 0, 2027)));
eq(Object.keys(log.years), ["2026", "2027"], "each year on its own");

const many: WatchLog = { years: {} };
for (let i = 0; i < 402; i++) addTime(many, { id: `t${i}`, name: "", kind: "movie", ep: "", secs: i + 1, at: at(5, 1, 12) });
eq([Object.keys(many.years["2026"].t).length, !!many.years["2026"].t.t0, !!many.years["2026"].t.t401], [400, false, true], "the least watched titles go first");

// The clock while playing.
const real = Date.now;
let now = at(6, 1, 12);
Date.now = () => now;
const film = title("Paper Moons");
const timer = watchTimer(film, film.videos[0], "kid");
const play = (secs: number) => { for (let i = 0; i < secs * 2; i++) { now += 500; timer.tick(true); } };
const total = () => Object.values(readTime("kid").years["2026"]?.d || {}).reduce((a, b) => a + b, 0);
timer.tick(true); play(10);
eq(total(), 0, "not written every second");
timer.stop();
eq(total(), 10, "written when it pauses");
now += 3000; timer.tick(false); now += 1000; timer.tick(false); timer.stop();
eq(total(), 10, "paused time (and skipping while paused) doesn't count");
timer.tick(true); play(5); now += 60_000; timer.tick(true); play(5); timer.stop();
eq(total(), 20, "a minute of loading doesn't count");
play(40);
ok(total() >= 45, "written now and then while playing");
eq(kept.has(timeKey("main")), false, "only the profile watching");
kept.set(timeKey("kid"), "{broken");
eq(readTime("kid"), { years: {} }, "a damaged log starts again");
Date.now = real;
done();
