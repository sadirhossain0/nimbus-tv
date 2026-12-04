import { useLibrary } from "@core/library";
import { useOffline } from "@core/offline";
import type { CloudFile } from "@core/types";
import { useMemo } from "react";
import { buildLibrary, type Title } from "./model";
import { progressNow, useProgress, type Progress } from "./progress";
import { canHevc, useVersionChoice } from "./versionChoice";

const NONE = new Set<string>();

/**
 * The last titles built, and from what. Several screens use them at once (Home, its rows, the player,
 * the app's background work); one build serves them all, as it takes a while with thousands of videos.
 */
let last: { from: unknown[]; titles: Title[] } | undefined;
function titlesFrom(files: CloudFile[], progress: Record<string, Progress>, chosen: Record<string, string>, downloaded: Set<string>, offline: boolean) {
  const hevc = canHevc();
  const from = [files, progress, chosen, downloaded, offline, hevc];
  if (last?.from.every((x, i) => x === from[i])) return last.titles;
  const titles = buildLibrary(files, progress, { chosen, canHevc: hevc, downloaded, offline });
  last = { from, titles };
  return titles;
}

/** All titles, rebuilt whenever the library, watch progress or a choice of copy changes. */
export function useTitles(): Title[] {
  const files = useLibrary((s) => s.files);
  const progress = useProgress((s) => s.all);
  const chosen = useVersionChoice((s) => s.chosen);
  const offline = useLibrary((s) => s.offline);
  // Downloads only decide which copy plays while offline.
  const downloaded = useOffline((s) => (offline ? s.keys : NONE));
  return useMemo(() => titlesFrom(files, progress, chosen, downloaded, offline), [files, progress, chosen, downloaded, offline]);
}

/** The same titles, outside a component (after marking something watched, for Trakt), with the newest progress. */
export function titlesNow(): Title[] {
  const { files, offline } = useLibrary.getState();
  const downloaded = offline ? useOffline.getState().keys : NONE;
  return buildLibrary(files, progressNow(), { chosen: useVersionChoice.getState().chosen, canHevc: canHevc(), downloaded, offline });
}

/** A title by id, or by an id it had before its copies were grouped (old links, the player's history). */
export function useTitle(id: string | undefined) {
  const titles = useTitles();
  return useMemo(() => (id ? titles.find((t) => t.id === id) || titles.find((t) => t.legacyIds?.includes(id)) : undefined), [titles, id]);
}
