/**
 * What a downloaded video is and where it belongs (see organize.ts). No app state or network here
 * apart from the TMDB search passed in, so it can be tested against live TMDB.
 */
import type { CloudFile, MediaDetails } from "@core/types";
import { CATS, norm, type Cat, type Title } from "./model";
import { hasReleaseTags, hasSeasonEpisode, parseName, type Parsed } from "./parse";
import { ANIMATION, cleanQuery, norm as tmNorm, pickMatch, type SearchResult } from "./tmdbMatch";

export type SortCat = Exclude<Cat, "unsorted">;

/** Where downloads arrive: the top folder and /Downloads. Other folders are left as they are. */
export const isInbox = (folder: string) => folder === "/" || folder === "" || /^\/downloads(\/|$)/i.test(folder);

export interface Guess {
  kind: "movie" | "show";
  cat: SortCat;
  title: string;
  year?: number;
  season?: number;
  episode?: number;
  episodeName?: string;
  /** TMDB id, when TMDB agreed. */
  tm?: number;
  poster?: string | null;
  /** Safe to file without asking. */
  sure: boolean;
  /** Why not, for the review list. */
  why?: string;
  /** TMDB was asked (a guess from the name alone is worked out again once TMDB is on). */
  checked?: boolean;
}

export type Search = (query: string, kind: "movie" | "tv", year?: number) => Promise<SearchResult[]>;

const isAnime = (r: SearchResult) => (r.genre_ids || []).includes(ANIMATION) && (r.original_language === "ja" || (r.origin_country || []).includes("JP"));

/**
 * What a video is, from its name (and TMDB when `search` is given). Pure apart from `search`, so it
 * can be tested against live TMDB.
 */
export async function identify(fileName: string, search?: Search): Promise<Guess | null> {
  const p: Parsed = parseName(fileName);
  if (!p.title || p.title.length < 2) return null;
  const tags = hasReleaseTags(fileName);
  if (p.episode !== undefined) {
    // A show. "S01E02" is strong; "Title - 05" needs a release tag or [Group] too.
    const strong = hasSeasonEpisode(fileName);
    const animeStyle = !strong;
    const good = strong || tags;
    const base = { kind: "show" as const, title: p.title, year: p.year, season: p.season ?? 1, episode: p.episode, episodeName: p.episodeName };
    if (!search) {
      return { ...base, cat: animeStyle ? "anime" : "series", sure: strong, why: strong ? undefined : "Turn on TMDB (Settings) to check names like this one" };
    }
    const res = await search(cleanQuery(p.title), "tv", p.year);
    const pick = pickMatch(res, { name: cleanQuery(p.title), year: p.year, anime: animeStyle });
    if (!pick) return { ...base, cat: animeStyle ? "anime" : "series", sure: false, why: "Not found on TMDB" };
    const r = pick.result;
    const year = Number((r.first_air_date || "").slice(0, 4)) || p.year;
    return {
      ...base, title: r.name || r.title || p.title, year, tm: r.id, poster: r.poster_path,
      cat: isAnime(r) ? "anime" : "series",
      sure: pick.confident && good,
      why: !pick.confident ? "TMDB isn't sure which show this is" : !good ? "The name doesn't say clearly it's an episode" : undefined,
    };
  }
  // A film: its year in the name.
  const base = { kind: "movie" as const, cat: "movies" as const, title: p.title, year: p.year };
  if (!p.year) {
    // No year: only worth a guess if TMDB knows a film by that name (never filed without asking).
    if (!search) return null;
    const res = await search(cleanQuery(p.title), "movie");
    const pick = pickMatch(res, { name: cleanQuery(p.title) });
    const r = pick?.result;
    // …by exactly that name ("Wedding" isn't "Wedding Crashers").
    if (!pick?.confident || ![r!.title, r!.original_title, r!.name].some((n) => n && tmNorm(n) === tmNorm(p.title))) return null;
    return { ...base, title: r!.title || r!.name || p.title, year: Number((r!.release_date || "").slice(0, 4)) || undefined, tm: r!.id, poster: r!.poster_path, sure: false, why: "No year in the name" };
  }
  if (!search) return { ...base, sure: tags, why: tags ? undefined : "Turn on TMDB (Settings) to check names like this one" };
  const res = await search(cleanQuery(p.title), "movie", p.year);
  const pick = pickMatch(res, { name: cleanQuery(p.title), year: p.year });
  if (!pick) return { ...base, sure: false, why: "Not found on TMDB" };
  const r = pick.result;
  return {
    ...base, title: r.title || r.name || p.title, year: Number((r.release_date || "").slice(0, 4)) || p.year, tm: r.id, poster: r.poster_path,
    // A film's name and year alone could be a home video ("Holiday 2019"): release details too.
    sure: pick.confident && tags,
    why: !pick.confident ? "TMDB isn't sure which film this is" : !tags ? "Could be a home video: no release details (1080p, WEB-DL…) in the name" : undefined,
  };
}

const catFolder = (c: SortCat) => CATS.find((x) => x.key === c)!.folder;
const clean = (s: string) => s.replace(/[\\/]/g, "-").replace(/\s+/g, " ").trim() || "Untitled";
const tmOf = (t: Title) => t.videos.map((v) => v.file.parts[0]?.meta?.md?.tm).find(Boolean);

/** The title already in the library that a guess belongs to: same TMDB entry, else same name. */
export function existingTitle(g: Guess, titles: Title[], tmdbMatches: Record<string, { id: number } | null> = {}) {
  const sorted = titles.filter((t) => t.cat !== "unsorted" && t.kind === g.kind);
  if (g.tm) {
    const byId = sorted.find((t) => tmOf(t) === g.tm || tmdbMatches[t.id]?.id === g.tm);
    if (byId) return byId;
  }
  const n = norm(g.title);
  return sorted.find((t) => norm(t.name) === n && (g.kind === "show" || !g.year || !t.year || t.year === g.year));
}

/** The folder and details a video gets. Shows join an existing show (its folder and name). */
export function placeFor(g: Guess, file: CloudFile, titles: Title[], tmdbMatches?: Record<string, { id: number } | null>): { folder: string; md: MediaDetails } {
  const old = (file.parts[0]?.meta?.md || {}) as MediaDetails;
  const md: MediaDetails = { ...old, of: file.folder || "/" };
  delete md.ks;
  const have = existingTitle(g, titles, tmdbMatches);
  const name = have?.name || g.title;
  md.t = name;
  if (g.year) md.y = have?.year || g.year;
  if (g.tm) md.tm = g.tm;
  if (g.kind === "show") {
    md.s = g.season ?? 1;
    if (g.episode !== undefined) md.e = g.episode;
    if (g.episodeName) md.en = g.episodeName;
    // The show's own folder ("/TV Series/Dark"), whatever its spelling, else a new one.
    const segs = have?.videos[0]?.file.folder.split("/").filter(Boolean);
    const root = segs && segs.length >= 2 ? `/${segs[0]}/${segs[1]}` : `${catFolder(have ? (have.cat as SortCat) : g.cat)}/${clean(name)}`;
    return { folder: `${root}/Season ${md.s}`, md };
  }
  const folder = have ? have.videos[0].file.folder : `${catFolder("movies")}/${clean(name)}${md.y ? ` (${md.y})` : ""}`;
  return { folder, md };
}

