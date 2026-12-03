/**
 * Skip intro and Skip credits, found automatically.
 *
 *  1. Chapters: many MKV files (most anime, Blu-ray rips) name them: "Opening", "Ending", "Credits".
 *  2. Comparing episodes, the way Plex finds intros: the start and the end of each episode are
 *     played muted at high speed and every second gets a tiny picture fingerprint. The intro is
 *     the longest stretch that two episodes of a show have in common near their start; the end
 *     song or credits sequence, the same near their end.
 *  3. Credits on a dark screen (text on black), for films and shows whose credits differ.
 *
 * Fingerprints are kept next to the video in Telegram (/.art, a few KB), so any device can compare
 * a new episode with the ones before it. What's found is saved with the episode (`md.sk`). A mark
 * made by hand (`md.ii`, `md.oc`) always comes first.
 */
import { NS } from "@config";
import { setMediaDetails, uploadSmall, useLibrary } from "@core/library";
import { readAll, readRange } from "@core/reader";
import { streamUrl } from "@core/stream";
import type { CloudFile, SkipInfo } from "@core/types";
import { createStore, get, set } from "idb-keyval";
import { create } from "zustand";
import { loadVideo, safe } from "./engine";
import { readMkvChapters, type ByteSource, type Chapter } from "./mkv";
import { ART_FOLDER, type Title, type Video } from "./model";

/** Bump when detection changes enough that earlier results should be worked out again. */
export const SKIP_VERSION = 1;

// ---- settings ------------------------------------------------------------------------------

const PREF = { autoplay: "autoplay", autoSkip: "auto-skip", find: "find-skips", ask: "still-watching" } as const;
type PrefName = keyof typeof PREF;
function readPref(k: PrefName, def: boolean) {
  try {
    const v = localStorage.getItem(`${NS}-${PREF[k]}`);
    return v === null ? def : v === "1";
  } catch {
    return def;
  }
}
/** Play the next episode by itself; skip intros without asking; look for intros and credits; ask "Are you still watching?". */
export const useSkipPrefs = create<Record<PrefName, boolean>>(() => ({
  autoplay: readPref("autoplay", true),
  autoSkip: readPref("autoSkip", false),
  find: readPref("find", true),
  ask: readPref("ask", true),
}));
export function setSkipPref(k: PrefName, on: boolean) {
  try {
    localStorage.setItem(`${NS}-${PREF[k]}`, on ? "1" : "0");
  } catch {
    /* storage blocked: this visit only */
  }
  useSkipPrefs.setState({ [k]: on } as any);
}

// ---- fingerprints --------------------------------------------------------------------------

/** One window of the video, a sample per `step` seconds starting at `from`. */
export interface Win {
  from: number;
  step: number;
  n: number;
  /** 64-bit picture hash per sample (two numbers each). */
  h: Uint32Array;
  /** Brightness spread, mean brightness, share of bright pixels and of sharp edges (0–255 each). sd 0 = no sample. */
  sd: Uint8Array;
  lum: Uint8Array;
  ink: Uint8Array;
  sharp: Uint8Array;
}

export interface Fingerprint {
  v: 1;
  d: number;
  head?: Win;
  tail?: Win;
  ch?: Chapter[];
}

const W = 160;
const H = 90;

function newWin(from: number, to: number, step: number): Win {
  const n = Math.max(0, Math.floor((to - from) / step));
  return { from, step, n, h: new Uint32Array(n * 2), sd: new Uint8Array(n), lum: new Uint8Array(n), ink: new Uint8Array(n), sharp: new Uint8Array(n) };
}

/** Fingerprint of the frame on `g`'s canvas into sample `k` of `w`. */
function measure(g: CanvasRenderingContext2D, w: Win, k: number) {
  const px = g.getImageData(0, 0, W, H).data;
  const L = new Float32Array(W * H);
  let sum = 0;
  let sq = 0;
  let bright = 0;
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    L[j] = l;
    sum += l;
    sq += l * l;
    if (l > 140) bright++;
  }
  const n = W * H;
  const mean = sum / n;
  const sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
  // 9×8 cells → difference hash: is each cell darker than the one to its right?
  const cells = new Float32Array(72);
  const count = new Float32Array(72);
  let sharp = 0;
  for (let y = 0; y < H; y++) {
    const cy = Math.floor((y * 8) / H);
    for (let x = 0; x < W; x++) {
      const c = cy * 9 + Math.floor((x * 9) / W);
      const l = L[y * W + x];
      cells[c] += l;
      count[c]++;
      if (x + 1 < W && Math.abs(L[y * W + x + 1] - l) > 70) sharp++;
    }
  }
  let h1 = 0;
  let h2 = 0;
  for (let r = 0; r < 8; r++) {
    for (let x = 0; x < 8; x++) {
      const a = cells[r * 9 + x] / count[r * 9 + x];
      const b = cells[r * 9 + x + 1] / count[r * 9 + x + 1];
      if (a < b) {
        const bit = r * 8 + x;
        if (bit < 32) h1 |= 1 << bit;
        else h2 |= 1 << (bit - 32);
      }
    }
  }
  w.h[k * 2] = h1 >>> 0;
  w.h[k * 2 + 1] = h2 >>> 0;
  w.sd[k] = Math.max(1, Math.min(255, Math.round(sd)));
  w.lum[k] = Math.min(255, Math.round(mean));
  w.ink[k] = Math.min(255, Math.round((bright / n) * 1000));
  w.sharp[k] = Math.min(255, Math.round((sharp / Math.max(1, bright)) * 100));
}

/** Play [from, to) muted at high speed and take a fingerprint every `step` seconds. */
async function sampleWindow(v: HTMLVideoElement, from: number, to: number, step: number, signal?: AbortSignal): Promise<Win> {
  const w = newWin(from, to, step);
  if (!w.n) return w;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  await new Promise<void>((resolve, reject) => {
    const done = () => {
      v.onseeked = null;
      resolve();
    };
    v.onseeked = done;
    v.currentTime = from;
    setTimeout(() => (v.onseeked ? reject(new Error("Seeking timed out")) : 0), 20000);
  });
  for (const rate of [16, 8, 4, 2]) {
    try {
      v.playbackRate = rate;
      break;
    } catch {
      /* this browser caps the speed lower */
    }
  }
  const rvfc = typeof (v as any).requestVideoFrameCallback === "function";
  await new Promise<void>((resolve, reject) => {
    let lastTime = from;
    let lastMove = Date.now();
    let finished = false;
    const take = (t: number) => {
      if (t > lastTime + 0.01) {
        lastTime = t;
        lastMove = Date.now();
      }
      // Sample k is the first frame at or after from + k·step.
      const k = Math.floor((t - from) / step + 1e-6);
      if (k >= 0 && k < w.n && !w.sd[k]) {
        g.drawImage(v, 0, 0, W, H);
        measure(g, w, k);
      }
      if (t >= to - 0.02 || k >= w.n || v.ended) finish();
    };
    const finish = (err?: Error) => {
      if (finished) return;
      finished = true;
      clearInterval(watch);
      v.pause();
      err ? reject(err) : resolve();
    };
    const watch = setInterval(() => {
      if (signal?.aborted) finish(new Error("aborted"));
      else if (Date.now() - lastMove > 30000) finish(new Error("The video stopped loading."));
      else if (!rvfc) take(v.currentTime);
    }, 60);
    if (rvfc) {
      const cb = (_now: number, meta: { mediaTime: number }) => {
        if (finished) return;
        take(meta.mediaTime);
        if (!finished) (v as any).requestVideoFrameCallback(cb);
      };
      (v as any).requestVideoFrameCallback(cb);
    }
    v.onended = () => finish();
    v.play().catch((e) => finish(e));
  });
  return w;
}

export const isMkv = (name: string) => /\.mkv$/i.test(name);

/** A video in Telegram as a byte source (for reading its chapters). */
export const cloudBytes = (f: CloudFile): ByteSource => ({
  size: f.size,
  slice: (a, b) => ({ arrayBuffer: async () => (await readRange(f, a, b)).slice().buffer }),
});

/** The parts of a video to compare: shows, start and end; films, the end. */
export function windows(d: number, kind: Title["kind"]) {
  const head = kind === "show" ? ([0, Math.min(600, d * 0.4)] as const) : null;
  const tailLen = kind === "show" ? Math.min(480, d * 0.3) : Math.min(600, d * 0.2);
  return { head, tail: [Math.max(0, Math.floor(d - tailLen)), d] as const };
}

/** Fingerprint a video (a file on this device, or one in Telegram: then it streams those parts). */
export async function scanVideo(src: File | CloudFile, kind: Title["kind"], signal?: AbortSignal): Promise<Fingerprint> {
  const local = src instanceof File;
  const name = src.name;
  const url = local ? URL.createObjectURL(src) : streamUrl(src as CloudFile);
  const fp: Fingerprint = { v: 1, d: 0 };
  if (isMkv(name)) fp.ch = await readMkvChapters(local ? src : cloudBytes(src as CloudFile)).catch(() => []);
  let v: HTMLVideoElement;
  try {
    v = await loadVideo(url);
  } catch (e) {
    if (local) URL.revokeObjectURL(url);
    // The picture can't be decoded here (HEVC in a browser, say): chapters still tell a lot.
    const d = (!local && (src as CloudFile).media?.dur) || fp.ch?.reduce((m, c) => Math.max(m, c.end || c.start), 0) || 0;
    if (fp.ch?.length && d) return { ...fp, d };
    throw e;
  }
  try {
    const d = v.duration;
    if (!isFinite(d) || d <= 0) throw new Error("Unknown video length");
    fp.d = d;
    const win = windows(d, kind);
    if (win.head) fp.head = await sampleWindow(v, win.head[0], win.head[1], 1, signal);
    fp.tail = await sampleWindow(v, win.tail[0], win.tail[1], 1, signal);
    return fp;
  } finally {
    v.removeAttribute("src");
    v.load();
    if (local) URL.revokeObjectURL(url);
  }
}

// ---- storing fingerprints ------------------------------------------------------------------

const b64 = (a: Uint8Array) => {
  let s = "";
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function packFingerprint(fp: Fingerprint): string {
  const win = (w?: Win) =>
    w && { from: w.from, step: w.step, n: w.n, h: b64(new Uint8Array(w.h.buffer)), sd: b64(w.sd), lum: b64(w.lum), ink: b64(w.ink), sharp: b64(w.sharp) };
  return JSON.stringify({ v: fp.v, d: fp.d, head: win(fp.head), tail: win(fp.tail), ch: fp.ch });
}

export function unpackFingerprint(text: string): Fingerprint | null {
  try {
    const j = JSON.parse(text);
    if (j?.v !== 1) return null;
    const win = (w: any): Win | undefined =>
      w && { from: w.from, step: w.step, n: w.n, h: new Uint32Array(unb64(w.h).buffer), sd: unb64(w.sd), lum: unb64(w.lum), ink: unb64(w.ink), sharp: unb64(w.sharp) };
    return { v: 1, d: j.d, head: win(j.head), tail: win(j.tail), ch: j.ch };
  } catch {
    return null;
  }
}

/** Keep a fingerprint in Telegram, next to the video's other pictures. */
export async function saveFingerprint(ref: string, fp: Fingerprint) {
  const text = packFingerprint(fp);
  await uploadSmall(new Blob([text], { type: "application/json" }), `${safe(ref)}.fp.json`, "application/json", { v: 1, p: ART_FOLDER, as: { of: ref, k: "fp" } });
  memo.set(ref, fp);
}

const store = createStore(`${NS}-fp`, "fp");
const memo = new Map<string, Fingerprint>();
export const hasFingerprint = (v: Video) => !!v.art.fp || memo.has(v.ref);

/** A video's fingerprint, from this device's cache or Telegram. */
export async function fingerprintOf(v: Video): Promise<Fingerprint | null> {
  if (memo.has(v.ref)) return memo.get(v.ref)!;
  const f = v.art.fp;
  if (!f) return null;
  const key = `${f.key}:${f.parts[0]?.id}`;
  let text: string | undefined = await get(key, store).catch(() => undefined);
  if (!text) {
    text = await readAll(f).then((b) => b.text());
    set(key, text, store).catch(() => {});
  }
  const fp = unpackFingerprint(text);
  if (fp) memo.set(v.ref, fp);
  return fp;
}

// ---- finding intros and credits ------------------------------------------------------------

const pop = (x: number) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};
const valid = (w: Win, i: number) => w.sd[i] >= 12;
const dist = (a: Win, i: number, b: Win, j: number) => pop(a.h[i * 2] ^ b.h[j * 2]) + pop(a.h[i * 2 + 1] ^ b.h[j * 2 + 1]);
/** Same picture, allowing a second's difference in where the samples fell. */
function near(a: Win, i: number, b: Win, j: number) {
  let best = 64;
  for (let dj = -1; dj <= 1; dj++) {
    const jj = j + dj;
    if (jj >= 0 && jj < b.n && valid(b, jj)) best = Math.min(best, dist(a, i, b, jj));
  }
  return best;
}

/**
 * The longest stretch that two windows have in common (same pictures in the same order), in
 * seconds of each video. Short gaps (a changed caption, a dark frame) are allowed; a still picture
 * doesn't count.
 */
export function commonStretch(a: Win, b: Win, minLen: number, maxLen: number): { a: [number, number]; b: [number, number] } | null {
  let best: { i: number; j: number; len: number } | null = null;
  for (let off = -(b.n - 1); off <= a.n - 1; off++) {
    const i0 = Math.max(0, off);
    const i1 = Math.min(a.n, b.n + off);
    let start = -1;
    let last = -1;
    let hits = 0;
    const close = () => {
      if (start < 0) return;
      const len = last - start + 1;
      let moves = 0;
      for (let i = start + 1; i <= last; i++) if (valid(a, i) && valid(a, i - 1) && dist(a, i, a, i - 1) > 2) moves++;
      if (len >= minLen && hits >= len * 0.6 && moves >= 3 && (!best || len > best.len)) best = { i: start, j: start - off, len };
      start = -1;
      hits = 0;
    };
    for (let i = i0; i < i1; i++) {
      const j = i - off;
      if (!valid(a, i) || !valid(b, j)) {
        if (start >= 0 && i - last > 6) close();
        continue;
      }
      if (near(a, i, b, j) <= 10) {
        if (start < 0) start = i;
        last = i;
        hits++;
      } else if (start >= 0 && i - last > 3) close();
    }
    close();
  }
  if (!best) return null;
  const { i, j, len } = best as { i: number; j: number; len: number };
  if (len > maxLen) return null; // the same video twice, not an intro
  return { a: [a.from + i * a.step, a.from + (i + len) * a.step], b: [b.from + j * b.step, b.from + (j + len) * b.step] };
}

/** Credits on a dark screen: dark frames with sharp, sparse bright text, lasting a while. */
export function lookForCredits(w: Win, d: number): [number, number] | null {
  const credit = (i: number) => w.sd[i] > 0 && w.lum[i] < 45 && w.ink[i] >= 2 && w.ink[i] <= 250 && w.sharp[i] >= 25;
  const neutral = (i: number) => w.sd[i] === 0 || (w.lum[i] < 20 && w.ink[i] < 2);
  let best: { s: number; e: number; hits: number } | null = null;
  let i = w.n - 1;
  while (i >= 0) {
    if (!credit(i)) {
      i--;
      continue;
    }
    const e = i;
    let s = i;
    let hits = 0;
    let gap = 0;
    for (; i >= 0; i--) {
      if (credit(i)) {
        hits++;
        s = i;
        gap = 0;
      } else if (!neutral(i) && ++gap > 4) break;
    }
    const span = e - s + 1;
    if (hits >= 20 && hits >= span * 0.6 && (!best || hits > best.hits)) best = { s, e, hits };
  }
  if (!best) return null;
  const start = w.from + best.s * w.step;
  let end = w.from + (best.e + 1) * w.step;
  if (end < d - 90) return null; // credits come at the end
  if (end >= d - 15) end = d;
  return [start, end];
}

const INTRO_WORDS = /\b(op|op\d+|opening|intro|introduction|main titles?|title sequence|theme song|opening credits)\b/i;
const NOT_INTRO = /\b(scene|prologue|cold open|recap|previously|avant)\b/i;
const CREDIT_WORDS = /\b(ed|ed\d+|ending|end credits|credits|outro|closing|end titles?|ending theme)\b/i;
/** In films, "Ending" or "Closing" is as likely a scene as the credits: only clear names count. */
const FILM_CREDIT_WORDS = /\b(ed|ed\d+|end credits|credits|end titles?|ending theme|ending credits|closing credits)\b/i;
const NOT_CREDITS = /\b(scene|post|mid|stinger|preview|next)\b/i;

/** Intro and credits named in the file's chapters, if they look right. */
export function fromChapters(ch: Chapter[] | undefined, d: number, kind: Title["kind"]) {
  const out: { i?: [number, number]; c?: [number, number] } = {};
  if (!ch?.length || !d) return out;
  ch.forEach((c, k) => {
    const end = Math.min(d, c.end && c.end > c.start ? c.end : ch[k + 1]?.start ?? d);
    const len = end - c.start;
    const t = c.title.replace(/[_.]/g, " ");
    if (!out.i && kind === "show" && INTRO_WORDS.test(t) && !NOT_INTRO.test(t) && c.start < d * 0.4 && len >= 5 && len <= 300) out.i = [c.start, end];
    if (!out.c && (kind === "show" ? CREDIT_WORDS : FILM_CREDIT_WORDS).test(t) && !NOT_CREDITS.test(t) && c.start > d * (kind === "show" ? 0.6 : 0.7) && len >= 10 && len <= 900) {
      out.c = [c.start, end >= d - 2 ? d : end];
    }
  });
  return out;
}

/** The stretch most episodes agree on (in this episode's time), or the longest if they don't. */
function agreed(cands: [number, number][]): [number, number] | undefined {
  if (!cands.length) return undefined;
  const overlap = (x: [number, number], y: [number, number]) => Math.max(0, Math.min(x[1], y[1]) - Math.max(x[0], y[0])) / Math.min(x[1] - x[0], y[1] - y[0]);
  let best = cands[0];
  let bestVotes = -1;
  for (const c of cands) {
    const votes = cands.filter((o) => overlap(c, o) >= 0.5).length;
    if (votes > bestVotes || (votes === bestVotes && c[1] - c[0] > best[1] - best[0])) {
      best = c;
      bestVotes = votes;
    }
  }
  return [Math.round(best[0]), Math.round(best[1])];
}

/** Work out a video's intro and credits from its fingerprint and the show's other episodes'. */
export function detect(me: Fingerprint, peers: Fingerprint[], kind: Title["kind"]): SkipInfo {
  const out: SkipInfo = { v: SKIP_VERSION, n: peers.length };
  const ch = fromChapters(me.ch, me.d, kind);
  if (ch.i) {
    out.i = [Math.round(ch.i[0]), Math.round(ch.i[1])];
    out.ib = "ch";
  }
  if (ch.c) {
    out.c = [Math.round(ch.c[0]), Math.round(ch.c[1])];
    out.cb = "ch";
  }
  if (!out.i && kind === "show" && me.head) {
    const c = peers.map((p) => p.head && commonStretch(me.head!, p.head, 12, 240)).filter(Boolean).map((m) => m!.a);
    const i = agreed(c);
    if (i) {
      out.i = i;
      out.ib = "ep";
    }
  }
  if (!out.c && me.tail) {
    const c = kind === "show" ? peers.map((p) => p.tail && commonStretch(me.tail!, p.tail, 15, 600)).filter(Boolean).map((m) => m!.a) : [];
    const found = agreed(c);
    if (found) {
      out.c = [found[0], found[1] >= me.d - 4 ? Math.round(me.d) : found[1]];
      out.cb = "ep";
    } else {
      const look = lookForCredits(me.tail, me.d);
      if (look) {
        out.c = [Math.round(look[0]), Math.round(look[1])];
        out.cb = "look";
      }
    }
  }
  return out;
}

// ---- what the player uses ------------------------------------------------------------------

export type Span = [number, number];
const mdOf = (v: Video) => (v.file.parts[0]?.meta?.md || {}) as { ii?: Span; oc?: number; sk?: SkipInfo };

/** Peers to compare an episode with: same season first, nearest episodes. */
export function peersOf(t: Title, v: Video) {
  const others = t.videos.filter((x) => x !== v && x.file.key !== v.file.key);
  const score = (x: Video) => (x.season === v.season ? 0 : 1000) + Math.abs((x.episode ?? 0) - (v.episode ?? 0));
  return others.sort((a, b) => score(a) - score(b));
}

/**
 * Where this video's intro and credits are, and how we know: marked by hand on this episode,
 * found automatically, or marked by hand on another episode of the show.
 */
export function skipsFor(t: Title, v: Video, d: number) {
  const own = mdOf(v);
  let intro: { at: Span; by: "you" | "ch" | "ep" | "other" } | undefined;
  if (t.kind === "show") {
    if (own.ii) intro = { at: own.ii, by: "you" };
    else if (own.sk?.i) intro = { at: own.sk.i, by: own.sk.ib || "ep" };
    else {
      const other = peersOf(t, v).map((x) => mdOf(x).ii).find(Boolean);
      if (other) intro = { at: other, by: "other" };
    }
  }
  let credits: { at: Span; by: "you" | "ch" | "ep" | "look" | "other" } | undefined;
  if (own.oc && d) credits = { at: [Math.max(0, d - own.oc), d], by: "you" };
  else if (own.sk?.c) credits = { at: own.sk.c, by: own.sk.cb || "ep" };
  else if (t.kind === "show" && d) {
    const oc = peersOf(t, v).map((x) => mdOf(x).oc).find(Boolean);
    if (oc && oc < d * 0.5) credits = { at: [d - oc, d], by: "other" };
  }
  return { intro, credits };
}

/**
 * Credits found from a dark screen with small bright marks could be a night or space scene:
 * those only get a Skip credits button. Everything else (marked by hand, chapters, other
 * episodes) also brings the next episode up early and counts leaving there as watched.
 */
export const creditsSure = (by?: string) => !!by && by !== "look";

// ---- in the background ---------------------------------------------------------------------

/** Does this video need its intro/credits worked out (again)? */
export function needsDetect(t: Title, v: Video, haveFp: (v: Video) => boolean) {
  if (!haveFp(v)) return false;
  const sk = mdOf(v).sk;
  if (!sk || sk.v < SKIP_VERSION) return true;
  if (t.kind !== "show") return false;
  const peers = peersOf(t, v).filter(haveFp).length;
  // More episodes to compare with now, and something still missing: try again.
  return (!sk.i || !sk.c) && Math.min(3, peers) > (sk.n || 0);
}

/** Work out and save one video's intro and credits. */
export async function detectAndSave(t: Title, v: Video) {
  const me = await fingerprintOf(v);
  if (!me) return;
  const peers: Fingerprint[] = [];
  for (const p of peersOf(t, v)) {
    if (peers.length >= 3) break;
    if (!hasFingerprint(p)) continue;
    const fp = await fingerprintOf(p).catch(() => null);
    if (fp) peers.push(fp);
  }
  const sk = detect(me, t.kind === "show" ? peers : [], t.kind);
  const file = useLibrary.getState().files.find((f) => f.key === v.file.key) || v.file;
  const md = { ...(file.parts[0]?.meta?.md || {}), sk };
  await setMediaDetails(file, md);
  return sk;
}
