import { useLibrary } from "@core/library";
import { useOffline } from "@core/offline";
import { useMemo } from "react";
import { buildLibrary, type Title } from "./model";
import { progressNow, useProgress } from "./progress";
import { canHevc, useVersionChoice } from "./versionChoice";

const NONE = new Set<string>();

/** All titles, rebuilt whenever the library, watch progress or a choice of copy changes. */
export function useTitles(): Title[] {
  const files = useLibrary((s) => s.files);
  const progress = useProgress((s) => s.all);
  const chosen = useVersionChoice((s) => s.chosen);
  const offline = useLibrary((s) => s.offline);
  // Downloads only decide which copy plays while offline.
  const downloaded = useOffline((s) => (offline ? s.keys : NONE));
  return useMemo(() => buildLibrary(files, progress, { chosen, canHevc: canHevc(), downloaded, offline }), [files, progress, chosen, downloaded, offline]);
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
