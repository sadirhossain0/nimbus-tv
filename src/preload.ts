/**
 * Fetches what a video's first picture needs before Play is pressed: its start, its index and
 * the spot you'd resume from (see openPlan.ts). Only on Wi-Fi/Ethernet, one video at a time, and
 * nothing while something plays (except the next episode near the end of this one). The reader
 * keeps it small and backs off when Telegram struggles.
 */
import { useEffect } from "react";
import { CHUNK } from "@config";
import { canPreload, netInfo } from "@core/network";
import { readRange, warm } from "@core/reader";
import { HEAD, type Range, mkvOffset, mp4Offset, planOpen } from "./openPlan";
import { isStarted, type Video } from "./model";

/** Most fetched ahead for one video: start + index + resume spot. */
const BUDGET = 12 * 1024 * 1024;
/** A video done recently isn't looked at again for a while. */
const AGAIN_MS = 10 * 60_000;
const AROUND = 256 * 1024; // before the resume spot (sound stored just before the picture)

type Why = "focus" | "shown" | "next";
interface Job {
  v: Video;
  why: Why;
  fromStart: boolean;
}

let queue: Job[] = [];
let running: { job: Job; ac: AbortController } | null = null;
let playing = false;
const done = new Map<string, number>();

/** The player is on screen: nothing is fetched ahead except the next episode. */
export function setPlaying(on: boolean) {
  playing = on;
  if (on && running && running.job.why !== "next") running.ac.abort();
  if (on) queue = queue.filter((j) => j.why === "next");
}

/**
 * Ask for a video to be ready to play. "focus" (the remote rests on it) goes first and drops
 * anything waiting; "shown" waits its turn; "next" is the episode after the one playing.
 */
export function preload(v: Video | undefined, why: Why, fromStart = false) {
  if (!v || v.file.vault) return;
  if (playing && why !== "next") return;
  const key = v.file.key;
  if ((done.get(key) || 0) > Date.now() - AGAIN_MS) return;
  if (running?.job.v.file.key === key || queue.some((j) => j.v.file.key === key)) return;
  const job = { v, why, fromStart };
  if (why === "focus" || why === "next") {
    queue = [job];
    running?.ac.abort();
  } else queue.push(job);
  pump();
}

/** Stop wanting a video (the remote moved on before the dwell ran out is handled by the caller). */
export function cancelPreload(v: Video | undefined) {
  if (!v) return;
  queue = queue.filter((j) => j.v.file.key !== v.file.key);
}

function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  const ac = new AbortController();
  running = { job, ac };
  run(job, ac.signal)
    .then((complete) => {
      if (complete) done.set(job.v.file.key, Date.now());
    })
    .catch(() => {})
    .finally(() => {
      running = null;
      if (done.size > 200) done.clear();
      pump();
    });
}

async function run({ v, fromStart }: Job, signal: AbortSignal): Promise<boolean> {
  if (!canPreload(netInfo())) return false;
  const f = v.file;
  const budget = { signal, budget: BUDGET };
  // The first chunk tells what kind of file this is and where its index is.
  if (!(await warm(f, [[0, Math.min(f.size, CHUNK)]], budget))) return false;
  const plan = planOpen(await readRange(f, 0, Math.min(f.size, CHUNK)), f.size);
  if (!(await warm(f, plan.ranges, budget))) return false;

  const p = v.progress;
  if (fromStart || !p || !isStarted(p)) return true;
  // Where you'd resume: from the index, never guessed (bitrates vary through a film).
  let at: number | null = null;
  if (plan.moov) at = mp4Offset(await readRange(f, plan.moov[0], plan.moov[1]), p.t);
  else if (plan.mkv?.cues != null) {
    const cues: Range = [plan.mkv.cues, Math.min(f.size, plan.mkv.cues + 2 * CHUNK)];
    if (!(await warm(f, [cues], budget))) return false;
    at = mkvOffset(await readRange(f, cues[0], cues[1]), plan.mkv.segment, plan.mkv.scale, p.t);
  }
  if (at == null) return true;
  return warm(f, [[Math.max(0, at - AROUND), Math.min(f.size, at + HEAD)]], budget);
}

/** Resting on something this long counts as meaning it (the remote passing over a row doesn't). */
const DWELL_MS = 600;

/** Preload `v` once it has been on screen for a moment (a Play button, the first row items). */
export function usePreloadShown(v: Video | undefined, why: Why = "shown", fromStart = false) {
  const key = v?.file.key;
  useEffect(() => {
    if (!v) return;
    const t = setTimeout(() => preload(v, why, fromStart), DWELL_MS);
    return () => clearTimeout(t);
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
  done.clear();
  playing = false;
}
