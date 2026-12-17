/**
 * What a downloaded video is and where it belongs (see organize.ts). No app state or network here
 * apart from the TMDB search passed in, so it can be tested against live TMDB.
 */
import type { CloudFile, MediaDetails } from "@core/types";
import { allVideos, CATS, norm, type Cat, type Title } from "./model";
import { hasReleaseTags, hasSeasonEpisode, parseName, type Parsed } from "./parse";
import { ANIMATION, cleanQuery, norm as tmNorm, pickMatch, type SearchResult } from "./tmdbMatch";

export type SortCat = Exclude<Cat, "unsorted">;

/** Where downloads arrive: the top folder and /Downloads. Other folders are left as they are. */
export const isInbox = (folder: string) => folder === "/" || folder === "" || /^\/downloads(\/|$)/i.test(folder);

export interface Guess {
  kind: "movie" | "show";
  cat: SortCat;
  title: string;
  /** The title as the file name has it (TMDB's can differ: "Frieren" / "Frieren: Beyond Journey's End"). */
  named?: string;
  year?: number;
  season?: number;
  /** The season couldn't be worked out ("Pokemon DP Galactic Battles - 02" with no TMDB season by
   *  that name): `season` is only a suggestion and Sort downloads asks which one. */
  seasonAsk?: boolean;
  /** What followed the show's name ("DP Galactic Battles"), and TMDB's name for that season. */
  part?: string;
  seasonName?: string;
  episode?: number;
  episodeName?: string;
  /** TMDB id, when TMDB agreed. */
  tm?: number;
  poster?: string | null;
  /** Safe to file without asking. */
  sure: boolean;
  /** An S01E02 episode that only lacks release details: fine once its show is in the library. */
  untagged?: boolean;
  /** Why not, for the review list. */
  why?: string;
  /** TMDB was asked (a guess from the name alone is worked out again once TMDB is on). */
  checked?: boolean;
  /** Worked out from inside the file, not its name: its own titles, the message it came with, or
   *  its fingerprint (OpenSubtitles hash). Shown in Sort downloads. */
  via?: string;
}

export interface IdentifyOpts {
  /** The name comes from the file's own titles or a release's message, not a phone or camera:
   *  it counts as release details. */
  trusted?: boolean;
  /** Only sure when TMDB agrees (a message's wording is loose). */
  needTmdb?: boolean;
  /** A show's seasons on TMDB, to place episodes whose name doesn't say the season. */
  seasons?: Seasons;
}

export type Search = (query: string, kind: "movie" | "tv", year?: number) => Promise<SearchResult[]>;
/** A TMDB season: its number (0 = specials), name and how many episodes it has. */
export interface SeasonInfo { n: number; name: string; episodes: number }
export type Seasons = (tvId: number) => Promise<SeasonInfo[]>;

const words = (s: string) => tmNorm(s).split(" ").filter((w) => w && !/^(season|series|part|the|and|of)$/.test(w));
/**
 * The season a name's subtitle means: "DP Galactic Battles" → "DP: Galactic Battles",
 * "Galactic Battles" → the same, "Sun & Moon" → "Sun & Moon" (not "…: Ultra Adventures").
 * Words of the show's own name are ignored ("Pokémon the Series: XY" is "XY"). Two seasons that fit
 * equally ("DP": three of them): null, so it asks.
 */
export function matchSeason(part: string, seasons: SeasonInfo[], show = ""): SeasonInfo | null {
  const own = new Set(words(show));
  const k = (s: string) => words(s).filter((w) => !own.has(w));
  const want = k(part);
  if (!want.length) return null;
  const list = seasons.filter((x) => x.n > 0).map((x) => ({ x, w: k(x.name) }));
  const same = list.filter(({ w }) => w.join(" ") === want.join(" "));
  if (same.length === 1) return same[0].x;
  if (same.length > 1) return null;
  // Every word of one is in the other ("Galactic Battles" / "DP: Galactic Battles").
  const fits = list.filter(({ w }) => w.length && (want.every((t) => w.includes(t)) || w.every((t) => want.includes(t))));
  return fits.length === 1 ? fits[0].x : null;
}

/** Episode `abs` counted from the start of the show → its season and episode there (specials left out). */
export function fromAbsolute(abs: number, seasons: SeasonInfo[]): { season: number; episode: number } | null {
  let left = abs;
  for (const x of seasons.filter((s) => s.n > 0).sort((a, b) => a.n - b.n)) {
    if (!x.episodes) return null;
    if (left <= x.episodes) return { season: x.n, episode: left };
    left -= x.episodes;
  }
  return null;
}

const HOME_VIDEO = "Could be a home video: no release details (WEB-DL, BluRay, x265…) in the name";

/**
 * TMDB's entry has the name in the file, not just a similar one: "The Office" for "The.Office.US",
 * "Frieren: Beyond Journey's End" for "Frieren", but not "Kids' Choice Awards" for "Kids".
 */
export function sameName(parsed: string, r: SearchResult) {
  const k = (s: string) => tmNorm(s).replace(/ (us|uk|au|nz|ca)$/, "");
  const a = k(parsed);
  return !!a && [r.title, r.name, r.original_title, r.original_name].some((n) => !!n && (k(n) === a || k(n.split(":")[0]) === a));
}

const isAnime = (r: SearchResult) => (r.genre_ids || []).includes(ANIMATION) && (r.original_language === "ja" || (r.origin_country || []).includes("JP"));

/**
 * What a video is, from its name (and TMDB when `search` is given). Pure apart from `search`, so it
 * can be tested against live TMDB.
 */
export async function identify(fileName: string, search?: Search, opts: IdentifyOpts = {}): Promise<Guess | null> {
  const g = await identifyName(fileName, search, opts);
  if (g && opts.needTmdb && !search) g.sure = false;
  return g;
}

async function identifyName(fileName: string, search: Search | undefined, opts: IdentifyOpts): Promise<Guess | null> {
  const p: Parsed = parseName(fileName);
  if (!p.title || p.title.length < 2) return null;
  // Release details (WEB-DL, x265, [Group]…, not just "1080p"): the file came from a release, not a
  // phone or a camera. Never filed without them: "Holiday 2019 1080p.mp4" could be anyone's.
  const tags = !!opts.trusted || hasReleaseTags(fileName);
  if (p.episode !== undefined) {
    // A show: "S01E02" (or "Title - 05" from an anime release group).
    const strong = hasSeasonEpisode(fileName);
    const animeStyle = !strong;
    const base = { kind: "show" as const, title: p.title, named: p.title, year: p.year, season: p.season ?? 1, episode: p.episode, episodeName: p.episodeName };
    if (!search) {
      // (A show that isn't in the library yet still asks: TV series or anime? See settle().)
      return { ...base, cat: animeStyle ? "anime" : "series", sure: strong && tags, untagged: strong && !tags, why: !strong ? "Turn on TMDB (Settings) to check names like this one" : !tags ? HOME_VIDEO : undefined };
    }
    let named = p.title;
    let res = await search(cleanQuery(p.title), "tv", p.year);
    let pick = pickMatch(res, { name: cleanQuery(p.title), year: p.year, anime: animeStyle });
    let part: string | undefined;
    // "Pokemon DP Galactic Battles - 02": no show by the whole name. The show's name, then which
    // part of it (a season's name): try shorter and shorter beginnings.
    if (!p.seasonSaid && !(pick?.confident && sameName(cleanQuery(p.title), pick.result))) {
      const w = cleanQuery(p.title).split(" ");
      for (let n = w.length - 1; n >= 1 && w.length - n <= 4; n--) {
        const head = w.slice(0, n).join(" ");
        if (tmNorm(head).length < 3) break;
        const r2 = await search(head, "tv", p.year);
        const p2 = pickMatch(r2, { name: head, year: p.year, anime: animeStyle });
        if (p2?.confident && sameName(head, p2.result)) {
          res = r2;
          pick = p2;
          named = head;
          part = w.slice(n).join(" ");
          break;
        }
      }
    }
    if (!pick) return { ...base, cat: animeStyle ? "anime" : "series", sure: false, why: "Not found on TMDB" };
    const r = pick.result;
    const year = Number((r.first_air_date || "").slice(0, 4)) || p.year;
    const same = sameName(cleanQuery(named), r);
    const title = r.name || r.title || p.title;
    // Which season, when the name doesn't say: a part's name, else the episode number has to fit
    // in season 1. Otherwise it asks (never season 1 by default: one press could file 200 episodes
    // into the wrong season).
    let season = base.season;
    let episode = base.episode;
    let seasonAsk = false;
    let seasonName: string | undefined;
    let seasonWhy: string | undefined;
    if (!p.seasonSaid) {
      const list = opts.seasons ? (await opts.seasons(r.id).catch(() => null)) : null;
      if (part) {
        const m = list && matchSeason(part, list, title);
        if (m) {
          season = m.n;
          seasonName = m.name;
        } else {
          seasonAsk = true;
          seasonWhy = list ? `Which season? TMDB has no season called “${part}”` : `Which season is “${part}”?`;
        }
      } else if (list) {
        const regular = list.filter((x) => x.n > 0);
        const first = regular.find((x) => x.n === 1);
        if (regular.length > 1 && first?.episodes && episode > first.episodes) {
          // "One Piece - 1050": counted from the start of the show. A suggestion only.
          const at = fromAbsolute(episode, regular);
          if (at) ({ season, episode } = at);
          seasonAsk = true;
          seasonWhy = `Which season? Season 1 has ${first.episodes} episodes`;
        }
      }
    }
    return {
      ...base, title, named, year, tm: r.id, poster: r.poster_path, season, episode,
      ...(part ? { part } : {}), ...(seasonName ? { seasonName } : {}), ...(seasonAsk ? { seasonAsk } : {}),
      cat: isAnime(r) ? "anime" : "series",
      sure: pick.confident && same && tags && !seasonAsk,
      untagged: pick.confident && same && strong && !tags,
      why: !pick.confident ? "TMDB isn't sure which show this is" : !same ? "TMDB only has a show with a similar name" : seasonWhy || (!tags ? HOME_VIDEO : undefined),
    };
  }
  // A film: its year in the name.
  const base = { kind: "movie" as const, cat: "movies" as const, title: p.title, named: p.title, year: p.year };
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
  if (!search) return { ...base, sure: tags, why: tags ? undefined : HOME_VIDEO };
  const res = await search(cleanQuery(p.title), "movie", p.year);
  const pick = pickMatch(res, { name: cleanQuery(p.title), year: p.year });
  if (!pick) return { ...base, sure: false, why: "Not found on TMDB" };
  const r = pick.result;
  const same = sameName(cleanQuery(p.title), r);
  return {
    ...base, title: r.title || r.name || p.title, year: Number((r.release_date || "").slice(0, 4)) || p.year, tm: r.id, poster: r.poster_path,
    sure: pick.confident && same && tags,
    why: !pick.confident ? "TMDB isn't sure which film this is" : !same ? "TMDB only has a film with a similar name" : !tags ? HOME_VIDEO : undefined,
  };
}

const catFolder = (c: SortCat) => CATS.find((x) => x.key === c)!.folder;
const clean = (s: string) => s.replace(/[\\/]/g, "-").replace(/\s+/g, " ").trim() || "Untitled";
const tmOf = (t: Title) => allVideos(t).map((v) => v.file.parts[0]?.meta?.md?.tm).find(Boolean);

/**
 * The title already in the library that a guess belongs to: the same TMDB entry, else the same name,
 * TMDB's or the file's ("Frieren" joins a "Frieren" folder whose TMDB match hasn't loaded yet),
 * unless that title is known to be a different TMDB entry ("The Office" UK vs US).
 */
export function existingTitle(g: Guess, titles: Title[], tmdbMatches: Record<string, { id: number } | null> = {}) {
  const sorted = titles.filter((t) => t.cat !== "unsorted" && t.kind === g.kind);
  const idOf = (t: Title) => tmOf(t) || tmdbMatches[t.id]?.id;
  if (g.tm) {
    const byId = sorted.find((t) => idOf(t) === g.tm);
    if (byId) return byId;
  }
  const names = [g.title, g.named].filter(Boolean).map((s) => norm(s!));
  return sorted.find((t) => {
    if (!names.includes(norm(t.name))) return false;
    const id = idOf(t);
    if (g.tm && id && id !== g.tm) return false;
    return g.kind === "show" || !g.year || !t.year || t.year === g.year;
  });
}

/**
 * Whether a guess can be filed without asking, given what's in the library now:
 * - "Breaking.Bad.S05E14.720p" (no release details) is filed when Breaking Bad is already there;
 * - without TMDB, a show that isn't in the library yet could be a TV series or anime: it waits for
 *   a tap (its next episodes then join it by themselves).
 */
export function settle(g: Guess, titles: Title[], tmdbMatches?: Record<string, { id: number } | null>): Guess {
  if (g.kind !== "show") return g;
  const have = existingTitle(g, titles, tmdbMatches);
  if (!g.sure && g.untagged && have) return { ...g, sure: true, why: undefined };
  if (g.sure && !g.checked && !have) return { ...g, sure: false, why: "A new show: TV series or anime? (With TMDB on, this is worked out by itself)" };
  return g;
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

