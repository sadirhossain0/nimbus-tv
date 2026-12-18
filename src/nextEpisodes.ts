/**
 * Auto-download next episodes: which episodes to fetch after one is finished, and which downloaded
 * ones to clear. Pure, so it's tested without a device (tests/nextEpisodes.test.ts); the downloading
 * itself is in autoDownload.ts.
 */
import type { Progress } from "./progress";
import { copiesOf, isFinished, type Title, type Video } from "./model";

/** Keys whose position went from not finished to finished (one save, a watched mark). */
export function freshlyFinished(before: Record<string, Progress>, after: Record<string, Progress>): string[] {
  const out: string[] = [];
  for (const [k, p] of Object.entries(after)) if (before[k] !== p && isFinished(p) && !isFinished(before[k])) out.push(k);
  return out;
}

/** The show and episode that this file key is (any version of it). */
export function episodeOf(titles: Title[], key: string): { title: Title; index: number } | undefined {
  for (const t of titles) {
    if (t.kind !== "show") continue;
    const index = t.videos.findIndex((v) => copiesOf(v).some((c) => c.file.key === key));
    if (index >= 0) return { title: t, index };
  }
  return undefined;
}

/** The next `n` episodes after this one that haven't been watched, in order. */
export function nextToFetch(t: Title, index: number, n: number): Video[] {
  const out: Video[] = [];
  for (let i = index + 1; i < t.videos.length && out.length < n; i++) if (!isFinished(t.videos[i].progress)) out.push(t.videos[i]);
  return out;
}

/** Auto-downloaded episodes that are now watched (they can go). */
export function toClear(titles: Title[], auto: Set<string>): Video[] {
  if (!auto.size) return [];
  const out: Video[] = [];
  for (const t of titles) {
    if (t.kind !== "show") continue;
    for (const v of t.videos) {
      if (!isFinished(v.progress)) continue;
      for (const c of copiesOf(v)) if (auto.has(c.file.key)) out.push(c);
    }
  }
  return out;
}
