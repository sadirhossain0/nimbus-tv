/**
 * New & coming up: for each show in the library still being made, its latest episode (out now)
 * and its next one (TMDB gives one of each per show). Dates are compared as local calendar days
 * (YYYY-MM-DD), never as times, so an episode doesn't move a day in other time zones. Pure: the
 * page passes today's date.
 */
import type { Air } from "./tmdb";
import type { Title, Video } from "./model";

export interface ShowAir {
  title: Title;
  status?: string;
  last?: Air;
  next?: Air;
}

export interface AirEntry {
  title: Title;
  air: Air;
  /** "Today", "Tomorrow", "Friday", "3 days ago", "Fri, Dec 12". */
  when: string;
  /** Days from today (negative: already out). */
  days: number;
  /** Out now: the episode in the library, if it's there. */
  have?: Video;
  /**
   * Out now and not in the library: true only when the library has that season (so the numbers
   * line up; anime numbered 1–148 in one season won't), else null (not sure).
   */
  missing?: boolean | null;
}

export interface Upcoming {
  /** Out in the last month, newest first. */
  out: AirEntry[];
  /** Coming, soonest first. */
  soon: AirEntry[];
  /** Still being made, next episode not announced yet. */
  returning: Title[];
}

/** How far back "out now" goes. */
export const OUT_DAYS = 30;

const parse = (d: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
};

/** Calendar days from `a` to `b` (both YYYY-MM-DD). */
export const daysBetween = (a: string, b: string) => Math.round((parse(b) - parse(a)) / 86400000);

/** Today on this device, as YYYY-MM-DD. */
export function localToday(now = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function whenLabel(date: string, today: string, locale?: string): string {
  const d = daysBetween(today, date);
  const at = new Date(parse(date));
  if (d === 0) return "Today";
  if (d === 1) return "Tomorrow";
  if (d === -1) return "Yesterday";
  if (d > 1 && d < 7) return at.toLocaleDateString(locale, { weekday: "long", timeZone: "UTC" });
  if (d < -1 && d > -14) return `${-d} days ago`;
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  return at.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

export function upcoming(shows: ShowAir[], today: string, locale?: string): Upcoming {
  const out: AirEntry[] = [];
  const soon: AirEntry[] = [];
  const returning: Title[] = [];
  for (const sh of shows) {
    const t = sh.title;
    const eps = [sh.last, sh.next].filter((a): a is Air => !!a && !!a.date && a.s > 0 && !isNaN(parse(a.date)));
    // The next episode's date may already have come (dates kept from an earlier look-up): it's out.
    const aired = eps.filter((a) => daysBetween(today, a.date) <= 0).sort((a, b) => parse(b.date) - parse(a.date))[0];
    const coming = eps.filter((a) => daysBetween(today, a.date) > 0).sort((a, b) => parse(a.date) - parse(b.date))[0];
    const recent = !!aired && daysBetween(today, aired.date) >= -OUT_DAYS;
    if (aired && recent) {
      const have = t.videos.find((v) => (v.season ?? 1) === aired.s && v.episode === aired.e);
      const seasonHere = t.videos.some((v) => (v.season ?? 1) === aired.s && v.episode !== undefined);
      out.push({ title: t, air: aired, when: whenLabel(aired.date, today, locale), days: daysBetween(today, aired.date), have, missing: have ? false : seasonHere ? true : null });
    }
    if (coming) soon.push({ title: t, air: coming, when: whenLabel(coming.date, today, locale), days: daysBetween(today, coming.date) });
    // Nothing new lately and nothing dated: coming back, date not announced.
    else if (!recent && (sh.status === "Returning Series" || sh.status === "In Production")) returning.push(t);
  }
  out.sort((a, b) => b.days - a.days || a.title.name.localeCompare(b.title.name));
  soon.sort((a, b) => a.days - b.days || a.title.name.localeCompare(b.title.name));
  returning.sort((a, b) => a.name.localeCompare(b.name));
  return { out, soon, returning };
}

/** "S2:E5" */
export const airLabel = (a: Air) => `S${a.s}:E${a.e}`;
