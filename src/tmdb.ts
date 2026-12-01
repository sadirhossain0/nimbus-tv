/**
 * Movie and show info from TMDB (posters, backdrops, overview, rating, genres, cast, episode names).
 * An overlay on the library: titles keep their own ids and names. Automatic matches are kept on
 * this device; a match fixed by hand is saved with the title (md.tm on its first video) so every
 * device uses it. "This product uses the TMDB API but is not endorsed or certified by TMDB."
 */
import { NS } from "@config";
import { setMediaDetails } from "@core/library";
import { createStore, get, set } from "idb-keyval";
import { useEffect } from "react";
import { create } from "zustand";
import type { Title } from "./model";
import { type SearchResult, cleanQuery, pickMatch } from "./tmdbMatch";

const KEY = `${NS}-tmdb-key`;
const OFF = `${NS}-tmdb-off`;
const store = createStore(`${NS}-tmdb`, "cache");
const DAY = 86400000;

export type Kind = "movie" | "tv";
export interface Match { type: Kind; id: number; manual?: boolean }
export interface Person { name: string; character?: string; photo?: string }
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
  seasons?: number;
  at: number;
}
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

/** A match fixed by hand, stored with the title's videos (any of them). */
function savedMatch(t: Title): Match | undefined {
  for (const v of t.videos) {
    const tm = v.file.parts[0]?.meta?.md?.tm;
    if (tm) return { type: kindOf(t), id: tm, manual: true };
  }
  return undefined;
}

async function loadInfo(m: Match): Promise<Info> {
  const k = `i:${m.type}:${m.id}`;
  const hit = useTmdb.getState().info[`${m.type}:${m.id}`] || ((await get(k, store).catch(() => undefined)) as Info | undefined);
  if (hit && Date.now() - hit.at < 7 * DAY) return hit;
  const d: any = await api(`/${m.type}/${m.id}`, { append_to_response: "credits" });
  const info: Info = {
    type: m.type, id: m.id, title: d.title || d.name, year: Number((d.release_date || d.first_air_date || "").slice(0, 4)) || undefined,
    overview: d.overview || "", rating: d.vote_count > 20 ? Math.round(d.vote_average * 10) / 10 : undefined,
    genres: (d.genres || []).map((g: any) => g.name), runtime: d.runtime || d.episode_run_time?.[0],
    poster: d.poster_path || undefined, backdrop: d.backdrop_path || undefined, seasons: d.number_of_seasons,
    cast: (d.credits?.cast || []).slice(0, 14).map((c: any) => ({ name: c.name, character: c.character, photo: c.profile_path || undefined })),
    at: Date.now(),
  };
  set(k, info, store).catch(() => {});
  return info;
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
        const cached = (await get(`m:${t.id}`, store).catch(() => undefined)) as { m: Match | null; at: number } | undefined;
        if (cached && (cached.m || Date.now() - cached.at < 7 * DAY)) m = cached.m;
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

/** Fix a title's match by hand (or clear it with null); saved with the title for every device. */
export async function setMatch(t: Title, result: SearchResult | null) {
  const first = t.videos[0]?.file;
  const m: Match | null = result ? { type: kindOf(t), id: result.id, manual: true } : null;
  if (first) {
    const md = { ...(first.parts[0]?.meta?.md || {}) };
    if (m) md.tm = m.id;
    else delete md.tm;
    await setMediaDetails(first, md);
  }
  // Other videos of the title might carry an older match: the first one wins from now on.
  await set(`m:${t.id}`, { m, at: Date.now() }, store).catch(() => {});
  const info = m ? await loadInfo(m) : undefined;
  useTmdb.setState((s) => ({ matches: { ...s.matches, [t.id]: m }, info: info ? { ...s.info, [`${info.type}:${info.id}`]: info } : s.info, version: s.version + 1 }));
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
