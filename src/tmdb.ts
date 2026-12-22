/**
 * Movie and show info from TMDB (posters, backdrops, overview, rating, genres, cast, episode names).
 * An overlay on the library: titles keep their own ids and names. Automatic matches are kept on
 * this device; a match fixed by hand is saved with the title (md.tm on its first video) so every
 * device uses it. "This product uses the TMDB API but is not endorsed or certified by TMDB."
 */
import { NS } from "@config";
import { isShared, setMediaDetails } from "@core/library";
import { createStore, get, set } from "idb-keyval";
import { useEffect } from "react";
import { create } from "zustand";
import { allVideos, type Title, type Video } from "./model";
import { type SearchResult, cleanQuery, pickMatch } from "./tmdbMatch";

const KEY = `${NS}-tmdb-key`;
const OFF = `${NS}-tmdb-off`;
const store = createStore(`${NS}-tmdb`, "cache");
const DAY = 86400000;

export type Kind = "movie" | "tv";
export interface Match { type: Kind; id: number; manual?: boolean }
export interface Person { id?: number; name: string; character?: string; job?: string; photo?: string }
export interface Info {
  type: Kind;
  id: number;
  title: string;
  year?: number;
  overview: string;
  rating?: number;
  genres: string[];
  runtime?: number;
  poster?: string;
  backdrop?: string;
  cast: Person[];
  /** Director and writers (movies), creators (shows). */
  crew?: Person[];
  seasons?: number;
  /** Movies: the collection it belongs to ("The Dark Knight Collection"). */
  collection?: { id: number; name: string; poster?: string; backdrop?: string };
  /** Shows: "Returning Series", "Ended"… and the latest and next episode (TMDB gives one of each). */
  status?: string;
  last?: Air;
  next?: Air;
  /** Shows: how many episodes each season has (specials are 0), those not out yet included. */
  eps?: Record<number, number>;
  /** Age ratings by country ("US": "PG-13", "GB": "12A"…), for kids profiles. */
  certs?: Record<string, string>;
  /** The trailer on YouTube (its video id), when TMDB lists one. */
  trailer?: { key: string; name: string };
  at: number;
  /** Format of the cached entry; older ones are fetched again. */
  v?: number;
}
/** An episode's air date (YYYY-MM-DD, as TMDB gives it). */
export interface Air { s: number; e: number; name: string; date: string; still?: string }
const INFO_V = 5;
/** Shows still being made: their next episode date can change, so they're looked up again daily. */
export const AIRING = ["Returning Series", "In Production", "Planned", "Pilot"];

/** Someone's page: who they are and what they're known for. */
export interface PersonInfo {
  id: number;
  name: string;
  photo?: string;
  bio: string;
  known?: string;
  born?: string;
  died?: string;
  place?: string;
  credits: Credit[];
  at: number;
}
export interface Credit { type: Kind; id: number; title: string; year?: number; poster?: string; backdrop?: string; role?: string; votes: number }
/** A collection of films (TMDB's "The Dark Knight Collection"), its parts in release order. */
export interface CollectionInfo { id: number; name: string; overview: string; poster?: string; backdrop?: string; parts: (Credit & { date?: string })[]; at: number }
export interface Episode { e: number; name: string; overview: string; still?: string; runtime?: number }

export const img = (path: string | null | undefined, size: "w185" | "w300" | "w500" | "w780" | "w1280" | "original") =>
  path ? `https://image.tmdb.org/t/p/${size}${path}` : undefined;

/** The key: typed in Settings, or built into the app. A 32-character key or the long "read access token". */
export function tmdbKey(): string {
  try {
    return (localStorage.getItem(KEY) || (import.meta as any).env?.VITE_TMDB_TOKEN || "").trim();
  } catch {
    return "";
  }
}
export const tmdbOn = () => !!tmdbKey() && localStorage.getItem(OFF) !== "1";

interface State {
  matches: Record<string, Match | null>;
  info: Record<string, Info>;
  seasons: Record<string, Episode[]>;
  status: "off" | "ok" | "badkey" | "offline";
  version: number;
}
export const useTmdb = create<State>(() => ({ matches: {}, info: {}, seasons: {}, status: tmdbOn() ? "ok" : "off", version: 0 }));

export class TmdbKeyError extends Error {}

async function api<T = any>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const key = tmdbKey();
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  url.searchParams.set("language", "en-US");
  const headers: Record<string, string> = { accept: "application/json" };
  if (/^[0-9a-f]{32}$/i.test(key)) url.searchParams.set("api_key", key);
  else headers.Authorization = `Bearer ${key}`;
  const r = await fetch(url, { headers });
  if (r.status === 401) {
    useTmdb.setState({ status: "badkey" });
    throw new TmdbKeyError("TMDB didn't accept the key");
  }
  if (!r.ok) throw new Error(`TMDB ${r.status}`);
  return r.json();
}

/** Search candidates for a title (the "Find info" dialog shows these). */
export async function searchTmdb(query: string, kind: Kind, year?: number): Promise<SearchResult[]> {
  const params = { query: cleanQuery(query), include_adult: "false", [kind === "movie" ? "year" : "first_air_date_year"]: year };
  let res = await api<{ results: SearchResult[] }>(`/search/${kind}`, params);
  if (!res.results?.length && year) res = await api(`/search/${kind}`, { query: cleanQuery(query), include_adult: "false" });
  return res.results || [];
}

const kindOf = (t: Title): Kind => (t.kind === "movie" ? "movie" : "tv");

/** A match fixed by hand, stored with the title's videos (any of them, the copy that plays first). */
function savedMatch(t: Title): Match | undefined {
  for (const v of allVideos(t)) {
    const tm = v.file.parts[0]?.meta?.md?.tm;
    if (tm) return { type: kindOf(t), id: tm, manual: true };
  }
  return undefined;
}

const airOf = (a: any): Air | undefined =>
  a?.air_date ? { s: a.season_number, e: a.episode_number, name: a.name || "", date: a.air_date, still: a.still_path || undefined } : undefined;

/** Kept a week; shows still airing a day, or until their next episode's date has come. */
function fresh(i: Info) {
  if (i.v !== INFO_V || (i.type === "tv" && !i.eps)) return false;
  const age = Date.now() - i.at;
  if (i.type === "tv" && i.status && AIRING.includes(i.status)) {
    const today = new Date();
    const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    return age < DAY && !(i.next && i.next.date <= ymd);
  }
  return age < 7 * DAY;
}

/**
 * A title's info, from the device when it's fresh enough. When it can't be looked up again
 * (offline, TMDB down), the older copy is used rather than nothing.
 */
export async function loadInfo(m: Match): Promise<Info> {
  const k = `i:${m.type}:${m.id}`;
  const hit = useTmdb.getState().info[`${m.type}:${m.id}`] || ((await get(k, store).catch(() => undefined)) as Info | undefined);
  if (hit && fresh(hit)) return hit;
  let d: any;
  try {
    d = await api(`/${m.type}/${m.id}`, { append_to_response: m.type === "movie" ? "credits,release_dates,videos" : "credits,content_ratings,videos" });
  } catch (e) {
    // Unreachable: the older copy. A refused key isn't hidden behind it (Settings says so).
    if (hit && !(e instanceof TmdbKeyError)) return hit;
    throw e;
  }
  const bc = d.belongs_to_collection;
  const info: Info = {
    type: m.type, id: m.id, title: d.title || d.name, year: Number((d.release_date || d.first_air_date || "").slice(0, 4)) || undefined,
    overview: d.overview || "", rating: d.vote_count > 20 ? Math.round(d.vote_average * 10) / 10 : undefined,
    genres: (d.genres || []).map((g: any) => g.name), runtime: d.runtime || d.episode_run_time?.[0],
    poster: d.poster_path || undefined, backdrop: d.backdrop_path || undefined, seasons: d.number_of_seasons,
    cast: (d.credits?.cast || []).slice(0, 14).map((c: any) => ({ id: c.id, name: c.name, character: c.character || undefined, photo: c.profile_path || undefined })),
    crew: crewOf(m.type, d),
    collection: bc?.id ? { id: bc.id, name: bc.name, poster: bc.poster_path || undefined, backdrop: bc.backdrop_path || undefined } : undefined,
    status: m.type === "tv" ? d.status || undefined : undefined,
    last: m.type === "tv" ? airOf(d.last_episode_to_air) : undefined,
    next: m.type === "tv" ? airOf(d.next_episode_to_air) : undefined,
    eps: m.type === "tv" ? Object.fromEntries((d.seasons || []).map((x: any) => [x.season_number, x.episode_count || 0])) : undefined,
    certs: certsOf(d),
    trailer: trailerOf(d),
    at: Date.now(),
    v: INFO_V,
  };
  set(k, info, store).catch(() => {});
  return info;
}

/** The best trailer TMDB lists: an official YouTube trailer first, then any trailer, then a teaser. */
function trailerOf(d: any): Info["trailer"] {
  const yt = (d.videos?.results || []).filter((v: any) => v.site === "YouTube" && /^[\w-]{6,20}$/.test(v.key || ""));
  const score = (v: any) => (v.type === "Trailer" ? 4 : v.type === "Teaser" ? 1 : -9) + (v.official ? 2 : 0) + (v.iso_639_1 === "en" ? 1 : 0);
  const best = yt.filter((v: any) => score(v) > 0).sort((a: any, b: any) => score(b) - score(a) || String(b.published_at).localeCompare(String(a.published_at)))[0];
  return best ? { key: best.key, name: best.name || "Trailer" } : undefined;
}

/** Age ratings by country: a film's (its cinema release first), a show's. */
function certsOf(d: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of d.content_ratings?.results || []) if (r.rating?.trim()) out[r.iso_3166_1] = r.rating.trim();
  for (const r of d.release_dates?.results || []) {
    const dates = [...(r.release_dates || [])].sort((a: any, b: any) => (a.type === 3 ? -1 : 0) - (b.type === 3 ? -1 : 0));
    const c = dates.find((x: any) => x.certification?.trim())?.certification?.trim();
    if (c) out[r.iso_3166_1] = c;
  }
  return out;
}

/** A film collection and all its parts (the title page's collection row, the collection page). */
export async function loadCollection(id: number): Promise<CollectionInfo> {
  const k = `c:${id}`;
  const hit = (await get(k, store).catch(() => undefined)) as CollectionInfo | undefined;
  if (hit && Date.now() - hit.at < 7 * DAY) return hit;
  let d: any;
  try {
    d = await api(`/collection/${id}`);
  } catch (e) {
    // Unreachable: the older copy. A refused key isn't hidden behind it (Settings says so).
    if (hit && !(e instanceof TmdbKeyError)) return hit;
    throw e;
  }
  const parts = (d.parts || [])
    .filter((p: any) => !p.adult)
    .map((p: any) => ({
      type: "movie" as const, id: p.id, title: p.title || p.name, date: p.release_date || undefined,
      year: Number((p.release_date || "").slice(0, 4)) || undefined, poster: p.poster_path || undefined, backdrop: p.backdrop_path || undefined, votes: p.vote_count || 0,
    }))
    // In release order; films without a date yet go last.
    .sort((a: any, b: any) => (a.date || "9999").localeCompare(b.date || "9999"));
  const c: CollectionInfo = { id, name: d.name, overview: d.overview || "", poster: d.poster_path || undefined, backdrop: d.backdrop_path || undefined, parts, at: Date.now() };
  set(k, c, store).catch(() => {});
  return c;
}

const CREW_JOBS = ["Director", "Screenplay", "Writer", "Novel", "Story"];

/** Who made it: a film's director and writers, a show's creators. One entry per person, jobs joined. */
function crewOf(type: Kind, d: any): Person[] {
  const by = new Map<number, Person>();
  const add = (c: any, job: string) => {
    const p = by.get(c.id);
    if (p) { if (!p.job!.split(", ").includes(job)) p.job += `, ${job}`; }
    else by.set(c.id, { id: c.id, name: c.name, job, photo: c.profile_path || undefined });
  };
  if (type === "tv") for (const c of d.created_by || []) add(c, "Creator");
  for (const job of CREW_JOBS) for (const c of d.credits?.crew || []) if (c.job === job) add(c, job === "Screenplay" || job === "Story" ? "Writer" : job);
  return [...by.values()].slice(0, 6);
}

/** Someone's page (the cast & crew rows open it). Kept a week on the device. */
export async function loadPerson(id: number): Promise<PersonInfo> {
  const k = `p:${id}`;
  const hit = (await get(k, store).catch(() => undefined)) as PersonInfo | undefined;
  if (hit && Date.now() - hit.at < 7 * DAY) return hit;
  const d: any = await api(`/person/${id}`, { append_to_response: "combined_credits" });
  const seen = new Map<string, Credit>();
  const add = (c: any, role: string | undefined) => {
    if (c.media_type !== "movie" && c.media_type !== "tv") return;
    // Talk shows, award shows and the like list everyone; keep real roles.
    if (c.media_type === "tv" && (c.genre_ids || []).some((g: number) => g === 10767 || g === 10763)) return;
    const key = `${c.media_type}:${c.id}`;
    const prev = seen.get(key);
    if (prev) { if (role && !prev.role?.includes(role)) prev.role = prev.role ? `${prev.role}, ${role}` : role; return; }
    seen.set(key, {
      type: c.media_type, id: c.id, title: c.title || c.name, year: Number((c.release_date || c.first_air_date || "").slice(0, 4)) || undefined,
      poster: c.poster_path || undefined, backdrop: c.backdrop_path || undefined, role, votes: c.vote_count || 0,
    });
  };
  for (const c of d.combined_credits?.cast || []) add(c, c.character || undefined);
  for (const c of d.combined_credits?.crew || []) if (CREW_JOBS.includes(c.job) || c.job === "Creator") add(c, c.job === "Screenplay" ? "Writer" : c.job);
  const p: PersonInfo = {
    id, name: d.name, photo: d.profile_path || undefined, bio: d.biography || "", known: d.known_for_department || undefined,
    born: d.birthday || undefined, died: d.deathday || undefined, place: d.place_of_birth || undefined,
    credits: [...seen.values()].sort((a, b) => b.votes - a.votes),
    at: Date.now(),
  };
  set(k, p, store).catch(() => {});
  return p;
}

const busy = new Set<string>();
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>) {
  if (active >= 3) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

/** Find (or load) a title's TMDB entry and its info. Unsure matches are left for the user. */
export async function resolve(t: Title, force = false) {
  if (!tmdbOn() || busy.has(t.id)) return;
  const st = useTmdb.getState();
  if (!force && t.id in st.matches && (st.matches[t.id] === null || st.info[`${st.matches[t.id]!.type}:${st.matches[t.id]!.id}`])) return;
  busy.add(t.id);
  try {
    await slot(async () => {
      let m: Match | null | undefined = savedMatch(t);
      if (!m) {
        // Under its id, else under an id one of its copies had before they were grouped.
        for (const id of [t.id, ...(t.legacyIds || [])]) {
          const cached = (await get(`m:${id}`, store).catch(() => undefined)) as { m: Match | null; at: number } | undefined;
          if (cached && (cached.m || Date.now() - cached.at < 7 * DAY)) m = cached.m;
          if (m) break;
        }
      }
      if (m === undefined) {
        if (t.cat === "unsorted") m = null;
        else {
          const results = await searchTmdb(t.name, kindOf(t), t.year);
          const pick = pickMatch(results, { name: cleanQuery(t.name), year: t.year, anime: t.cat === "anime" });
          m = pick?.confident ? { type: kindOf(t), id: pick.result.id } : null;
        }
        set(`m:${t.id}`, { m, at: Date.now() }, store).catch(() => {});
      }
      const info = m ? await loadInfo(m) : undefined;
      useTmdb.setState((s) => ({
        matches: { ...s.matches, [t.id]: m ?? null },
        info: info ? { ...s.info, [`${info.type}:${info.id}`]: info } : s.info,
        status: "ok",
        version: s.version + 1,
      }));
    });
  } catch (e) {
    if (!(e instanceof TmdbKeyError)) useTmdb.setState({ status: navigator.onLine === false ? "offline" : useTmdb.getState().status });
  } finally {
    busy.delete(t.id);
  }
}

/** Info for a title (starts the lookup the first time). */
export function useInfo(t: Title | undefined): Info | undefined {
  const m = useTmdb((s) => (t ? s.matches[t.id] : undefined));
  const info = useTmdb((s) => (m ? s.info[`${m.type}:${m.id}`] : undefined));
  const on = useTmdb((s) => s.status !== "off" && s.status !== "badkey");
  useEffect(() => {
    if (t && on) resolve(t);
  }, [t?.id, on]);
  // Switched off (or the key was refused): show only the app's own pictures and names.
  return on ? info : undefined;
}

/**
 * Shows still airing: look up their latest and next episode again when it's due (the calendar
 * page opens), even when the app has been open for days.
 */
export async function refreshAiring(titles: Title[]) {
  if (!tmdbOn()) return;
  const st = useTmdb.getState();
  await Promise.all(titles.filter((t) => t.kind === "show").map(async (t) => {
    const m = st.matches[t.id];
    const old = m ? st.info[`${m.type}:${m.id}`] : undefined;
    if (!m || m.type !== "tv" || !old || fresh(old)) return;
    try {
      const info = await slot(() => loadInfo(m));
      useTmdb.setState((s) => ({ info: { ...s.info, [`tv:${m.id}`]: info }, version: s.version + 1 }));
    } catch {
      /* offline: the older dates stay */
    }
  }));
}

/** Look up every title in the background (Home). */
export function resolveAll(titles: Title[]) {
  if (!tmdbOn()) return;
  for (const t of titles) resolve(t);
}

/** Episode names, overviews and pictures of a season. */
export async function loadSeason(id: number, n: number): Promise<Episode[]> {
  const k = `s:${id}:${n}`;
  const mem = useTmdb.getState().seasons[k];
  if (mem) return mem;
  const hit = (await get(k, store).catch(() => undefined)) as { eps: Episode[]; at: number } | undefined;
  let eps = hit && Date.now() - hit.at < 7 * DAY ? hit.eps : undefined;
  if (!eps) {
    const d: any = await api(`/tv/${id}/season/${n}`);
    eps = (d.episodes || []).map((e: any) => ({ e: e.episode_number, name: e.name, overview: e.overview || "", still: e.still_path || undefined, runtime: e.runtime || undefined }));
    set(k, { eps, at: Date.now() }, store).catch(() => {});
  }
  useTmdb.setState((s) => ({ seasons: { ...s.seasons, [k]: eps! } }));
  return eps!;
}

/** A show's seasons: number, name and episode count (to place episodes whose name doesn't say the season). */
export async function loadSeasons(id: number): Promise<{ n: number; name: string; episodes: number }[]> {
  const k = `ss:${id}`;
  const hit = (await get(k, store).catch(() => undefined)) as { list: { n: number; name: string; episodes: number }[]; at: number } | undefined;
  if (hit && Date.now() - hit.at < 7 * DAY) return hit.list;
  const d: any = await api(`/tv/${id}`);
  const list = (d.seasons || []).map((x: any) => ({ n: x.season_number, name: x.name || "", episodes: x.episode_count || 0 }));
  set(k, { list, at: Date.now() }, store).catch(() => {});
  return list;
}

/** Fix a title's match by hand (or clear it with null); saved with the title for every device. */
export async function setMatch(t: Title, result: SearchResult | null) {
  const m: Match | null = result ? { type: kindOf(t), id: result.id, manual: true } : null;
  // Every copy of a movie gets it (copies with different matches would be two films). A show: its first video.
  // (Copies shared with you can't be changed: the match is kept on this device only.)
  const own = (v: Video) => !isShared(v.file);
  for (const v of t.kind === "movie" ? allVideos(t).filter(own) : t.videos.filter(own).slice(0, 1)) {
    const f = v.file;
    const md = { ...(f.parts[0]?.meta?.md || {}) };
    if ((m ? md.tm === m.id : md.tm === undefined)) continue;
    if (m) md.tm = m.id;
    else delete md.tm;
    await setMediaDetails(f, md);
  }
  // Other videos of the title might carry an older match: the first one wins from now on.
  await set(`m:${t.id}`, { m, at: Date.now() }, store).catch(() => {});
  const info = m ? await loadInfo(m) : undefined;
  useTmdb.setState((s) => ({ matches: { ...s.matches, [t.id]: m }, info: info ? { ...s.info, [`${info.type}:${info.id}`]: info } : s.info, version: s.version + 1 }));
}

/** A movie's id changed (the copy it was known by was removed): its match goes with it. */
export async function moveMatch(from: string, to: string) {
  if (from === to) return;
  const cached = await get(`m:${from}`, store).catch(() => undefined);
  if (cached && !(await get(`m:${to}`, store).catch(() => undefined))) await set(`m:${to}`, cached, store).catch(() => {});
  useTmdb.setState((s) => (from in s.matches && !(to in s.matches) ? { matches: { ...s.matches, [to]: s.matches[from] } } : s));
}

export function setTmdbKey(key: string) {
  if (key.trim()) localStorage.setItem(KEY, key.trim());
  else localStorage.removeItem(KEY);
  useTmdb.setState({ status: tmdbOn() ? "ok" : "off", matches: {} });
}

export function setTmdbOff(off: boolean) {
  if (off) localStorage.setItem(OFF, "1");
  else localStorage.removeItem(OFF);
  useTmdb.setState({ status: tmdbOn() ? "ok" : "off" });
}

/** Check a key (Settings). */
export async function testKey(): Promise<boolean> {
  try {
    await api("/configuration");
    useTmdb.setState({ status: "ok" });
    return true;
  } catch {
    return false;
  }
}
