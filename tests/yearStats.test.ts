import { barLabel, howLong, summarize, yearsOf } from "../src/yearStats";
import type { WatchLog } from "../src/watchTime";
import { done, eq, ok } from "./t";

const log: WatchLog = { years: {
  2026: { d: { "03-01": 3600, "03-09": 7200, "12-31": 1800, "12-01": 20 }, t: { a: { n: "Low Tide", k: "movie", s: 5400 }, b: { n: "Harbour", k: "show", s: 7200 }, c: { n: "Skipped", k: "movie", s: 30 } }, b: { id: "b", n: "Harbour", s: 7200, eps: ["1", "2", "3"], at: 0 } },
  2027: { d: { "01-20": 600 }, t: {} },
  2028: { d: { "01-20": 5 }, t: {} },
} };
eq(yearsOf(log), [2027, 2026], "newest first, a few seconds don't make a year");
const y = summarize(log, 2026)!;
eq([y.secs, y.days, y.months[2], y.months[11]], [12600, 3, 10800, 1800], "in all, days and months");
eq(y.best, { day: "03-09", secs: 7200 }, "the day with the most");
eq([y.top.map((t) => t.id), y.movies, y.shows], [["b", "a"], 1, 1], "most watched first; a few seconds don't count");
eq(y.binge, { id: "b", name: "Harbour", secs: 7200, episodes: 3 }, "the binge");
eq([y.since, summarize(log, 2027)!.since], ["03-01", undefined], "says when counting began, in the first year only");
eq([summarize(log, 2025), summarize({ years: {} }, 2026), summarize(log, undefined as any)], [null, null, null], "nothing to show");
eq([59, 60, 2700, 3600, 12_000, 360_060].map(howLong), ["0 min", "1 min", "45 min", "1 h", "3 h 20 min", "100 h"], "how long");
eq([1800, 5400, 36_000].map(barLabel), ["30 m", "2 h", "10 h"], "above a bar");
ok(!summarize({ years: { 2026: { d: { "01-02": 60 }, t: {} } } }, 2026)!.since, "from early January: the whole year");
done();
