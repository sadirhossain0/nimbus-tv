/**
 * Watch time in the settings backup. A backup in Telegram has to fit in one short message, so it's
 * kept as compact text: whole minutes per day, the most watched titles, and the longest binge. What
 * doesn't fit is left out, the least watched titles first, then the oldest years.
 *
 * Restoring takes the larger of the two for each day and title. So it never adds the same evening
 * twice, however often it's restored, and never makes what's here smaller. The price: evenings
 * watched on two devices on the same day count as the longer one.
 */
import { registerBackupPart } from "@core/prefsBackup";
import { MAIN, useProfiles } from "./profiles";
import { MAX_TITLES, readTime, timeKey, type WatchLog, type Year } from "./watchTime";

const KINDS = ["movie", "show"] as const;
const DAY = 86_400_000;
const clean = (s: string) => s.replace(/[;|~\s]+/g, " ").trim().slice(0, 60);
const n36 = (n: number) => Math.floor(n).toString(36);
const num = (s: string | undefined, max: number) => {
  const n = /^[0-9a-z]{1,9}$/.test(s || "") ? parseInt(s!, 36) : NaN;
  return n >= 0 && n <= max ? n : 0;
};
const dayKey = (year: number, i: number) => new Date(Date.UTC(year, 0, 1) + i * DAY).toISOString().slice(5, 10);

/** Two characters a day (minutes); "_" and a character for a run of days without any. */
function packDays(year: number, d: Year["d"]) {
  let out = "";
  let gap = 0;
  for (let i = 0; i < 366; i++) {
    const min = Math.min(1295, Math.floor((d[dayKey(year, i)] || 0) / 60));
    if (!min) {
      gap++;
      continue;
    }
    for (; gap > 0; gap -= 35) out += `_${n36(Math.min(35, gap))}`;
    gap = 0;
    out += n36(min).padStart(2, "0");
  }
  return out;
}
function unpackDays(year: number, s: string) {
  const d: Year["d"] = {};
  for (let at = 0, i = 0; at + 1 < s.length && i < 366; at += 2) {
    if (s[at] === "_") i += num(s[at + 1], 35);
    else {
      const min = num(s.slice(at, at + 2), 1295);
      if (min) d[dayKey(year, i)] = min * 60;
      i++;
    }
  }
  return d;
}

function packYear(profile: string, year: string, y: Year, titles: number) {
  const top = Object.entries(y.t).filter(([, t]) => t.s >= 60).sort((a, b) => b[1].s - a[1].s).slice(0, titles);
  const t = top.map(([id, x]) => [id, Math.max(0, KINDS.indexOf(x.k)), n36(x.s / 60), clean(x.n)].join(","));
  const b = y.b ? [y.b.id, n36(y.b.s), n36(y.b.eps.length), n36(y.b.at), clean(y.b.n)].join(",") : "";
  return [profile, year, packDays(Number(year), y.d), b, t.join("~")].join("|");
}

/** As much as fits in `room` characters (as JSON writes them). `logs`: the most important profile first. */
export function packTime(logs: [profile: string, log: WatchLog][], room: number): string {
  const years = logs.flatMap(([p, log], i) => Object.entries(log.years).map(([year, y]) => ({ p, i, year, y })))
    .sort((a, b) => Number(b.year) - Number(a.year) || a.i - b.i);
  for (let n = years.length; n > 0; n--) {
    for (const titles of [MAX_TITLES, 200, 100, 60, 40, 30, 20, 15, 10, 5, ...(n === 1 ? [0] : [])]) {
      const s = years.slice(0, n).map((x) => packYear(x.p, x.year, x.y, titles)).join(";");
      if (JSON.stringify(s).length <= room) return s;
    }
  }
  return "";
}

/** What a backup holds. It may come from any file, so everything odd in it is skipped. */
export function unpackTime(s: string): Map<string, WatchLog> {
  const out = new Map<string, WatchLog>();
  for (const part of s.slice(0, 200_000).split(";").slice(0, 200)) {
    const [p, year, days = "", binge = "", titles = ""] = part.split("|");
    if (!/^[\w-]{1,40}$/.test(p) || !/^20\d\d$/.test(year || "")) continue;
    const y: Year = { d: unpackDays(Number(year), days), t: {} };
    for (const t of titles.split("~").slice(0, MAX_TITLES)) {
      const [id, k, min, ...name] = t.split(",");
      const s = num(min, 366 * 1440) * 60;
      if (/^[0-9a-z]{1,20}$/.test(id) && s) y.t[id] = { n: clean(name.join(",")), k: KINDS[num(k, 1)], s };
    }
    const [id, secs, eps, at, ...name] = binge.split(",");
    const many = num(eps, 1000);
    // Only how many episodes there were is kept, not which.
    if (/^[0-9a-z]{1,20}$/.test(id) && num(secs, 1e7) && many > 1) y.b = { id, n: clean(name.join(",")), s: num(secs, 1e7), eps: Array(many).fill(""), at: num(at, 1e13) };
    if (!Object.keys(y.d).length) continue;
    const log = out.get(p) || { years: {} };
    log.years[year] = y;
    out.set(p, log);
  }
  return out;
}

/** `here` with what `from` has more of. */
export function mergeTime(here: WatchLog, from: WatchLog): WatchLog {
  const years = { ...here.years };
  for (const [year, b] of Object.entries(from.years)) {
    const a: Year = years[year] || { d: {}, t: {} };
    const d = { ...a.d };
    for (const [k, s] of Object.entries(b.d)) if (s > (d[k] || 0)) d[k] = s;
    const t = new Map(Object.entries(a.t));
    for (const [k, x] of Object.entries(b.t)) if (x.s > (t.get(k)?.s || 0)) t.set(k, x);
    const kept = t.size > MAX_TITLES ? [...t].sort((x, y) => y[1].s - x[1].s).slice(0, MAX_TITLES) : t;
    const binge = b.b && b.b.s > (a.b?.s || 0) ? b.b : a.b;
    years[year] = { d, t: Object.fromEntries(kept), ...(binge ? { b: binge } : {}) };
  }
  return { ...here, years };
}

/** The profiles a backup would change here, with their new watch time. */
function changed(value: string): [string, WatchLog][] {
  return [...unpackTime(value)].flatMap(([p, from]) => {
    const here = readTime(p);
    const merged = mergeTime(here, from);
    return JSON.stringify(merged) === JSON.stringify(here) ? [] : [[p, merged] as [string, WatchLog]];
  });
}

export function installTimeBackup() {
  registerBackupPart("time", {
    collect: (room) => {
      const { list, active } = useProfiles.getState();
      const ids = [...new Set([active, MAIN, ...list.map((p) => p.id)])];
      return packTime(ids.map((id) => [id, readTime(id)]), room);
    },
    changes: (value) => changed(value).length > 0,
    restore: (value) => {
      for (const [p, log] of changed(value)) {
        try {
          localStorage.setItem(timeKey(p), JSON.stringify(log));
        } catch {
          /* storage full or blocked */
        }
      }
    },
  });
}
