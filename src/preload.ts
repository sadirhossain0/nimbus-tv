/**
 * Fetches what a video's first picture needs before Play is pressed: its start, its index and
 * the stretch you'd resume from (see openPlan.ts). Only on Wi-Fi/Ethernet, one video at a time,
 * and nothing while something plays (except the next episode near the end of this one). The
 * reader keeps requests small, budgets them per minute and backs off when Telegram struggles.
 */
import { useEffect } from "react";
import { CHUNK } from "@config";
import { canPreload, netInfo } from "@core/network";
import { isOffline } from "@core/offline";
import { readRange, warm } from "@core/reader";
import { HEAD, type Range, type Seek, mkvSeek, mp4Seek, planOpen } from "./openPlan";
import { isStarted, type Video } from "./model";

/** Most fetched in one step (the start, the index, the resume stretch); about 12 MB in all. */
const STEP_BUDGET = 8 * 1024 * 1024;
/** From the key frame before the resume time to a little past it, but never more than this. */
const MAX_SEEK = 8 * 1024 * 1024;
const BEFORE = 256 * 1024; // sound is often stored just before the picture

/**
 * "focus": picked (a title page, a card the remote rests on) — goes first, drops guesses waiting.
 * "next": the episode after the one playing. "shown": a guess (Home's Play button, the first
 * Continue watching items) — waits its turn and uses only the background share of the budget.
 */
export type Why = "focus" | "shown" | "next";
const picked = (w: Why) => w !== "shown";
interface Job {
  v: Video;
  why: Why;
  fromStart: boolean;
}

let queue: Job[] = [];
let running: { job: Job; ac: AbortController } | null = null;
let playing = false;

/**
 * A video is on screen: nothing is fetched ahead except the next episode. A fetch for the video
 * that just started stops too: carrying on only gets in the player's way (measured: slower).
 * What it already asked for still arrives and is used.
 */
export function setWatching(on: boolean) {
  playing = on;
  if (!on) return;
  queue = queue.filter((j) => j.why === "next");
  if (running && running.job.why !== "next") running.ac.abort();
}

export function preload(v: Video | undefined, why: Why, fromStart = false) {
  if (!v || v.file.vault) return;
  if (playing && why !== "next") return;
  const key = v.file.key;
  const same = (j?: Job) => !!j && j.v.file.key === key && j.fromStart === fromStart && (picked(j.why) || !picked(why));
  if (same(running?.job) || queue.some(same)) return;
  const job = { v, why, fromStart };
  if (picked(why)) {
    queue = [job];
    if (running && running.job.why !== "next") running.ac.abort();
  } else queue.push(job);
  pump();
}

/** No longer wanted (it left the screen): dropped if waiting, stopped if it was only a guess. */
export function cancelPreload(v: Video | undefined) {
  if (!v) return;
  const key = v.file.key;
  queue = queue.filter((j) => j.v.file.key !== key || picked(j.why));
  if (running && running.job.v.file.key === key && !picked(running.job.why)) running.ac.abort();
}

function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  const ac = new AbortController();
  running = { job, ac };
  run(job, ac.signal)
    .catch(() => {})
    .finally(() => {
      running = null;
      pump();
    });
}

async function run({ v, why, fromStart }: Job, signal: AbortSignal): Promise<boolean> {
  const f = v.file;
  if (isOffline(f.key) || !canPreload(netInfo())) return false;
  const opts = { signal, budget: STEP_BUDGET, urgent: picked(why) };
  // The first chunk tells what kind of file this is and where its index is.
  if (!(await warm(f, [[0, Math.min(f.size, CHUNK)]], opts))) return false;
  const plan = planOpen(await readRange(f, 0, Math.min(f.size, CHUNK)), f.size);
  if (!(await warm(f, plan.ranges, opts))) return false;

  const p = v.progress;
  if (fromStart || !p || !isStarted(p)) return true;
  // Where you'd resume: from the index, never guessed (bitrates vary through a film).
  let seek: Seek | null = null;
  if (plan.moov) seek = mp4Seek(await readRange(f, plan.moov[0], plan.moov[1]), p.t);
  else if (plan.mkv?.cues != null) {
    const cues: Range = [plan.mkv.cues, Math.min(f.size, plan.mkv.cues + 2 * CHUNK)];
    if (!(await warm(f, [cues], opts))) return false;
    seek = mkvSeek(await readRange(f, cues[0], cues[1]), plan.mkv.segment, plan.mkv.scale, p.t);
  }
  if (!seek) return true;
  // The player decodes from the key frame up to the resume time, then needs a little more.
  const from = Math.max(0, seek.key - BEFORE);
  const to = Math.min(f.size, seek.key + MAX_SEEK, Math.max(seek.at, seek.key) + HEAD);
  return warm(f, [[from, to]], opts);
}

/** Resting on something this long counts as meaning it (the remote passing over a row doesn't). */
const DWELL_MS = 600;

/** Preload `v` once it has been on screen for a moment; dropped again when it leaves. */
export function usePreloadShown(v: Video | undefined, why: Why = "shown", fromStart = false) {
  const key = v?.file.key;
  useEffect(() => {
    if (!v) return;
    const t = setTimeout(() => preload(v, why, fromStart), DWELL_MS);
    return () => {
      clearTimeout(t);
      cancelPreload(v);
    };
  }, [key, why, fromStart]);
}

let dwell: ReturnType<typeof setTimeout> | undefined;
/** Props for a card: preload its video when the remote (or the mouse) rests on it. */
export function dwellProps(v: Video | undefined) {
  if (!v) return {};
  const start = () => {
    clearTimeout(dwell);
    dwell = setTimeout(() => preload(v, "focus"), DWELL_MS);
  };
  const stop = () => clearTimeout(dwell);
  return { onFocus: start, onMouseEnter: start, onBlur: stop, onMouseLeave: stop };
}

/** For tests and the measurement script. */
export function resetPreload() {
  queue = [];
  running?.ac.abort();
  playing = false;
}
