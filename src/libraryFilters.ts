/**
 * Filters for Movies / Series / Anime: picture quality, watched or not, decade, genre (with TMDB),
 * subtitles and where the videos came from. Pure: the screen passes in each title's TMDB info and
 * its sources. A filter is only offered when some title in the list has what it asks about.
 */
import { allVideos, isFinished, isStarted, type Title } from "./model";
import { versionInfo } from "./versions";

export type Quality = "4k" | "1080" | "720";
export type WatchState = "unwatched" | "progress" | "watched";

export interface Filters {
  quality?: Quality;
  watched?: WatchState;
  /** The first year of a decade: 1990 means 1990–1999. */
  decade?: number;
  genre?: string;
  subs?: boolean;
  /** A source id from sourcesOf ("saved", "chat:movies hd"). */
  source?: string;
}

export interface FilterCtx {
  genres: (t: Title) => string[] | undefined;
  year: (t: Title) => number | undefined;
  sources: (t: Title) => string[];
}

/** The sharpest copy of anything in the title: 2160, 1080, 720 or lower, or 0 when unknown. */
export function bestRes(t: Title): number {
  return Math.max(0, ...allVideos(t).map((v) => versionInfo(v.file).res || 0));
}

export function qualityOf(t: Title): Quality | undefined {
  const r = bestRes(t);
  return r >= 2160 ? "4k" : r >= 1080 ? "1080" : r > 0 ? "720" : undefined;
}

export function watchStateOf(t: Title): WatchState {
  const vs = t.videos;
  if (vs.every((v) => isFinished(v.progress))) return "watched";
  if (vs.some((v) => isStarted(v.progress) || isFinished(v.progress))) return "progress";
  return "unwatched";
}

export const hasSubs = (t: Title) => t.videos.some((v) => v.sidecars.length > 0 || (v.art?.subs?.length ?? 0) > 0);

export function matches(t: Title, f: Filters, ctx: FilterCtx): boolean {
  if (f.quality && qualityOf(t) !== f.quality) return false;
  if (f.watched && watchStateOf(t) !== f.watched) return false;
  if (f.decade !== undefined) {
    const y = ctx.year(t);
    if (!y || Math.floor(y / 10) * 10 !== f.decade) return false;
  }
  if (f.genre && !(ctx.genres(t) || []).includes(f.genre)) return false;
  if (f.subs && !hasSubs(t)) return false;
  if (f.source && !ctx.sources(t).includes(f.source)) return false;
  return true;
}

export const applyFilters = (list: Title[], f: Filters, ctx: FilterCtx) => (active(f) ? list.filter((t) => matches(t, f, ctx)) : list);

/** How many filters are on. */
export const active = (f: Filters) => Object.values(f).filter((v) => v !== undefined && v !== false).length;

export interface FilterOptions {
  quality: Quality[];
  watched: WatchState[];
  decades: number[];
  genres: string[];
  /** Whether any / every title has subtitles. */
  subs: "none" | "some" | "all";
}

/** What's worth offering for this list: only choices some title has (newest decade first, genres A–Z). */
export function optionsFor(list: Title[], ctx: FilterCtx): FilterOptions {
  const q = new Set<Quality>(), w = new Set<WatchState>(), d = new Set<number>(), g = new Set<string>();
  let withSubs = 0;
  for (const t of list) {
    const qq = qualityOf(t);
    if (qq) q.add(qq);
    w.add(watchStateOf(t));
    const y = ctx.year(t);
    if (y) d.add(Math.floor(y / 10) * 10);
    for (const x of ctx.genres(t) || []) g.add(x);
    if (hasSubs(t)) withSubs++;
  }
  return {
    quality: (["4k", "1080", "720"] as Quality[]).filter((x) => q.has(x)),
    watched: (["unwatched", "progress", "watched"] as WatchState[]).filter((x) => w.has(x)),
    decades: [...d].sort((a, b) => b - a),
    genres: [...g].sort((a, b) => a.localeCompare(b)),
    subs: !withSubs ? "none" : withSubs === list.length ? "all" : "some",
  };
}

/** Saved filters, read back safely (an old or broken value is no filter). */
export function parseFilters(raw: string | null): Filters {
  try {
    const j = JSON.parse(raw || "{}");
    const f: Filters = {};
    if (["4k", "1080", "720"].includes(j.quality)) f.quality = j.quality;
    if (["unwatched", "progress", "watched"].includes(j.watched)) f.watched = j.watched;
    if (Number.isInteger(j.decade)) f.decade = j.decade;
    if (typeof j.genre === "string" && j.genre) f.genre = j.genre;
    if (j.subs === true) f.subs = true;
    if (typeof j.source === "string" && j.source) f.source = j.source;
    return f;
  } catch {
    return {};
  }
}
