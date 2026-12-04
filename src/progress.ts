/**
 * Watch progress kept on this device (finished videos included); synced to Telegram by the player.
 *
 * Every change is written to the device at once, so a crash or a closed app keeps the newest
 * position. The screens show `useProgress`, and every change there rebuilds the whole library,
 * which takes a while with thousands of videos. So while a video plays, its position every few
 * seconds (`holdLocalProgress`) is only written to the device; it goes on screen when playback
 * pauses, ends or the player closes (`showHeldProgress`, or any other save). Until then
 * `progressNow()` has it.
 */
import { NS } from "@config";
import { create } from "zustand";

export interface Progress {
  /** Position and duration (s), when it was saved (ms). */
  t: number;
  d: number;
  at: number;
}

const KEY = `${NS}-watch`;
/** How many videos are remembered (the most recently watched). */
const KEEP = 3000;

function load(): Record<string, Progress> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
}

/** The newest progress on this device, as saved: the playing video's latest position included. */
let latest = load();

/** What the screens show (titles are built from it). */
export const useProgress = create<{ all: Record<string, Progress> }>(() => ({ all: latest }));

/** Everything saved on this device, with the position of a video playing now (not on screen yet). */
export const progressNow = () => latest;

function write(all: Record<string, Progress>) {
  // The newest KEEP are kept (only sorted when there are more, so saving while playing stays cheap).
  latest = Object.keys(all).length > KEEP ? Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP)) : all;
  try {
    localStorage.setItem(KEY, JSON.stringify(latest));
  } catch {
    /* storage full: still kept in memory */
  }
}

/** Put positions held back while playing on screen (nothing happens when there are none). */
export function showHeldProgress() {
  if (useProgress.getState().all !== latest) useProgress.setState({ all: latest });
}

/** While a video plays: saved on the device now, on screen at the next `showHeldProgress` or save. */
export function holdLocalProgress(key: string, t: number, d: number) {
  write({ ...latest, [key]: { t, d, at: Date.now() } });
}

export function saveLocalProgress(key: string, t: number, d: number) {
  saveManyLocalProgress({ [key]: { t, d, at: Date.now() } });
}

/**
 * Several at once (watched marks, Trakt's history), each with its own time. One older than what this
 * device has for that video doesn't replace it: the titles it was worked out from may not show a
 * position held back while playing. The newest 3000 are kept.
 */
export function saveManyLocalProgress(entries: Record<string, Progress>) {
  const all = { ...latest };
  for (const [key, p] of Object.entries(entries)) if (!all[key] || all[key].at <= p.at) all[key] = p;
  write(all);
  showHeldProgress();
}

export function clearLocalProgress(key: string) {
  const all = { ...latest };
  delete all[key];
  write(all);
  showHeldProgress();
}
