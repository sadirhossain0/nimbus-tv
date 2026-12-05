/**
 * Search on the TV: titles by name, year, genre or cast (from movie & show info already looked up,
 * no new requests while typing), and episodes by name or number ("office s2e3", "2x03",
 * "season 2 episode 3"). Pure functions, so they can be tested on their own.
 */
import { normText, score } from "@core/finder";
import type { Title, Video } from "./model";

/** The bits of TMDB info search uses. */
export interface SearchInfo {
  title?: string;
  year?: number;
  genres?: string[];
  cast?: { name: string }[];
}

export interface TitleHit {
  title: Title;
  /** Why it matched, when it isn't the name: "With Cillian Murphy", "Drama". */
  why?: string;
}

export interface EpisodeHit {
  title: Title;
  video: Video;
  name: string;
}

const CAT_WORDS: Record<Title["cat"], string[]> = {
  movies: ["movie", "movies", "film", "films"], series: ["tv series", "tv show", "shows"], anime: ["anime"], unsorted: ["unsorted"],
};

/** TMDB names some genres differently for shows and films; each finds the other. */
const GENRE_ALSO: Record<string, string[]> = {
  "Sci-Fi & Fantasy": ["Science Fiction", "Fantasy"], "Science Fiction": ["Sci-Fi"],
  "Action & Adventure": ["Action", "Adventure"], "War & Politics": ["War"], "Kids": ["Family"],
};
export const withAliases = (genres: string[]) => genres.flatMap((g) => [g, ...(GENRE_ALSO[g] || [])]);

const words = (q: string) => normText(q).split(" ").filter(Boolean);
const startsAll = (ws: string[], text: string) => {
  const parts = normText(text).split(" ");
  return ws.every((w) => parts.some((p) => p.startsWith(w)));
};

export function searchTitles(titles: Title[], query: string, infoOf: (t: Title) => SearchInfo | undefined): TitleHit[] {
  const ws = words(query);
  if (!ws.length) return [];
  const out: { hit: TitleHit; s: number }[] = [];
  for (const t of titles) {
    const info = infoOf(t);
    const year = t.year ?? info?.year;
    const genres = withAliases(info?.genres || []);
    // The name (or its TMDB title) first.
    let s = score(query, { label: t.name, keywords: info?.title && normText(info.title) !== normText(t.name) ? [info.title] : [] }) * 10;
    let why: string | undefined;
    if (!s) {
      // Year, kind and genre, also mixed with the name: "comedy 2019", "dune 2021", "anime action".
      s = score(query, { label: t.name, keywords: [info?.title || "", String(year || ""), ...CAT_WORDS[t.cat], ...genres] });
      if (s) {
        const g = (info?.genres || []).filter((g) => [g, ...(GENRE_ALSO[g] || [])].some((x) => ws.some((w) => normText(x).split(" ").some((p) => p.startsWith(w)))));
        why = g.length ? g.join(", ") : undefined;
      }
    }
    if (!s && info?.cast?.length) {
      const p = info.cast.find((c) => startsAll(ws, c.name));
      if (p) {
        s = 3;
        why = `With ${p.name}`;
      }
    }
    if (!s && ws.join("").length >= 3) {
      // A file or episode name, as before.
      const v = t.videos.find((v) => ws.every((w) => normText(`${v.name} ${v.file.name}`).includes(w)));
      if (v) s = 1;
    }
    if (s) out.push({ hit: { title: t, why }, s });
  }
  return out.sort((a, b) => b.s - a.s || b.hit.title.lastWatched - a.hit.title.lastWatched || a.hit.title.name.localeCompare(b.hit.title.name)).map((x) => x.hit);
}

const SE = /\b(?:s(?:eason)?\s*(\d{1,2})\s*(?:e(?:pisode)?|ep|x)\s*(\d{1,4})|(\d{1,2})x(\d{1,3}))\b/i;

/** Season and episode typed in a query, and the words around it. */
export function episodeQuery(query: string): { season: number; episode: number; rest: string } | null {
  const q = query.replace(/\bseason\s+(\d+)\s+episode\s+(\d+)\b/i, "s$1e$2");
  const m = SE.exec(q);
  if (!m) return null;
  return { season: +(m[1] ?? m[3]), episode: +(m[2] ?? m[4]), rest: (q.slice(0, m.index) + " " + q.slice(m.index + m[0].length)).trim() };
}

/**
 * Episodes: by number (with or without the show's name) or by their own name ("pilot", "ozymandias").
 * `nameOf` gives an episode's TMDB name when it's already known.
 */
export function searchEpisodes(titles: Title[], query: string, nameOf: (t: Title, v: Video) => string | undefined, limit = 12): EpisodeHit[] {
  const shows = titles.filter((t) => t.kind === "show");
  const out: EpisodeHit[] = [];
  const se = episodeQuery(query);
  if (se) {
    for (const t of shows) {
      if (se.rest && !score(se.rest, { label: t.name })) continue;
      const v = t.videos.find((v) => (v.season ?? 1) === se.season && v.episode === se.episode);
      if (v) out.push({ title: t, video: v, name: nameOf(t, v) || v.name });
    }
    return out.slice(0, limit);
  }
  const ws = words(query);
  if (ws.join("").length < 3) return [];
  for (const t of shows) {
    for (const v of t.videos) {
      const name = nameOf(t, v) || v.name;
      if (/^episode \d+$/i.test(name)) continue;
      if (score(query, { label: name }) > 0) out.push({ title: t, video: v, name });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Genres across the library (from info already looked up), most titles first. */
export function libraryGenres(titles: Title[], infoOf: (t: Title) => SearchInfo | undefined): string[] {
  const n = new Map<string, number>();
  for (const t of titles) for (const g of infoOf(t)?.genres || []) n.set(g, (n.get(g) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);
}
