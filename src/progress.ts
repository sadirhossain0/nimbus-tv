/**
 * Watch progress kept on this device (finished videos included), for the profile watching; synced to
 * Telegram by the player. The first profile keeps the key it had before profiles.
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

/** A profile's progress on this device. */
export function loadProgress(profile = activeId()): Record<string, Progress> {
  try {
    return JSON.parse(localStorage.getItem(keyFor(profile)) || "{}");
  } catch {
    return {};
  }
}

export const useProgress = create<{ all: Record<string, Progress>; profile: string }>(() => ({ all: loadProgress(), profile: activeId() }));

// Another profile watching: its progress.
useProfiles.subscribe((s) => {
  if (s.active !== useProgress.getState().profile) useProgress.setState({ all: loadProgress(s.active), profile: s.active });
});

export function saveLocalProgress(key: string, t: number, d: number, profile = activeId()) {
  saveManyLocalProgress({ [key]: { t, d, at: Date.now() } }, profile);
}

/** Several at once (watched marks, Trakt's history), each with its own time. The newest 3000 are kept. */
export function saveManyLocalProgress(entries: Record<string, Progress>, profile = activeId()) {
  const here = profile === useProgress.getState().profile;
  const all = { ...(here ? useProgress.getState().all : loadProgress(profile)), ...entries };
  const kept = Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 3000));
  try {
    localStorage.setItem(keyFor(profile), JSON.stringify(kept));
  } catch {
    /* storage full: still kept in memory */
  }
  if (here) useProgress.setState({ all: kept });
}

export function clearLocalProgress(key: string, profile = activeId()) {
  const here = profile === useProgress.getState().profile;
  const all = { ...(here ? useProgress.getState().all : loadProgress(profile)) };
  delete all[key];
  try {
    localStorage.setItem(keyFor(profile), JSON.stringify(all));
  } catch {
    /* storage blocked */
  }
  if (here) useProgress.setState({ all });
}
