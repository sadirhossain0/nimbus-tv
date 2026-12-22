/**
 * How long each profile watches, kept on this device for a yearly recap: time per day and per
 * title, and the longest binge. It's the time a video really played (not paused, not loading),
 * as you sat through it: a two hour film at double speed is one hour.
 */
import { NS } from "@config";
import type { Title, Video } from "./model";
import { keyOf, listHash } from "./mylist";

/** One go at a show: its episodes, with breaks of up to half an hour. Times in seconds. */
export interface Binge { id: string; n: string; s: number; eps: string[]; at: number }
export interface TitleTime { n: string; k: Title["kind"]; s: number }
export interface Year {
  /** Seconds watched, by day ("12-22"). */
  d: Record<string, number>;
  t: Record<string, TitleTime>;
  /** The longest binge: two episodes or more. */
  b?: Binge;
}
export interface WatchLog { years: Record<string, Year>; /** The show being watched now, for the binge. */ now?: Binge }
export interface Watched { id: string; name: string; kind: Title["kind"]; ep: string; secs: number; at: number }

const BREAK_MS = 30 * 60_000;
/** Titles kept per year (the least watched go first). */
export const MAX_TITLES = 400;
export const timeKey = (profile: string) => `${NS}-time-${profile}`;

export function readTime(profile: string): WatchLog {
  try {
    const v = JSON.parse(localStorage.getItem(timeKey(profile)) || "null");
    if (v && typeof v.years === "object" && v.years) return v;
  } catch {
    /* nothing readable: start again */
  }
  return { years: {} };
}

/** `log` with some watching added (changes it). */
export function addTime(log: WatchLog, w: Watched): WatchLog {
  const day = new Date(w.at);
  const y = (log.years[day.getFullYear()] ||= { d: {}, t: {} });
  const d = `${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  y.d[d] = (y.d[d] || 0) + w.secs;
  const isNew = !y.t[w.id];
  y.t[w.id] = { n: w.name, k: w.kind, s: (y.t[w.id]?.s || 0) + w.secs };
  if (isNew && Object.keys(y.t).length > MAX_TITLES) {
    const least = Object.keys(y.t).filter((k) => k !== w.id).reduce((a, b) => (y.t[b].s < y.t[a].s ? b : a));
    delete y.t[least];
  }
  if (w.kind !== "show") return log;
  const now = log.now && log.now.id === w.id && w.at - w.secs * 1000 - log.now.at <= BREAK_MS ? log.now : { id: w.id, n: w.name, s: 0, eps: [], at: w.at };
  log.now = { ...now, s: now.s + w.secs, eps: now.eps.includes(w.ep) ? now.eps : [...now.eps, w.ep], at: w.at };
  if (log.now.eps.length > 1 && log.now.s > (y.b?.s || 0)) y.b = log.now;
  return log;
}

/** Seconds between two ticks that still count as playing on: longer, and it was loading or asleep. */
const MAX_GAP = 5;
const SAVE_EVERY = 30;

/** Counts one video's playing time. `tick` on every time change, `stop` when it pauses or closes. */
export function watchTimer(t: Title, v: Video, profile: string) {
  let last = 0;
  let secs = 0;
  const save = () => {
    const whole = Math.floor(secs);
    if (!whole) return;
    secs -= whole;
    // Read again each time: another window may have added to it.
    const log = addTime(readTime(profile), { id: listHash(keyOf(t)), name: t.name, kind: t.kind, ep: listHash(v.ref), secs: whole, at: Date.now() });
    try {
      localStorage.setItem(timeKey(profile), JSON.stringify(log));
    } catch {
      /* storage full or blocked: it just isn't counted */
    }
  };
  return {
    tick(playing: boolean) {
      const now = Date.now();
      const gap = last ? (now - last) / 1000 : 0;
      last = playing ? now : 0;
      if (gap > 0 && gap <= MAX_GAP) secs += gap;
      if (secs >= SAVE_EVERY) save();
    },
    stop() {
      last = 0;
      save();
    },
  };
}
