/**
 * Subtitles from OpenSubtitles.com: search for the movie or episode (by its TMDB id, else its name),
 * best matches first (made for this very file, by its hash), download one and keep it in Telegram as
 * a subtitle of the video, so every device has it from then on.
 *
 * Called straight from the app: the API allows browsers (CORS) and asks browser clients to name
 * themselves in X-User-Agent. Searching is free; downloads count against a daily quota.
 */
import { APP_VERSION, NS } from "@config";
import { uploadSmall } from "@core/library";
import { readRange } from "@core/reader";
import type { CloudFile } from "@core/types";
import type { Title, Video } from "./model";
import { useTmdb } from "./tmdb";

const API = "https://api.opensubtitles.com/api/v1";
const KEY_KEY = `${NS}-os-key`;

/** The app's API key: built in (release builds), or set on this device in Settings. */
export const osKey = () => (localStorage.getItem(KEY_KEY) || (import.meta as any).env?.VITE_OPENSUBTITLES_KEY || "").trim();
export const osAvailable = () => !!osKey();
export const osKeyBuiltIn = () => !!((import.meta as any).env?.VITE_OPENSUBTITLES_KEY || "").trim();
/** A key of your own set on this device (used instead of the built-in one). */
export const osOwnKey = () => !!(localStorage.getItem(KEY_KEY) || "").trim();
export function setOsKey(key: string) {
  if (key.trim()) localStorage.setItem(KEY_KEY, key.trim());
  else localStorage.removeItem(KEY_KEY);
}

export const OS_LANGS: Record<string, string> = {
  en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", "pt-pt": "Portuguese", "pt-br": "Portuguese (Brazil)",
  nl: "Dutch", pl: "Polish", ru: "Russian", tr: "Turkish", ar: "Arabic", hi: "Hindi", bn: "Bengali", id: "Indonesian",
  ja: "Japanese", ko: "Korean", "zh-cn": "Chinese (simplified)", "zh-tw": "Chinese (traditional)", sv: "Swedish", da: "Danish",
  no: "Norwegian", fi: "Finnish", el: "Greek", he: "Hebrew", ro: "Romanian", hu: "Hungarian", cs: "Czech", uk: "Ukrainian",
  vi: "Vietnamese", th: "Thai", fa: "Persian", ms: "Malay",
};
const THREE: Record<string, string> = {
  eng: "en", spa: "es", fre: "fr", fra: "fr", ger: "de", deu: "de", ita: "it", por: "pt-pt", dut: "nl", nld: "nl", pol: "pl", rus: "ru",
  tur: "tr", ara: "ar", hin: "hi", ben: "bn", ind: "id", jpn: "ja", kor: "ko", chi: "zh-cn", zho: "zh-cn", swe: "sv", dan: "da",
  nor: "no", fin: "fi", gre: "el", ell: "el", heb: "he", rum: "ro", ron: "ro", hun: "hu", cze: "cs", ces: "cs", ukr: "uk",
  vie: "vi", tha: "th", per: "fa", fas: "fa", may: "ms", msa: "ms",
};
/** A language as OpenSubtitles writes it ("eng", "pt-BR", "en-US" → "en", "pt-br", "en"), or "" if unknown. */
export function osLang(code?: string | null): string {
  const c = (code || "").toLowerCase().replace("_", "-");
  if (!c || c === "und") return "";
  if (OS_LANGS[c]) return c;
  if (THREE[c]) return THREE[c];
  if (c === "pt") return "pt-pt";
  if (c.startsWith("zh")) return /tw|hk|hant/.test(c) ? "zh-tw" : "zh-cn";
  const two = c.slice(0, 2);
  return OS_LANGS[two] ? two : "";
}

class OsError extends Error {}

/** The API answers 301 to queries whose parameters aren't in alphabetical order; spaces as "+". */
function query(params: Record<string, string | number | undefined>) {
  return Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${encodeURIComponent(String(params[k]).toLowerCase()).replace(/%20/g, "+")}`)
    .join("&");
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const key = osKey();
  if (!key) throw new OsError("Subtitle search needs an OpenSubtitles API key (Settings → Subtitles online).");
  let r: Response;
  try {
    r = await fetch(API + path, {
      method: body ? "POST" : "GET",
      headers: { "Api-Key": key, "X-User-Agent": `NimbusTV v${APP_VERSION}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new OsError(navigator.onLine === false ? "You're offline." : "OpenSubtitles can't be reached right now. Try again in a moment.");
  }
  const data: any = await r.json().catch(() => null);
  if (r.ok) return data as T;
  const said = String(data?.message || data?.errors?.[0] || "").trim();
  if (r.status === 401 || r.status === 403) throw new OsError("OpenSubtitles didn't accept the API key. Check it in Settings → Subtitles online.");
  if (r.status === 406 || r.status === 429) throw new OsError(said ? `No downloads left for today. ${said}` : "Too many requests to OpenSubtitles. Try again later.");
  throw new OsError(said || `OpenSubtitles answered with an error (${r.status}).`);
}

// ---- the file's hash: size + the first and last 64 KB summed as 64-bit numbers ------------------

const CHUNK = 65536;
const hashes = new Map<string, string>();

/** OpenSubtitles' hash of a video (finds subtitles made for this exact release). Undefined if it can't be read. */
export async function videoHash(file: CloudFile): Promise<string | undefined> {
  if (hashes.has(file.key)) return hashes.get(file.key);
  if (file.size < CHUNK * 2 || file.vault) return undefined;
  try {
    const [head, tail] = await Promise.all([readRange(file, 0, CHUNK), readRange(file, file.size - CHUNK, file.size)]);
    if (head.length < CHUNK || tail.length < CHUNK) return undefined;
    let sum = BigInt(file.size);
    for (const b of [head, tail]) {
      const view = new DataView(b.buffer, b.byteOffset, CHUNK);
      for (let i = 0; i < CHUNK; i += 8) sum += view.getBigUint64(i, true);
    }
    const hex = (sum & 0xffffffffffffffffn).toString(16).padStart(16, "0");
    hashes.set(file.key, hex);
    return hex;
  } catch {
    return undefined;
  }
}

// ---- search --------------------------------------------------------------------------------

export interface OsResult {
  fileId: number;
  lang: string;
  release: string;
  downloads: number;
  /** For the hard of hearing (sound descriptions). */
  hi: boolean;
  /** Made for this exact file (same hash). */
  match: boolean;
  /** Translated by a machine or AI. */
  machine: boolean;
  trusted: boolean;
}

/** What to search for: the movie, or the episode of the show. */
function target(t: Title, v: Video): Record<string, string | number | undefined> {
  const m = useTmdb.getState().matches[t.id];
  const ep = t.kind === "show" ? { season_number: v.season ?? 1, episode_number: v.episode } : {};
  if (m?.type === "movie" && t.kind === "movie") return { tmdb_id: m.id };
  if (m?.type === "tv" && t.kind === "show" && v.episode !== undefined) return { parent_tmdb_id: m.id, ...ep };
  return { query: t.name, year: t.kind === "movie" ? t.year : undefined, type: t.kind === "movie" ? "movie" : "episode", ...ep };
}

/** Is this result for the movie or episode asked about? (A hash also brings up other videos that share it.) */
function forTarget(want: Record<string, string | number | undefined>, f: any): boolean {
  if (!f) return false;
  if (want.tmdb_id !== undefined) return f.tmdb_id === want.tmdb_id;
  if (want.season_number !== undefined && (f.season_number !== want.season_number || f.episode_number !== want.episode_number)) return false;
  if (want.parent_tmdb_id !== undefined) return f.parent_tmdb_id === want.parent_tmdb_id;
  return true;
}

export async function searchSubtitles(t: Title, v: Video, langs: string[]): Promise<OsResult[]> {
  const moviehash = await videoHash(v.file);
  const want = target(t, v);
  const res = await call<{ data: any[] }>(`/subtitles?${query({ ...want, languages: [...langs].sort().join(","), moviehash })}`);
  const out: OsResult[] = [];
  for (const d of res?.data || []) {
    const a = d.attributes || {};
    const f = a.files?.[0];
    if (!f?.file_id || (a.nb_cd && a.nb_cd > 1)) continue; // split into CDs: not for one video file
    if (!forTarget(want, a.feature_details)) continue;
    out.push({
      fileId: f.file_id,
      lang: String(a.language || "").toLowerCase(),
      release: String(a.release || f.file_name || "Subtitles").trim(),
      downloads: a.download_count || 0,
      hi: !!a.hearing_impaired,
      match: !!a.moviehash_match,
      machine: !!(a.machine_translated || a.ai_translated),
      trusted: !!a.from_trusted,
    });
  }
  // Made for this file first, then people's own work before machine translations, then the most used.
  const score = (r: OsResult) => (r.match ? 4 : 0) + (r.machine ? 0 : 2) + (r.trusted ? 1 : 0);
  return out.sort((a, b) => score(b) - score(a) || b.downloads - a.downloads);
}

/** Download one and keep it in Telegram next to the video. Returns the new subtitle file's key. */
export async function saveSubtitle(v: Video, r: OsResult): Promise<{ key: string; label: string; remaining?: number }> {
  const d = await call<{ link: string; file_name?: string; remaining?: number }>("/download", { file_id: r.fileId });
  let text: string;
  try {
    const res = await fetch(d.link);
    if (!res.ok) throw new Error(String(res.status));
    text = await res.text();
  } catch {
    throw new OsError("The subtitle file couldn't be downloaded. Try again, or pick another.");
  }
  if (!text.trim()) throw new OsError("That subtitle file is empty. Pick another.");
  const label = `${OS_LANGS[r.lang] || r.lang}${r.hi ? " SDH" : ""} · OpenSubtitles`;
  const base = v.file.name.replace(/\.[^.]+$/, "");
  const vtt = /^WEBVTT/.test(text.replace(/^﻿/, ""));
  const raw = await uploadSmall(new Blob([text], { type: vtt ? "text/vtt" : "text/plain" }), `${base}.${r.lang}.opensubtitles.${vtt ? "vtt" : "srt"}`, vtt ? "text/vtt" : "text/plain", {
    v: 1, p: v.file.folder, as: { of: v.ref, k: "sub", lang: r.lang, label },
  });
  return { key: `m:${raw.src}:${raw.id}`, label, remaining: d.remaining };
}

// ---- what a video is, from its fingerprint ---------------------------------------------------

export interface HashMatch {
  kind: "movie" | "show";
  title: string;
  year?: number;
  /** TMDB id of the film, or of the show for an episode. */
  tm?: number;
  season?: number;
  episode?: number;
  episodeName?: string;
}

/**
 * Which film or episode this exact file is, by its OpenSubtitles hash (how Plex and Kodi match a
 * file by its content). Only when every subtitle made for this hash says the same thing: a hash
 * can also bring up other videos.
 */
export async function identifyByHash(file: CloudFile, hash?: string): Promise<HashMatch | null> {
  if (!osAvailable()) return null;
  const moviehash = hash || (await videoHash(file));
  if (!moviehash) return null;
  const res = await call<{ data: any[] }>(`/subtitles?${query({ moviehash })}`);
  const seen = new Map<string, HashMatch>();
  for (const d of res?.data || []) {
    const a = d.attributes || {};
    const f = a.feature_details;
    if (!a.moviehash_match || !f) continue;
    const ep = /episode/i.test(f.feature_type || "") || f.episode_number != null;
    const m: HashMatch = ep
      ? { kind: "show", title: String(f.parent_title || f.title || "").trim(), tm: f.parent_tmdb_id || undefined, season: f.season_number ?? 1, episode: f.episode_number ?? undefined, episodeName: f.title || undefined, year: f.year || undefined }
      : { kind: "movie", title: String(f.title || f.movie_name || "").trim(), tm: f.tmdb_id || undefined, year: f.year || undefined };
    if (!m.title) continue;
    seen.set(m.kind === "show" ? `s:${m.tm || m.title.toLowerCase()}:${m.season}:${m.episode}` : `m:${m.tm || m.title.toLowerCase()}`, m);
  }
  return seen.size === 1 ? [...seen.values()][0] : null;
}
