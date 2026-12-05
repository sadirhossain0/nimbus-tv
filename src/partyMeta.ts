/**
 * Watch together: what a party's lines say, which video they mean on this side, and how a player
 * follows them. Pure functions (no Telegram, no React).
 *
 * A party is a small Telegram group. Each device writes short lines into it: a readable sentence for
 * anyone who opens the group in Telegram, then the app's part after PARTY_TAG. Lines are read through
 * an allowlist, field by field (they're other people's text).
 */
import type { CloudFile, PartyMessage } from "@core/types";
import type { Title, Video } from "./model";
import { copiesOf } from "./model";

export const PARTY_TAG = "nimbus-party:";

/**
 * hi: joined (asks for the state); st: play/pause/position (and which video: `w`); hb: still playing
 * here, at `at` (only to correct drift); bye: left; end: the party is over; about: the first line.
 */
export type PartyEv = "hi" | "st" | "hb" | "bye" | "end" | "about";
const EVS = new Set<PartyEv>(["hi", "st", "hb", "bye", "end", "about"]);

/** Which video: the sender's file key, and what else lets someone else's app find its own copy. */
export interface What {
  /**
   * The sender's file key: the same for everyone in one shared library, and on the sender's other
   * devices. (An own file's key is only unique in its account: "m:main:4" is someone else's too.)
   */
  k: string;
  /** The sender's Telegram account (the others in the group see it anyway). */
  u?: string;
  /** The original message ("main:123"): a shared copy's origin, or the sender's own file. */
  so?: string;
  /** Share channels this video is in on the sender's side (theirs, or the one it came from). */
  ch?: string[];
  /** TMDB id, and whether it's a movie or a show. */
  tm?: number;
  tt?: "movie" | "tv";
  s?: number;
  e?: number;
  /** Length (s). */
  d?: number;
  /** Title name and year (for messages). */
  n: string;
  y?: number;
}

export interface PartyEvent {
  v: 1;
  ev: PartyEv;
  /** Sender's device (random, kept on the device). */
  d: string;
  /** Sender's name (first name, or their profile's). */
  n: string;
  /** Playing (st, hb). */
  pl?: boolean;
  /** Position (s). */
  at?: number;
  w?: What;
  /** A state sent in answer to this device's hi. */
  to?: string;
}

export interface Received extends PartyEvent {
  id: number;
  date: number;
}

const str = (v: unknown, max = 200) => (typeof v === "string" && v.length <= max ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : undefined);
const pos = (v: unknown) => {
  const n = num(v);
  return n !== undefined && n >= 0 && n < 1e6 ? n : undefined;
};

function cleanWhat(w: unknown): What | undefined {
  if (!w || typeof w !== "object") return undefined;
  const x = w as any;
  const k = str(x.k, 120);
  const n = str(x.n, 200);
  if (!k || n === undefined) return undefined;
  const out: What = { k, n };
  const u = str(x.u, 40);
  if (u) out.u = u;
  const so = str(x.so, 60);
  if (so) out.so = so;
  if (Array.isArray(x.ch)) {
    const ch = x.ch.filter((c: unknown) => typeof c === "string" && /^\d{1,20}$/.test(c)).slice(0, 20);
    if (ch.length) out.ch = ch;
  }
  const tm = num(x.tm);
  if (tm && tm > 0) out.tm = tm;
  if (x.tt === "movie" || x.tt === "tv") out.tt = x.tt;
  for (const f of ["s", "e", "d", "y"] as const) {
    const v = pos(x[f]);
    if (v !== undefined) out[f] = v;
  }
  return out;
}

/** A party line, read through the allowlist; null when it isn't one of ours or doesn't make sense. */
export function readParty(m: PartyMessage): Received | null {
  if (typeof m.text !== "string") return null;
  const i = m.text.lastIndexOf(PARTY_TAG);
  if (i < 0) return null;
  let x: any;
  try {
    x = JSON.parse(m.text.slice(i + PARTY_TAG.length).trim());
  } catch {
    return null;
  }
  if (!x || x.v !== 1 || !EVS.has(x.ev)) return null;
  const d = str(x.d, 40);
  if (!d) return null;
  const out: Received = { v: 1, ev: x.ev, d, n: (str(x.n, 60) || "Someone").trim() || "Someone", id: m.id, date: m.date };
  if (typeof x.pl === "boolean") out.pl = x.pl;
  const at = pos(x.at);
  if (at !== undefined) out.at = at;
  const w = cleanWhat(x.w);
  if (w) out.w = w;
  const to = str(x.to, 40);
  if (to) out.to = to;
  if ((out.ev === "st" || out.ev === "hb") && (out.at === undefined || out.pl === undefined)) return null;
  return out;
}

/** 4210 → "1:10:10"; 75 → "1:15". */
export function clock(s: number) {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

const label = (w: What) => `${w.n}${w.s !== undefined && w.e !== undefined ? ` S${w.s}E${w.e}` : w.y ? ` (${w.y})` : ""}`;

/** The readable sentence in front of a line (what people see if they open the group in Telegram). */
export function lineOf(e: PartyEvent, app: string): string {
  switch (e.ev) {
    case "about":
      return `🍿 ${e.n} started a watch party${e.w ? `: ${label(e.w)}` : ""}. Join it in ${app} with this group's invite link; ${app} keeps everyone's video in step.`;
    case "hi":
      return `👋 ${e.n} joined`;
    case "bye":
      return `👋 ${e.n} left`;
    case "end":
      return `🛑 ${e.n} ended the watch party`;
    case "hb":
      return `⏱ ${clock(e.at || 0)}`;
    case "st":
      return e.pl ? `▶️ ${e.n}: ${e.w ? `${label(e.w)} ` : ""}from ${clock(e.at || 0)}` : `⏸ ${e.n} paused at ${clock(e.at || 0)}`;
  }
}

export const partyText = (e: PartyEvent, app: string) => `${lineOf(e, app)}\n${PARTY_TAG}${JSON.stringify(e)}`;

// ---- which video -------------------------------------------------------------------------------

const originOf = (f: CloudFile) => {
  const p = f.parts[0];
  if (!p) return undefined;
  return p.src.startsWith("share:") ? (p.meta?.so as string | undefined) : `${p.src}:${p.id}`;
};
const shareOf = (f: CloudFile) => (f.parts[0]?.src.startsWith("share:") ? f.parts[0].src.slice(6) : undefined);

/** A video's description for the others. `myShares`: your shares' channel ids; `tm`: its TMDB match. */
export function whatOf(t: Title, v: Video, myShares: string[], tm?: { id: number; type: "movie" | "tv" }, account?: string): What {
  const f = v.file;
  const w: What = { k: f.key, n: t.name };
  if (account) w.u = String(account);
  const so = originOf(f);
  if (so) w.so = so;
  const ch = shareOf(f);
  if (ch) w.ch = [ch];
  else if (myShares.length) w.ch = myShares.slice(0, 20);
  if (tm) {
    w.tm = tm.id;
    w.tt = tm.type;
  }
  if (v.season !== undefined) w.s = v.season;
  if (v.episode !== undefined) w.e = v.episode;
  const d = v.progress?.d || f.media?.dur;
  if (d) w.d = Math.round(d);
  if (t.year) w.y = t.year;
  return w;
}

/** The same video described twice (a key alone repeats across accounts). */
export const sameWhat = (a: What, b: What) => a.k === b.k && a.u === b.u && a.so === b.so && a.n === b.n && a.s === b.s && a.e === b.e;

export interface Found {
  t: Title;
  v: Video;
  /** Found only by its TMDB id (another file: positions may be off a little). */
  loose?: boolean;
}

/**
 * Your copy of the video a line means, in `titles` (the ones the watching profile may see).
 * In order: the same file (a copy in the same shared library, or your own file sent from another of
 * your devices); your own original of a copy in one of your shares; a copy of the same original in a
 * share you're in; the same TMDB movie or episode of about the same length. `me`: your account.
 */
export function findWhat(w: What, titles: Title[], myShares: string[], tmOf: (t: Title) => number | undefined, me?: string): Found | null {
  const all: { t: Title; v: Video }[] = [];
  for (const t of titles) for (const v of t.videos) for (const c of copiesOf(v)) all.push({ t, v: c });
  const sameAccount = !!me && w.u === String(me);
  const same = all.find((x) => x.v.file.key === w.k && (sameAccount || !!shareOf(x.v.file)));
  if (same) return same;
  if (w.so) {
    const chs = new Set(w.ch || []);
    const mineShared = sameAccount || (w.ch || []).some((c) => myShares.includes(c));
    const own = mineShared && all.find((x) => !shareOf(x.v.file) && originOf(x.v.file) === w.so);
    if (own) return own;
    const copy = all.find((x) => {
      const ch = shareOf(x.v.file);
      return !!ch && chs.has(ch) && originOf(x.v.file) === w.so;
    });
    if (copy) return copy;
  }
  if (w.tm) {
    const near = (v: Video) => {
      const d = v.progress?.d || v.file.media?.dur;
      return !w.d || !d || Math.abs(d - w.d) <= Math.max(5, w.d * 0.03);
    };
    const hit = all.find((x) => tmOf(x.t) === w.tm && (w.s === undefined || (x.v.season === w.s && x.v.episode === w.e)) && near(x.v));
    if (hit) return { ...hit, loose: true };
  }
  return null;
}

// ---- following ---------------------------------------------------------------------------------

/** Where the party is now: `at` when it was heard (`rx`, this device's clock), moving on if playing. */
export interface Target {
  pl: boolean;
  at: number;
  /** Heard at (ms, this device). */
  rx: number;
  /** st: someone did something (follow exactly); hb: a heartbeat (only fix a big drift). */
  kind: "st" | "hb";
}

/** Time for a line to get here (Telegram), added to a playing position. */
export const LATENCY = 0.4;

/**
 * When a line was sent, on this device's clock: Telegram's time for it (whole seconds: the middle of
 * that second), unless this device's clock is far off from Telegram's (then when it was read).
 */
export const sentAt = (date: number, now: number) => Math.max(now - 3000, Math.min(now, date + 500));

export const targetAt = (t: Target, now: number) => (t.pl ? t.at + LATENCY + Math.max(0, now - t.rx) / 1000 : t.at);

export interface Local {
  paused: boolean;
  time: number;
  buffering: boolean;
}

export interface Steps {
  seek?: number;
  play?: boolean;
  pause?: boolean;
}

/**
 * What a player does to follow the party. Someone's action is followed exactly (within a second); a
 * heartbeat only fixes a drift over 3 s, never while this player is still loading, and at most once
 * every 20 s (a seek on a slow stream loads again; chasing would never end).
 */
export function follow(local: Local, t: Target, now: number, lastFix: number): Steps {
  const want = targetAt(t, now);
  const out: Steps = {};
  if (t.kind === "st") {
    // Paused: on the same picture as everyone; playing: within a second (a seek makes it load).
    if (Math.abs(local.time - want) > (t.pl ? 1 : 0.3)) out.seek = want;
    if (t.pl && local.paused) out.play = true;
    if (!t.pl && !local.paused) out.pause = true;
    return out;
  }
  if (!t.pl || local.paused || local.buffering || now - lastFix < 20000) return out;
  if (Math.abs(local.time - want) > 3) out.seek = want;
  return out;
}
