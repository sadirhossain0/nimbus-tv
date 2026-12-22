/**
 * Where you dozed off: when the sleep timer or "Are you still watching?" stopped the video, the
 * place where a button was last pressed is likely where you were still awake. It's offered on that
 * screen, and once more the next time the title is opened. Each profile's latest, on this device.
 */
import { NS } from "@config";

/** A place in a video. */
export interface Spot {
  titleId: string;
  key: string;
  /** Seconds. */
  at: number;
  channel?: string;
}
export interface Doze {
  spot: Spot;
  /** Episodes that started by themselves after it, and hadn't been watched before. */
  slept: string[];
  /** When it stopped (ms). */
  when: number;
}

/** Not offered for less than this without a button press. */
export const DOZE_AFTER = 5 * 60_000;
/** Someone pressing a button this soon after it stopped was awake at the end. */
const STILL_UP = 2 * 60_000;
const KEEP = 3 * 86_400_000;
const keyFor = (profile: string) => `${NS}-doze-${profile}`;

let awake: { spot: Spot; when: number; slept: string[] } | null = null;

/** A button was pressed here (or this was opened by hand). */
export function awakeAt(spot: Spot, now = Date.now()) {
  awake = { spot, when: now, slept: [] };
}

/** This episode started by itself; `fresh`: nothing of it was watched before. */
export function startedByItself(key: string, fresh: boolean) {
  if (fresh && awake && !awake.slept.includes(key)) awake.slept.push(key);
}

/** Playback was stopped because nobody seemed to be watching: where they last were, if that's a while ago. */
export function stoppedFor(profile: string, now = Date.now()): Doze | null {
  if (!awake || now - awake.when < DOZE_AFTER) return null;
  const d: Doze = { spot: awake.spot, slept: awake.slept, when: now };
  // (A channel starts with something new each time: only its own screen offers it.)
  if (!d.spot.channel) {
    try {
      localStorage.setItem(keyFor(profile), JSON.stringify(d));
    } catch {
      /* storage full or blocked: only offered now */
    }
  }
  return d;
}

/** A button pressed while the "stopped" screen is up. */
export function pressedAfter(profile: string, d: Doze | null, now = Date.now()) {
  if (d && now - d.when < STILL_UP) forgetDoze(profile);
}

/** What to offer when this title is opened. */
export function dozeFor(profile: string, titleId: string, now = Date.now()): Doze | null {
  try {
    const d = JSON.parse(localStorage.getItem(keyFor(profile)) || "null") as Doze | null;
    return d?.spot?.titleId === titleId && Array.isArray(d.slept) && now - d.when < KEEP ? d : null;
  } catch {
    return null;
  }
}

export function forgetDoze(profile: string) {
  try {
    localStorage.removeItem(keyFor(profile));
  } catch {
    /* nothing kept here */
  }
}
