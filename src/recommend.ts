/**
 * What to watch, from your own library: "More like this" on a title's page, "Because you watched…"
 * on Home, and something to watch next when a movie (or a show's last episode) ends.
 *
 * Titles are compared by what TMDB says about them: genres (a film's "Science Fiction" matches a
 * show's "Sci-Fi & Fantasy"), the same collection, shared cast, the same director or creator, and how
 * close their years are. Without TMDB (switched off, or not matched yet) there's nothing to go by,
 * so nothing is suggested. Each profile gets its own, from what it watched; a kids profile's titles
 * come in already filtered, so it's only offered what kids may watch.
 */
import { useMemo } from "react";
import { useTitles } from "./data";
import { type Title, titleWatched } from "./model";
import { withAliases } from "./search";
import { type Info, useTmdb } from "./tmdb";

interface Feat {
  genres: Set<string>;
  coll?: number;
  cast: Set<string>;
  makers: Set<string>;
  year?: number;
  cat: Title["cat"];
}

const who = (p: { id?: number; name: string }) => (p.id !== undefined ? `#${p.id}` : p.name.toLowerCase());

function featOf(t: Title, info: Info): Feat {
  return {
    genres: new Set(withAliases(info.genres)),
    coll: info.collection?.id,
    cast: new Set(info.cast.slice(0, 10).map(who)),
    makers: new Set((info.crew || []).filter((p) => /director|creator/i.test(p.job || "")).map(who)),
    year: t.year ?? info.year,
    cat: t.cat,
  };
}

/** How alike two titles are: about 0 (nothing shared) to 5 or more (same collection, same people). */
export function similarity(a: Feat, b: Feat): number {
  let s = 0;
  let both = 0;
  for (const g of a.genres) if (b.genres.has(g)) both++;
  const union = a.genres.size + b.genres.size - both;
  if (union) s += (2 * both) / union;
  if (a.coll && a.coll === b.coll) s += 2;
  let cast = 0;
  for (const p of a.cast) if (b.cast.has(p)) cast++;
  s += Math.min(3, cast) * 0.35;
  for (const p of a.makers) if (b.makers.has(p)) {
    s += 0.8;
    break;
  }
  if (a.cat === b.cat && a.cat !== "unsorted") s += 0.25;
  if (a.year && b.year) s += 0.3 * Math.max(0, 1 - Math.abs(a.year - b.year) / 25);
  return s;
}

/** Only suggest what really shares something (a genre or two, or people), not just a year. */
const ENOUGH = 0.9;

type Tmdb = ReturnType<typeof useTmdb.getState>;

/** What TMDB knows about each title, ready to compare (titles it doesn't know are left out). */
function featuresOf(titles: Title[], matches: Tmdb["matches"], infos: Tmdb["info"], on: boolean): Map<string, Feat> {
  const out = new Map<string, Feat>();
  if (!on) return out;
  for (const t of titles) {
    if (t.cat === "unsorted") continue;
    const m = matches[t.id];
    const info = m ? infos[`${m.type}:${m.id}`] : undefined;
    if (info) out.set(t.id, featOf(t, info));
  }
  return out;
}

const useTmdbOn = () => useTmdb((s) => s.status !== "off" && s.status !== "badkey");

export function useFeatures(titles: Title[]): Map<string, Feat> {
  const on = useTmdbOn();
  const matches = useTmdb((s) => s.matches);
  const infos = useTmdb((s) => s.info);
  return useMemo(() => featuresOf(titles, matches, infos, on), [titles, matches, infos, on]);
}

/**
 * The titles most like `t`, best first. `fresh`: only ones not started yet (for "watch next");
 * otherwise watched ones still count, a little lower.
 */
export function like(t: Title, titles: Title[], feats: Map<string, Feat>, n: number, fresh = false, skip?: Set<string>): Title[] {
  const a = feats.get(t.id);
  if (!a) return [];
  const scored: [Title, number][] = [];
  for (const b of titles) {
    if (b.id === t.id || skip?.has(b.id)) continue;
    if (fresh && b.lastWatched) continue;
    const f = feats.get(b.id);
    if (!f) continue;
    let s = similarity(a, f);
    if (s < ENOUGH) continue;
    if (titleWatched(b)) s *= 0.7;
    scored.push([b, s]);
  }
  return scored.sort((x, y) => y[1] - x[1] || y[0].added - x[0].added).slice(0, n).map(([b]) => b);
}

/** A title's page: "More like this" (not the other movies of its collection: they have their own row). */
export function useMoreLikeThis(t: Title | undefined): Title[] {
  const titles = useTitles();
  const feats = useFeatures(titles);
  return useMemo(() => {
    if (!t) return [];
    const coll = feats.get(t.id)?.coll;
    const skip = new Set(coll ? titles.filter((x) => feats.get(x.id)?.coll === coll).map((x) => x.id) : []);
    return like(t, titles, feats, 12, false, skip);
  }, [t, titles, feats]);
}

/**
 * Home: "Because you watched X", from the last titles this profile watched, with titles it hasn't
 * started. A title is offered once, under the first row it fits.
 */
export function useBecauseYouWatched(titles: Title[], rows = 2): { seed: Title; list: Title[] }[] {
  const feats = useFeatures(titles);
  return useMemo(() => {
    // The last few watched (a big library with years of history isn't compared title by title).
    const seeds = titles.filter((t) => t.lastWatched && feats.has(t.id)).sort((a, b) => b.lastWatched - a.lastWatched).slice(0, 8);
    const out: { seed: Title; list: Title[] }[] = [];
    const used = new Set<string>();
    for (const seed of seeds) {
      const list = like(seed, titles, feats, 12, true, used);
      if (list.length < 2) continue;
      list.forEach((t) => used.add(t.id));
      out.push({ seed, list });
      if (out.length >= rows) break;
    }
    return out;
  }, [titles, feats, rows]);
}

/**
 * One thing to watch after finishing `t`: the most alike title this profile hasn't started. Worked
 * out only `when` it's wanted (the player's last minute), not on every save while it plays.
 */
export function useWatchNext(t: Title, when: boolean): Title | undefined {
  const titles = useTitles();
  const on = useTmdbOn();
  const matches = useTmdb((s) => s.matches);
  const infos = useTmdb((s) => s.info);
  return useMemo(() => (when ? like(t, titles, featuresOf(titles, matches, infos, on), 1, true)[0] : undefined), [when, t.id, when ? titles : null, matches, infos, on]);
}
