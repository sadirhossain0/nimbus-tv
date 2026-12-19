/**
 * Downloads: keep movies and episodes on this device to watch without internet (a flight, a trip).
 * A video is kept with everything it needs: its subtitle files, posters and seek previews.
 * Uses Nimbus's offline storage, so playback, seeking and the Android player read it as usual.
 *
 * The download manager: the list survives closing the app, an interrupted download goes on from
 * where it stopped, one that fails is set aside (Retry) while the rest carry on, and nothing starts
 * past the storage limit or when the device is almost full (it waits, and says why).
 */
import { NS } from "@config";
import { native } from "@core/android";
import { useLibrary } from "@core/library";
import { dropPartial, isOffline, makeOffline, offlineBytes, removeOffline, useOffline } from "@core/offline";
import { plainText } from "@core/plainError";
import type { CloudFile } from "@core/types";
import { create } from "zustand";
import { titlesNow } from "./data";
import { overShow, whyWait } from "./downloadRules";
import { allVideos, copiesOf, isFinished, type Title, type Video } from "./model";

export interface DownloadPrefs {
  /** Bytes (0: no limit). */
  limit: number;
  /** Episodes kept per show (0: no limit). */
  perShow: number;
}

interface DownloadState {
  /** Waiting or downloading, in order (file keys). */
  queue: string[];
  current?: string;
  /** Set aside after an error: key → what went wrong. */
  failed: Record<string, string>;
  /** Why the queue waits (over the limit, device full, no internet). */
  held?: string;
  paused: boolean;
  /** Last error (the activity indicator reports the batch as failed). */
  error?: string;
  prefs: DownloadPrefs;
}

const KEY = `${NS}-downloads`;
/** The limits live apart from the queue: they go into settings backups, the queue doesn't. */
const PREFS_KEY = `${NS}-download-prefs`;
const readPrefs = (raw: unknown): DownloadPrefs => {
  const p = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  return { limit: n(p.limit), perShow: Math.round(n(p.perShow)) };
};
function load(): Pick<DownloadState, "queue" | "failed" | "paused" | "prefs"> {
  let j: any = {};
  try { j = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { /* broken: start empty */ }
  let prefs: unknown = j.prefs; // 1.10 builds before the split kept them with the queue
  try {
    const own = localStorage.getItem(PREFS_KEY);
    if (own) prefs = JSON.parse(own);
    else if (j.prefs) localStorage.setItem(PREFS_KEY, JSON.stringify(readPrefs(j.prefs))); // moved over once
  } catch { /* keep the older copy */ }
  return {
    queue: Array.isArray(j.queue) ? j.queue : [],
    failed: j.failed && typeof j.failed === "object" ? j.failed : {},
    paused: !!j.paused,
    prefs: readPrefs(prefs),
  };
}
export const useDownloads = create<DownloadState>(() => load());
useDownloads.subscribe((s, prev) => {
  if (s.queue === prev.queue && s.failed === prev.failed && s.paused === prev.paused && s.prefs === prev.prefs) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ queue: s.queue, failed: s.failed, paused: s.paused }));
    localStorage.setItem(PREFS_KEY, JSON.stringify(s.prefs));
  } catch {
    /* storage full */
  }
});

const parts = new Map<string, CloudFile[]>();

/** The video and the files it uses: subtitles, artwork, preview sheets. */
export function filesOf(v: Video): CloudFile[] {
  return [v.file, ...v.sidecars.map((s) => s.file), ...v.art.subs.map((a) => a.file), v.art.thumb, v.art.backdrop, ...v.art.trick.map((a) => a.file)]
    .filter((f): f is CloudFile => !!f);
}

/** The files of a queued video (after a restart: found again in the library). */
function filesFor(key: string): CloudFile[] | undefined {
  const known = parts.get(key);
  if (known) return known;
  for (const t of titlesNow()) {
    const v = allVideos(t).find((x) => x.file.key === key);
    if (v) {
      parts.set(key, filesOf(v));
      return parts.get(key);
    }
  }
  return undefined;
}

const online = () => navigator.onLine !== false;
const todoSize = (files: CloudFile[]) => files.filter((f) => !isOffline(f.key)).reduce((s, f) => s + f.size, 0);
const freeSpace = async () => {
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  return est?.quota ? est.quota - (est.usage || 0) : undefined;
};

/** Queue videos for download. Throws if they can't fit (limit or device space): nothing is queued then. */
export async function download(videos: Video[]) {
  const all = videos.flatMap(filesOf);
  const { limit } = useDownloads.getState().prefs;
  const why = whyWait({ used: offlineBytes(), need: todoSize(all), limit, free: await freeSpace() });
  if (why) throw new Error(`${why}. Remove some downloads${limit ? " or raise the limit" : ""} in Downloads.`);
  // Ask the browser not to clear downloads when space runs low.
  navigator.storage?.persist?.().catch(() => {});
  const q = [...useDownloads.getState().queue];
  const failed = { ...useDownloads.getState().failed };
  for (const v of videos) {
    if (isOffline(v.file.key) && filesOf(v).every((f) => isOffline(f.key))) continue;
    parts.set(v.file.key, filesOf(v));
    delete failed[v.file.key];
    if (!q.includes(v.file.key)) q.push(v.file.key);
  }
  useDownloads.setState({ queue: q, failed, error: undefined });
  run();
}

let running = false;
let stop: AbortController | undefined;

async function run() {
  if (running || !useLibrary.getState().backend) return;
  running = true;
  native?.keepAwake?.(true);
  try {
    for (;;) {
      const s = useDownloads.getState();
      if (s.paused || !s.queue.length) break;
      const key = s.queue[0];
      const files = filesFor(key);
      if (!files) {
        // No longer in the library (deleted): drop it.
        useDownloads.setState((x) => ({ queue: x.queue.filter((k) => k !== key) }));
        continue;
      }
      if (useLibrary.getState().offline || !online()) {
        useDownloads.setState({ held: "Waiting for internet" });
        break;
      }
      const why = whyWait({ used: offlineBytes(), need: todoSize(files), limit: s.prefs.limit, free: await freeSpace() });
      if (why) {
        useDownloads.setState({ held: why });
        break;
      }
      useDownloads.setState({ current: key, held: undefined });
      stop = new AbortController();
      try {
        const backend = useLibrary.getState().backend!;
        for (const f of files) if (!isOffline(f.key)) await makeOffline(backend, f, undefined, { resume: true, signal: stop.signal });
      } catch (e: any) {
        if (e?.name === "AbortError") continue; // paused or removed: the loop looks again
        if (!online()) {
          useDownloads.setState({ held: "Waiting for internet" });
          break;
        }
        const msg = plainText(e);
        useDownloads.setState((x) => ({ queue: x.queue.filter((k) => k !== key), failed: { ...x.failed, [key]: msg }, error: msg }));
        continue;
      } finally {
        stop = undefined;
        useDownloads.setState({ current: undefined });
      }
      useDownloads.setState((x) => ({ queue: x.queue.filter((k) => k !== key) }));
      await keepShowsWithinLimit(key);
    }
  } finally {
    useDownloads.setState({ current: undefined });
    native?.keepAwake?.(false);
    running = false;
  }
}

/** Pause or go on with the downloads (a paused download goes on from where it stopped). */
export function setPaused(paused: boolean) {
  useDownloads.setState({ paused, held: undefined });
  if (paused) stop?.abort();
  else run();
}

/** Try a failed download again. */
export function retry(key: string) {
  const { failed, queue } = useDownloads.getState();
  const rest = { ...failed };
  delete rest[key];
  useDownloads.setState({ failed: rest, queue: queue.includes(key) ? queue : [...queue, key], error: undefined });
  run();
}

export function setDownloadPrefs(patch: Partial<DownloadPrefs>) {
  useDownloads.setState((s) => ({ prefs: { ...s.prefs, ...patch }, held: undefined }));
  run();
  if (patch.perShow) keepShowsWithinLimit();
}

/** Remove downloads (files used by another downloaded video stay); queued ones are cancelled. */
export async function removeDownloads(videos: Video[], all: Title[]) {
  const gone = new Set(videos.map((v) => v.file.key));
  const s = useDownloads.getState();
  if (s.current && gone.has(s.current)) stop?.abort();
  const failed = { ...s.failed };
  for (const k of gone) delete failed[k];
  useDownloads.setState((x) => ({ queue: x.queue.filter((k) => !gone.has(k)), failed }));
  const keep = new Set(all.flatMap(allVideos).filter((v) => !gone.has(v.file.key) && isOffline(v.file.key)).flatMap(filesOf).map((f) => f.key));
  for (const v of videos) {
    for (const f of filesOf(v)) {
      if (keep.has(f.key)) continue;
      if (isOffline(f.key)) await removeOffline(f.key);
      else await dropPartial(f).catch(() => {});
    }
  }
  parts.forEach((_, k) => gone.has(k) && parts.delete(k));
  run(); // space freed: something waiting may fit now
}

/** Episodes per show: past the limit, the earliest watched downloads of a show go. */
async function keepShowsWithinLimit(justDone?: string) {
  const { perShow } = useDownloads.getState().prefs;
  if (!perShow) return;
  const titles = titlesNow();
  const keys = useOffline.getState().keys;
  for (const t of titles) {
    if (t.kind !== "show") continue;
    if (justDone && !allVideos(t).some((v) => v.file.key === justDone)) continue;
    const eps = t.videos.flatMap((v, i) => copiesOf(v).filter((c) => keys.has(c.file.key)).map((c) => ({ key: c.file.key, order: i, watched: isFinished(v.progress), video: c })));
    const go = new Set(overShow(eps, perShow));
    if (go.size) await removeDownloads(eps.filter((e) => go.has(e.key)).map((e) => e.video), titles);
  }
}

/** How many episodes of this show are downloaded or on their way. */
export function showCount(t: Title) {
  const keys = useOffline.getState().keys;
  const q = useDownloads.getState().queue;
  return allVideos(t).filter((v) => keys.has(v.file.key) || q.includes(v.file.key)).length;
}

export type VideoDownload = { state: "none" | "queued" | "saving" | "done" | "failed"; pct: number };

/** Download state of a video (progress of the file being saved). */
export function useDownload(v: Video | undefined): VideoDownload {
  const keys = useOffline((s) => s.keys);
  const saving = useOffline((s) => (v ? s.saving[v.file.key] : undefined));
  const inQueue = useDownloads((s) => (v ? s.queue.includes(v.file.key) : false));
  const failed = useDownloads((s) => (v ? !!s.failed[v.file.key] : false));
  const current = useDownloads((s) => s.current);
  if (!v) return { state: "none", pct: 0 };
  if (keys.has(v.file.key) && !inQueue) return { state: "done", pct: 1 };
  if (current === v.file.key) return { state: "saving", pct: saving ?? 0 };
  if (inQueue) return { state: "queued", pct: 0 };
  if (failed) return { state: "failed", pct: 0 };
  return { state: "none", pct: 0 };
}

/** Downloaded videos, newest title first. */
export function downloadedOf(titles: Title[], keys: Set<string>) {
  return titles.map((t) => ({ title: t, videos: allVideos(t).filter((v) => keys.has(v.file.key)) })).filter((x) => x.videos.length);
}

// Start again: after the library loads (a list left from last time), when the internet is back,
// and every minute while something waits (space may have been freed elsewhere).
const unsub = useLibrary.subscribe((s) => {
  if (!s.backend || !s.files.length) return;
  unsub();
  if (useDownloads.getState().queue.length) setTimeout(run, 3000);
});
window.addEventListener("online", () => run());
setInterval(() => {
  const s = useDownloads.getState();
  if (s.held && s.queue.length && !running) run();
}, 60_000);
