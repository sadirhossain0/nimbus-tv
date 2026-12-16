/**
 * Downloads: keep movies and episodes on this device to watch without internet (a flight, a trip).
 * A video is kept with everything it needs: its subtitle files, posters and seek previews.
 * Uses Nimbus's offline storage, so playback, seeking and the Android player read it as usual.
 */
import { plainText } from "@core/plainError";
import { native } from "@core/android";
import { useLibrary } from "@core/library";
import { isOffline, makeOffline, removeOffline, useOffline } from "@core/offline";
import type { CloudFile } from "@core/types";
import { create } from "zustand";
import { allVideos, type Title, type Video } from "./model";

export const useDownloads = create<{ queue: string[]; current?: string; error?: string }>(() => ({ queue: [] }));
const parts = new Map<string, CloudFile[]>();

/** The video and the files it uses: subtitles, artwork, preview sheets. */
export function filesOf(v: Video): CloudFile[] {
  return [v.file, ...v.sidecars.map((s) => s.file), ...v.art.subs.map((a) => a.file), v.art.thumb, v.art.backdrop, ...v.art.trick.map((a) => a.file)]
    .filter((f): f is CloudFile => !!f);
}

const todoSize = (videos: Video[]) => videos.flatMap(filesOf).filter((f) => !isOffline(f.key)).reduce((s, f) => s + f.size, 0);

/** Queue videos for download. Throws if the device doesn't have the space. */
export async function download(videos: Video[]) {
  const need = todoSize(videos);
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  if (est?.quota && need > est.quota - (est.usage || 0)) {
    throw new Error(`Not enough space: this needs ${(need / 1e9).toFixed(1)} GB, ${(((est.quota - (est.usage || 0)) / 1e9)).toFixed(1)} GB is free for the app.`);
  }
  // Ask the browser not to clear downloads when space runs low.
  navigator.storage?.persist?.().catch(() => {});
  const q = [...useDownloads.getState().queue];
  for (const v of videos) {
    if (isOffline(v.file.key) && filesOf(v).every((f) => isOffline(f.key))) continue;
    parts.set(v.file.key, filesOf(v));
    if (!q.includes(v.file.key)) q.push(v.file.key);
  }
  useDownloads.setState({ queue: q, error: undefined });
  run();
}

let running = false;
async function run() {
  if (running) return;
  running = true;
  native?.keepAwake?.(true);
  try {
    while (useDownloads.getState().queue.length) {
      const key = useDownloads.getState().queue[0];
      useDownloads.setState({ current: key });
      const backend = useLibrary.getState().backend;
      try {
        for (const f of parts.get(key) || []) {
          if (!useDownloads.getState().queue.includes(key)) break; // canceled
          if (!isOffline(f.key)) await makeOffline(backend!, f);
        }
      } catch (e: any) {
        useDownloads.setState({ error: plainText(e), queue: [], current: undefined });
        return;
      }
      useDownloads.setState((s) => ({ queue: s.queue.filter((k) => k !== key) }));
    }
  } finally {
    useDownloads.setState({ current: undefined });
    native?.keepAwake?.(false);
    running = false;
  }
}

/** Remove downloads (files used by another downloaded video stay). */
export async function removeDownloads(videos: Video[], all: Title[]) {
  useDownloads.setState((s) => ({ queue: s.queue.filter((k) => !videos.some((v) => v.file.key === k)) }));
  const gone = new Set(videos.map((v) => v.file.key));
  const keep = new Set(all.flatMap(allVideos).filter((v) => !gone.has(v.file.key) && isOffline(v.file.key)).flatMap(filesOf).map((f) => f.key));
  for (const v of videos) for (const f of filesOf(v)) if (!keep.has(f.key)) await removeOffline(f.key);
}

export type DownloadState = { state: "none" | "queued" | "saving" | "done"; pct: number };

/** Download state of a video (progress of the file being saved). */
export function useDownload(v: Video | undefined): DownloadState {
  const keys = useOffline((s) => s.keys);
  const saving = useOffline((s) => (v ? s.saving[v.file.key] : undefined));
  const inQueue = useDownloads((s) => (v ? s.queue.includes(v.file.key) : false));
  const current = useDownloads((s) => s.current);
  if (!v) return { state: "none", pct: 0 };
  if (keys.has(v.file.key) && !inQueue) return { state: "done", pct: 1 };
  if (current === v.file.key) return { state: "saving", pct: saving ?? 0 };
  if (inQueue) return { state: "queued", pct: 0 };
  return { state: "none", pct: 0 };
}

/** Downloaded videos, newest title first. */
export function downloadedOf(titles: Title[], keys: Set<string>) {
  return titles.map((t) => ({ title: t, videos: allVideos(t).filter((v) => keys.has(v.file.key)) })).filter((x) => x.videos.length);
}
