/**
 * Titles taken off Continue watching. Each profile keeps its own list, on this device. A title is
 * hidden as of when you last watched it: watch it again and it comes back. Nothing is marked
 * watched, so your place in it is kept.
 */
import { NS } from "@config";
import { create } from "zustand";
import type { Title } from "./model";
import { keyOf, listHash } from "./mylist";
import { activeId } from "./profiles";

const MAX = 200;
const keyFor = (profile: string) => `${NS}-continue-hidden-${profile}`;
type Hidden = Record<string, number>;

function read(profile: string): Hidden {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(profile)) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** Bumped on every change, so rows showing Continue watching update. */
export const useContinueHidden = create<{ rev: number }>(() => ({ rev: 0 }));

const id = (t: Title) => listHash(keyOf(t));

/** Whether `t` is hidden: taken off at or after the last time it was watched. */
export const isHidden = (hidden: Hidden, t: Title) => (hidden[id(t)] ?? -1) >= t.lastWatched;

/** The watching profile's hidden titles. */
export const hiddenNow = (): Hidden => read(activeId());

export function setHidden(t: Title, hide: boolean) {
  const profile = activeId();
  const h = read(profile);
  if (hide) h[id(t)] = t.lastWatched;
  else delete h[id(t)];
  // Keep the newest few hundred.
  const kept = Object.entries(h).sort((a, b) => b[1] - a[1]).slice(0, MAX);
  try {
    if (kept.length) localStorage.setItem(keyFor(profile), JSON.stringify(Object.fromEntries(kept)));
    else localStorage.removeItem(keyFor(profile));
  } catch {
    /* storage full or blocked: it just isn't kept */
  }
  useContinueHidden.setState({ rev: useContinueHidden.getState().rev + 1 });
}
