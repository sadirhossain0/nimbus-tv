/**
 * Auto-download next episodes: when an episode is finished, the next one or two download in the
 * background (on Wi-Fi only), ready to watch offline. Episodes it downloaded are removed once they're
 * watched. Episodes downloaded by hand are never removed by this. Off until turned on (Downloads).
 */
import { NS } from "@config";
import { useLibrary } from "@core/library";
import { isOffline } from "@core/offline";
import { create } from "zustand";
import { titlesNow } from "./data";
import { showRoom } from "./downloadRules";
import { download, removeDownloads, showCount, useDownloads } from "./downloads";
import type { Video } from "./model";
import { episodeOf, freshlyFinished, nextToFetch, toClear } from "./nextEpisodes";
import { useProgress } from "./progress";

export interface AutoPrefs {
  on: boolean;
  /** How many episodes ahead. */
  count: 1 | 2;
}
const KEY = `${NS}-autodl`;
const AUTO_KEY = `${NS}-autodl-keys`;

function readPrefs(): AutoPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "{}");
    return { on: !!p.on, count: p.count === 1 ? 1 : 2 };
  } catch {
    return { on: false, count: 2 };
  }
}
export const useAutoDownload = create<AutoPrefs>(() => readPrefs());
export function setAutoDownload(patch: Partial<AutoPrefs>) {
  useAutoDownload.setState(patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(useAutoDownload.getState()));
  } catch {
    /* storage full */
  }
}

/** File keys this downloaded (so only those are removed once watched). */
const auto = new Set<string>(((): string[] => {
  try {
    return JSON.parse(localStorage.getItem(AUTO_KEY) || "[]");
  } catch {
    return [];
  }
})());
const saveAuto = () => {
  try {
    localStorage.setItem(AUTO_KEY, JSON.stringify([...auto]));
  } catch {
    /* storage full */
  }
};

/** On Wi-Fi (or a wired connection), so downloads don't use mobile data. */
export function onWifi(): boolean {
  const n = (window as any).NimbusAndroid;
  if (typeof n?.unmetered === "function") return !!n.unmetered();
  const c = (navigator as any).connection;
  if (c?.saveData) return false;
  if (c?.type) return c.type === "wifi" || c.type === "ethernet";
  // Not known: a computer is fine, a phone or tablet waits.
  return !matchMedia("(pointer: coarse)").matches;
}

/** Finished episodes whose next ones are waiting for Wi-Fi. */
let pending: string[] = [];

async function fetchAfter(keys: string[]) {
  const { on, count } = useAutoDownload.getState();
  const lib = useLibrary.getState();
  if (!on || lib.offline || !lib.backend) return;
  if (!onWifi()) {
    pending = [...new Set([...pending, ...keys])];
    return;
  }
  const titles = titlesNow();
  const want: Video[] = [];
  for (const k of keys) {
    const e = episodeOf(titles, k);
    if (!e) continue;
    // Episodes per show (Downloads): only as many as still fit.
    const room = showRoom(showCount(e.title), useDownloads.getState().prefs.perShow);
    const next = nextToFetch(e.title, e.index, count).filter((v) => !isOffline(v.file.key) && !want.includes(v));
    want.push(...next.slice(0, room));
  }
  if (!want.length) return;
  for (const v of want) auto.add(v.file.key);
  saveAuto();
  try {
    await download(want);
  } catch {
    // Not enough space: nothing is downloaded, and nothing to clear later.
    for (const v of want) auto.delete(v.file.key);
    saveAuto();
  }
}

/** Remove auto-downloaded episodes that are watched (not the ones just finished: they may still be open). */
async function clearWatched(keep: string[] = []) {
  if (!auto.size) return;
  const titles = titlesNow();
  const gone = toClear(titles, auto).filter((v) => !keep.includes(v.file.key));
  const { queue, current, failed } = useDownloads.getState();
  // Not on the device, not downloading and not set aside: removed by hand.
  const stale = [...auto].filter((k) => !isOffline(k) && !queue.includes(k) && current !== k && !failed[k]);
  for (const k of stale) auto.delete(k);
  if (gone.length) {
    await removeDownloads(gone.filter((v) => isOffline(v.file.key)), titles).catch(() => {});
    for (const v of gone) auto.delete(v.file.key);
  }
  if (gone.length || stale.length) saveAuto();
}

let prev = useProgress.getState().all;
let prevProfile = useProgress.getState().profile;
useProgress.subscribe((s) => {
  const before = prev;
  prev = s.all;
  if (s.profile !== prevProfile) {
    prevProfile = s.profile; // another profile's history, not something just finished
    return;
  }
  const keys = freshlyFinished(before, s.all);
  // A Trakt import or marking a whole season watched isn't "finished an episode".
  if (!keys.length || keys.length > 3) return;
  setTimeout(async () => {
    await fetchAfter(keys);
    await clearWatched(keys);
  }, 0);
});

const retry = () => {
  if (!pending.length || !onWifi()) return;
  const keys = pending;
  pending = [];
  fetchAfter(keys);
};
window.addEventListener("online", retry);
(navigator as any).connection?.addEventListener?.("change", retry);
setInterval(retry, 60_000);

// Once the library has loaded: clear what was watched since last time.
const unsub = useLibrary.subscribe((s) => {
  if (!s.files.length) return;
  unsub();
  setTimeout(() => clearWatched(), 5000);
});
