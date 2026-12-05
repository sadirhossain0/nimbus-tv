/**
 * Watch progress kept on this device (finished videos included), for the profile watching; synced to
 * Telegram by the player. The first profile keeps the key it had before profiles.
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
import { activeId, MAIN, useProfiles } from "./profiles";

export interface Progress {
  /** Position and duration (s), when it was saved (ms). */
  t: number;
  d: number;
  at: number;
}

const keyFor = (profile: string) => (profile === MAIN ? `${NS}-watch` : `${NS}-watch.${profile}`);
/** How many videos are remembered per profile (the most recently watched). */
const KEEP = 3000;

/** A profile's progress on this device. */
export function loadProgress(profile = activeId()): Record<string, Progress> {
  try {
    return JSON.parse(localStorage.getItem(keyFor(profile)) || "{}");
  } catch {
    return {};
  }
}

/** What the screens show (titles are built from it): the watching profile's. */
export const useProgress = create<{ all: Record<string, Progress>; profile: string }>(() => ({ all: loadProgress(), profile: activeId() }));

/** The newest progress of the profile on screen, as saved: the playing video's latest position included. */
let latest = useProgress.getState().all;

// Another profile watching: its progress.
useProfiles.subscribe((s) => {
  if (s.active === useProgress.getState().profile) return;
  latest = loadProgress(s.active);
  useProgress.setState({ all: latest, profile: s.active });
});

/** A profile's progress on this device, with the position of a video playing now (not on screen yet). */
export const progressNow = (profile = activeId()) => (profile === useProgress.getState().profile ? latest : loadProgress(profile));

function write(profile: string, all: Record<string, Progress>) {
  // The newest KEEP are kept (only sorted when there are more, so saving while playing stays cheap).
  const kept = Object.keys(all).length > KEEP ? Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP)) : all;
  try {
    localStorage.setItem(keyFor(profile), JSON.stringify(kept));
  } catch {
    /* storage full: still kept in memory */
  }
  if (profile === useProgress.getState().profile) latest = kept;
}

/** Put positions held back while playing on screen (nothing happens when there are none). */
export function showHeldProgress() {
  if (useProgress.getState().all !== latest) useProgress.setState({ all: latest });
}

/** While a video plays: saved on the device now, on screen at the next `showHeldProgress` or save. */
export function holdLocalProgress(key: string, t: number, d: number, profile = activeId()) {
  write(profile, { ...progressNow(profile), [key]: { t, d, at: Date.now() } });
}

export function saveLocalProgress(key: string, t: number, d: number, profile = activeId()) {
  saveManyLocalProgress({ [key]: { t, d, at: Date.now() } }, profile);
}

/**
 * Several at once (watched marks, Trakt's history), each with its own time. One older than what this
 * device has for that video doesn't replace it: the titles it was worked out from may not show a
 * position held back while playing. The newest 3000 are kept.
 */
export function saveManyLocalProgress(entries: Record<string, Progress>, profile = activeId()) {
  const all = { ...progressNow(profile) };
  for (const [key, p] of Object.entries(entries)) if (!all[key] || all[key].at <= p.at) all[key] = p;
  write(profile, all);
  showHeldProgress();
}

export function clearLocalProgress(key: string, profile = activeId()) {
  const all = { ...progressNow(profile) };
  delete all[key];
  write(profile, all);
  showHeldProgress();
}
