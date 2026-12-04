/**
 * Which copy of a movie or episode plays on this device: picked by hand (kept here, not synced:
 * the TV may want the 4K file and the phone the small one), and whether this device can play HEVC.
 */
import { create } from "zustand";
import { nativePlayerAvailable } from "./nativeMedia";

const KEY = "nimbustv-versions";

function load(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    return {};
  }
}

export const useVersionChoice = create<{ chosen: Record<string, string> }>(() => ({ chosen: load() }));

/** Play this file for that movie or episode from now on (null: back to automatic). */
export function chooseVersion(key: string, fileKey: string | null) {
  const chosen = { ...useVersionChoice.getState().chosen };
  if (fileKey) chosen[key] = fileKey;
  else delete chosen[key];
  useVersionChoice.setState({ chosen });
  try {
    localStorage.setItem(KEY, JSON.stringify(chosen));
  } catch {}
}

let hevc: boolean | undefined;
/** The app's own player (Android) plays HEVC; a browser only if it says so. */
export function canHevc() {
  if (nativePlayerAvailable()) return true;
  if (hevc === undefined) {
    try {
      const el = document.createElement("video");
      hevc = !!(el.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') || el.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"'));
    } catch {
      hevc = false;
    }
  }
  return hevc;
}
