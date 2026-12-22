/**
 * Episodes that are out but not in the library, from TMDB's episode counts. A wrong "missing" is
 * worse than none, so whenever the numbers don't line up (anime numbered 1–148 in one season,
 * seasons split another way, files without a number) it says nothing. Pure.
 */
import { daysBetween } from "./airing";
import { copiesOf, type Title, type Video } from "./model";
import type { Info } from "./tmdb";

export interface Missing {
  /** Seasons that are partly here, with the episodes they lack. */
  gaps: { s: number; eps: number[] }[];
  /** Seasons that are out with none of their episodes here. */
  seasons: number[];
}

/** Every episode a video holds: its own, and the rest of a double one ("S01E01E02", "S01E01-E03", "1x01-02"). */
export function episodesIn(v: Video): number[] {
  if (v.episode === undefined) return [];
  const out = new Set([v.episode]);
  for (const c of copiesOf(v)) {
    const m = /(?:s\d{1,3}[ ._-]?e|\d{1,2}x)(\d{1,4})((?:[ ._]?[-&+]?[ ._]?ep?\d{1,4})+|-\d{1,4})(?!\d)/i.exec(c.file.name);
    if (!m || Number(m[1]) !== v.episode) continue;
    const end = Math.max(...m[2].match(/\d+/g)!.map(Number));
    // Further apart than this, the second number is something else.
    if (end - v.episode <= 10) for (let e = v.episode + 1; e <= end; e++) out.add(e);
  }
  return [...out];
}

/** How new the latest episode can be and still be left to the "New episode" line. */
const NEW_DAYS = 7;

export function missingEpisodes(t: Title, info: Pick<Info, "eps" | "last" | "status">, today: string): Missing {
  const none: Missing = { gaps: [], seasons: [] };
  const { eps: counts, last, status } = info;
  if (t.kind !== "show" || !counts) return none;
  /** How many episodes of a season are out; undefined: can't tell. */
  const outOf = (s: number) => {
    const n = counts[s];
    if (!n) return undefined;
    if (last && last.s > 0) return s < last.s ? n : s > last.s ? 0 : last.e <= n ? last.e : undefined;
    return status === "Ended" || status === "Canceled" ? n : undefined;
  };
  const here = new Map<number, Set<number>>();
  const unsure = new Set<number>();
  for (const v of t.videos) {
    const s = v.season ?? 1;
    if (s < 1) continue; // specials
    if (!here.has(s)) here.set(s, new Set());
    if (v.episode === undefined) unsure.add(s);
    for (const e of episodesIn(v)) here.get(s)!.add(e);
  }
  // A season TMDB doesn't have, or an episode past its end: this show is numbered another way.
  for (const [s, eps] of here) if (!counts[s] || Math.max(0, ...eps) > counts[s]) return none;

  const out: Missing = { gaps: [], seasons: [] };
  const isNew = (s: number, e: number) => !!last && s === last.s && e === last.e && daysBetween(last.date, today) <= NEW_DAYS;
  for (const s of Object.keys(counts).map(Number).filter((s) => s > 0).sort((a, b) => a - b)) {
    const n = outOf(s);
    if (!n || unsure.has(s)) continue;
    const mine = here.get(s);
    const eps = Array.from({ length: n }, (_, i) => i + 1).filter((e) => !mine?.has(e) && !isNew(s, e));
    if (!eps.length) continue;
    if (mine) out.gaps.push({ s, eps });
    else out.seasons.push(s);
  }
  return out;
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** "4", "4 and 7", "2–5, 8 and 10". */
export function numbers(ns: number[]): string {
  const runs: [number, number][] = [];
  for (const n of ns) {
    const r = runs[runs.length - 1];
    if (r && n === r[1] + 1) r[1] = n;
    else runs.push([n, n]);
  }
  return list(runs.flatMap(([a, b]) => (b - a > 1 ? [`${a}–${b}`] : a === b ? [`${a}`] : [`${a}`, `${b}`])));
}

/** "Season 2: missing 4 and 7", for the first few seasons. */
export function gapsText(m: Missing, max = 3): string {
  const parts = m.gaps.slice(0, max).map((g) => `Season ${g.s}: missing ${numbers(g.eps)}`);
  const more = m.gaps.length - max;
  if (more > 0) parts.push(`${more} more season${more === 1 ? "" : "s"}`);
  return parts.join(" · ");
}
/** "Season 3 isn't in your library", or "". */
export const seasonsText = (m: Missing) => (m.seasons.length ? `Season${m.seasons.length === 1 ? "" : "s"} ${numbers(m.seasons)} ${m.seasons.length === 1 ? "isn't" : "aren't"} in your library` : "");
