/**
 * Trakt (trakt.tv): what you watch here is scrobbled there, watched marks go both ways, and your
 * Trakt watchlist shows up in the app. Sign-in is Trakt's device code (type a code at
 * trakt.tv/activate on a phone): no password here, nothing to type with a remote. Each device
 * connects for itself; the sign-in stays on the device (it isn't part of settings backups).
 */
import { APP_VERSION, NS } from "@config";
import { create } from "zustand";
import { isFinished, runtimeOf, type Title, type Video } from "./model";
import { isMain, MAIN } from "./profiles";
import { saveManyLocalProgress, type Progress } from "./progress";
import { useTmdb } from "./tmdb";

const API = "https://api.trakt.tv";
const AUTH = "https://auth.trakt.tv";
const REDIRECT = "urn:ietf:wg:oauth:2.0:oob";
const KEY = `${NS}-trakt`;
const ID_KEY = `${NS}-trakt-id`;
const DAY = 86_400_000;

/** The app's Trakt Client ID: built in (release builds), or set on this device. */
export const traktClientId = () => (localStorage.getItem(ID_KEY) || (import.meta as any).env?.VITE_TRAKT_ID || "").trim();
export const traktAvailable = () => !!traktClientId();

interface Saved {
  access: string;
  refresh: string;
  /** When the access token runs out (ms). */
  expires: number;
  user?: string;
  scrobble: boolean;
  history: boolean;
  lastSync?: number;
}
export interface WatchItem { type: "movie" | "tv"; tmdb: number; title: string; year?: number }

function load(): Saved | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "null");
  } catch {
    return null;
  }
}

export const useTrakt = create<{ saved: Saved | null; syncing: boolean; error: string; watchlist: WatchItem[] | null; expired: boolean }>(() => ({
  saved: load(),
  syncing: false,
  error: "",
  watchlist: null,
  expired: false,
}));
const S = () => useTrakt.getState();

function save(saved: Saved | null) {
  try {
    if (saved) localStorage.setItem(KEY, JSON.stringify(saved));
    else localStorage.removeItem(KEY);
  } catch {}
  useTrakt.setState({ saved });
}
const patch = (p: Partial<Saved>) => S().saved && save({ ...S().saved!, ...p });
/** Connected and working, for the first profile: Trakt is one account, so other profiles don't sync or scrobble. */
export const traktOn = () => traktAvailable() && !!S().saved && !S().expired && isMain();
export const setTraktPref = (p: Partial<Pick<Saved, "scrobble" | "history">>) => patch(p);

const tokens = (r: any, user?: string): Saved => ({
  access: r.access_token,
  refresh: r.refresh_token,
  expires: ((r.created_at || Date.now() / 1000) + (r.expires_in || 7 * 86400)) * 1000,
  user,
  scrobble: S().saved?.scrobble ?? true,
  history: S().saved?.history ?? true,
  lastSync: S().saved?.lastSync,
});

async function post(url: string, body: unknown) {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

// ---- sign-in (device code) -----------------------------------------------------------------

export interface DeviceCode { device_code: string; user_code: string; verification_url: string; expires_in: number; interval: number }

export async function startSignIn(): Promise<DeviceCode> {
  const r = await post(`${AUTH}/oauth/device/code`, { client_id: traktClientId() });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 401 ? "Trakt didn't accept this app's ID." : `Trakt answered ${r.status}.`);
  return r.json();
}

/** Waits until the code is approved on trakt.tv (or refused, or runs out). */
export async function finishSignIn(code: DeviceCode, signal: AbortSignal): Promise<void> {
  let wait = Math.max(1, code.interval || 5) * 1000;
  const until = Date.now() + (code.expires_in || 600) * 1000;
  while (Date.now() < until) {
    await new Promise((res) => setTimeout(res, wait));
    if (signal.aborted) throw new Error("Cancelled.");
    const r = await post(`${AUTH}/oauth/device/token`, { code: code.device_code, client_id: traktClientId() });
    if (r.status === 200) {
      const saved = tokens(await r.json());
      save(saved);
      useTrakt.setState({ expired: false, error: "" });
      const me = await api<any>("/users/settings").catch(() => null);
      if (me?.user) patch({ user: me.user.name || me.user.username });
      return;
    }
    if (r.status === 400) continue; // not approved yet
    if (r.status === 429) {
      wait += 1000;
      continue;
    }
    throw new Error(r.status === 418 ? "The code was declined on Trakt." : r.status === 410 ? "The code ran out. Try again." : r.status === 409 ? "That code was already used. Try again." : `Trakt answered ${r.status}.`);
  }
  throw new Error("The code ran out. Try again.");
}

export async function disconnectTrakt() {
  const saved = S().saved;
  save(null);
  useTrakt.setState({ watchlist: null, expired: false, error: "" });
  if (saved) post(`${AUTH}/oauth/revoke`, { token: saved.access, client_id: traktClientId() }).catch(() => {});
}

// ---- API -----------------------------------------------------------------------------------

let refreshing: Promise<boolean> | null = null;
function refresh(): Promise<boolean> {
  refreshing ||= (async () => {
    const saved = S().saved;
    if (!saved) return false;
    const r = await post(`${AUTH}/oauth/token`, { refresh_token: saved.refresh, client_id: traktClientId(), redirect_uri: REDIRECT, grant_type: "refresh_token" }).catch(() => null);
    if (r?.ok) {
      save(tokens(await r.json(), saved.user));
      return true;
    }
    // Refused (not just offline): the sign-in has to be done again.
    if (r && (r.status === 400 || r.status === 401)) useTrakt.setState({ expired: true });
    return false;
  })().finally(() => (refreshing = null));
  return refreshing;
}

export async function api<T>(path: string, body?: unknown, retried = false): Promise<T> {
  let saved = S().saved;
  if (!saved) throw new Error("Not connected to Trakt.");
  if (saved.expires - Date.now() < DAY) {
    await refresh();
    saved = S().saved!;
  }
  const r = await fetch(API + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "trakt-api-version": "2", "trakt-api-key": traktClientId(), Authorization: `Bearer ${saved.access}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 401 && !retried && (await refresh())) return api(path, body, true);
  if (r.status === 401) useTrakt.setState({ expired: true });
  if (!r.ok) throw new Error(`Trakt answered ${r.status}.`);
  return r.status === 204 ? (undefined as T) : r.json();
}

// ---- what a title is on Trakt ----------------------------------------------------------------

function ids(t: Title) {
  const m = useTmdb.getState().matches[t.id];
  return m ? { ids: { tmdb: m.id } } : { title: t.name, ...(t.year ? { year: t.year } : {}) };
}
/** The movie, or the show and episode, as Trakt names it (by TMDB id when known). */
export function traktItem(t: Title, v: Video): Record<string, unknown> | null {
  if (t.cat === "unsorted") return null;
  if (t.kind === "movie") return { movie: ids(t) };
  if (v.episode === undefined) return null;
  return { show: ids(t), episode: { season: v.season ?? 1, number: v.episode } };
}

/**
 * Scrobbling for one playback: start when it plays, pause when it pauses, stop when it ends or you
 * leave (Trakt counts it as watched from 80%). Repeats of the same step aren't sent.
 */
export function scrobbler(t: Title, v: Video) {
  let state: "idle" | "playing" | "paused" | "stopped" = "idle";
  const send = (action: string, pct: number) => {
    const item = traktOn() && S().saved?.scrobble ? traktItem(t, v) : null;
    if (!item) return;
    api(`/scrobble/${action}`, { ...item, progress: Math.min(100, Math.max(0, Math.round(pct * 100) / 100)), app_version: APP_VERSION }).catch(() => {});
  };
  return {
    playing(pct: number) {
      if (state === "playing" || state === "stopped") return;
      state = "playing";
      send("start", pct);
    },
    paused(pct: number) {
      if (state !== "playing") return;
      state = "paused";
      send("pause", pct);
    },
    stopped(pct: number) {
      if (state === "idle" || state === "stopped") return;
      state = "stopped";
      send("stop", pct);
    },
  };
}

// ---- watched marks, both ways; the watchlist -------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s?: string) => (s ? Date.parse(s) || 0 : 0);

/**
 * Marks watched on Trakt become watched here (unless you've watched further here since), and
 * movies and episodes finished here that Trakt doesn't have yet are added to your Trakt history.
 */
export async function syncTrakt(titles: Title[]) {
  if (!traktOn() || S().syncing) return;
  useTrakt.setState({ syncing: true, error: "" });
  try {
    if (S().saved?.history !== false) {
      const [movies, shows] = await Promise.all([api<any[]>("/sync/watched/movies"), api<any[]>("/sync/watched/shows")]);
      const movieAt = new Map<number, number>(movies.filter((x) => x.movie?.ids?.tmdb).map((x) => [x.movie.ids.tmdb, ms(x.last_watched_at)]));
      const epAt = new Map<string, number>();
      for (const s of shows) {
        const id = s.show?.ids?.tmdb;
        if (!id) continue;
        for (const se of s.seasons || []) for (const e of se.episodes || []) epAt.set(`${id}:${se.number}:${e.number}`, ms(e.last_watched_at) || ms(s.last_watched_at));
      }
      const matches = useTmdb.getState().matches;
      const marks: Record<string, Progress> = {};
      const send = { movies: [] as any[], shows: new Map<number, Map<number, any[]>>() };
      const mark = (v: Video, at: number) => {
        const d = Math.round(runtimeOf(v)) || 1;
        marks[v.file.key] = { t: d, d, at };
      };
      for (const t of titles) {
        const m = matches[t.id];
        if (!m || t.cat === "unsorted") continue;
        for (const v of t.videos) {
          const there = t.kind === "movie" ? (m.type === "movie" ? movieAt.get(m.id) : undefined) : m.type === "tv" && v.episode !== undefined ? epAt.get(`${m.id}:${v.season ?? 1}:${v.episode}`) : undefined;
          if (t.kind === "show" && v.episode === undefined) continue;
          const here = v.progress;
          if (there !== undefined && !isFinished(here) && (!here || (here.at || 0) < there)) mark(v, there || Date.now());
          else if (there === undefined && isFinished(here)) {
            if (t.kind === "movie") send.movies.push({ ids: { tmdb: m.id }, watched_at: iso(here!.at || Date.now()) });
            else {
              const seasons = send.shows.get(m.id) || new Map<number, any[]>();
              const s = v.season ?? 1;
              seasons.set(s, [...(seasons.get(s) || []), { number: v.episode, watched_at: iso(here!.at || Date.now()) }]);
              send.shows.set(m.id, seasons);
            }
          }
        }
      }
      if (Object.keys(marks).length) saveManyLocalProgress(marks, MAIN);
      const out = [...send.shows].map(([tmdb, seasons]) => ({ ids: { tmdb }, seasons: [...seasons].map(([number, episodes]) => ({ number, episodes })) }));
      if (send.movies.length || out.length) await api("/sync/history", { movies: send.movies, shows: out });
    }
    await loadWatchlist();
    patch({ lastSync: Date.now() });
  } catch (e: any) {
    useTrakt.setState({ error: navigator.onLine === false ? "You're offline." : String(e?.message || e) });
  } finally {
    useTrakt.setState({ syncing: false });
  }
}

export async function loadWatchlist() {
  const [movies, shows] = await Promise.all([api<any[]>("/sync/watchlist/movies"), api<any[]>("/sync/watchlist/shows")]);
  const item = (type: "movie" | "tv", x: any): WatchItem | null => (x?.ids?.tmdb ? { type, tmdb: x.ids.tmdb, title: x.title, year: x.year || undefined } : null);
  useTrakt.setState({ watchlist: [...movies.map((x) => item("movie", x.movie)), ...shows.map((x) => item("tv", x.show))].filter(Boolean) as WatchItem[] });
}

/** Add a title to your Trakt watchlist, or take it off. */
export async function setOnWatchlist(t: Title, on: boolean) {
  const m = useTmdb.getState().matches[t.id];
  if (!m) return;
  const key = m.type === "movie" ? "movies" : "shows";
  await api(on ? "/sync/watchlist" : "/sync/watchlist/remove", { [key]: [{ ids: { tmdb: m.id } }] });
  const list = (S().watchlist || []).filter((x) => !(x.type === m.type && x.tmdb === m.id));
  useTrakt.setState({ watchlist: on ? [...list, { type: m.type, tmdb: m.id, title: t.name, year: t.year }] : list });
}

/** Synced when the app opens (at most every 6 hours), and watchlist loaded. */
let autoDone = false;
export function autoSyncTrakt(titles: Title[]) {
  if (autoDone || !traktOn() || !titles.length) return;
  // TMDB matches decide what's what: wait for them a little.
  const matched = titles.filter((t) => t.cat !== "unsorted" && useTmdb.getState().matches[t.id]).length;
  if (!matched) return;
  autoDone = true;
  if (Date.now() - (S().saved?.lastSync || 0) > 6 * 3_600_000) syncTrakt(titles);
  else loadWatchlist().catch(() => {});
}
