/** What "Your year" shows, worked out from the watch time (no screen code here, so it can be tested). */
import type { TitleTime, WatchLog } from "./watchTime";

export interface YearSummary {
  year: number;
  /** Seconds watched, in all and per month (January first). */
  secs: number;
  months: number[];
  /** Days with something watched. */
  days: number;
  /** The day with the most, as "12-22". */
  best: { day: string; secs: number };
  movies: number;
  shows: number;
  /** Most watched first. */
  top: ({ id: string } & TitleTime)[];
  binge?: { id: string; name: string; secs: number; episodes: number };
  /** Counting began during this year, on this day. */
  since?: string;
}

/** A minute or more of a title counts as having watched it. */
const MIN = 60;

/** Years with anything to show, newest first. */
export const yearsOf = (log: WatchLog) =>
  Object.keys(log.years).filter((y) => /^\d{4}$/.test(y) && Object.values(log.years[y].d).some((s) => s >= MIN)).map(Number).sort((a, b) => b - a);

export function summarize(log: WatchLog, year: number): YearSummary | null {
  const y = log.years[year];
  if (!y || !yearsOf(log).includes(year)) return null;
  const days = Object.entries(y.d).filter(([, s]) => s >= MIN).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const months = Array(12).fill(0) as number[];
  for (const [d, s] of days) months[Number(d.slice(0, 2)) - 1] += s;
  const best = days.reduce((a, b) => (b[1] > a[1] ? b : a));
  const top = Object.entries(y.t).filter(([, t]) => t.s >= MIN).map(([id, t]) => ({ id, ...t })).sort((a, b) => b.s - a.s);
  const first = yearsOf(log).at(-1) === year ? days[0][0] : "";
  return {
    year,
    secs: days.reduce((n, [, s]) => n + s, 0),
    months,
    days: days.length,
    best: { day: best[0], secs: best[1] },
    movies: top.filter((t) => t.k === "movie").length,
    shows: top.filter((t) => t.k === "show").length,
    top,
    ...(y.b && y.b.eps.length > 1 ? { binge: { id: y.b.id, name: y.b.n, secs: y.b.s, episodes: y.b.eps.length } } : {}),
    // From the first days of January on, it's simply the whole year.
    ...(first > "01-07" ? { since: first } : {}),
  };
}

/** "45 min", "3 h 20 min", "120 h". */
export function howLong(secs: number): string {
  const min = Math.floor(secs / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h >= 100 || min % 60 === 0 ? `${h.toLocaleString()} h` : `${h} h ${min % 60} min`;
}
/** Short, for above a bar: "45 m", "3 h". */
export const barLabel = (secs: number) => (secs < 3600 ? `${Math.floor(secs / 60)} m` : `${Math.round(secs / 3600)} h`);
export const dayLabel = (year: number, day: string) =>
  new Date(year, Number(day.slice(0, 2)) - 1, Number(day.slice(3))).toLocaleDateString([], { day: "numeric", month: "long" });
