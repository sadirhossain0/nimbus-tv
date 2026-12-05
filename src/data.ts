import { useLibrary } from "@core/library";
import { useOffline } from "@core/offline";
import type { CloudFile } from "@core/types";
import { useMemo } from "react";
import { buildLibrary, type Title } from "./model";
import { progressNow, useProgress, type Progress } from "./progress";
import { canHevc, useVersionChoice } from "./versionChoice";
import { kidsMay, useKid, useKidsRules } from "./kids";
import { type Incoming, sharedFilesNow, useShared } from "./shared";

const NONE = new Set<string>();

/**
 * The last titles built, and from what. Several screens use them at once (Home, its rows, the player,
 * the app's background work); one build serves them all, as it takes a while with thousands of videos.
 * Two are kept: your own titles, and those with the ones shared with you (the same one when there are none).
 */
let built: { from: unknown[]; titles: Title[] }[] = [];
function titlesFrom(files: CloudFile[], progress: Record<string, Progress>, profile: string, chosen: Record<string, string>, downloaded: Set<string>, offline: boolean) {
  const hevc = canHevc();
  const from = [files, progress, profile, chosen, downloaded, offline, hevc];
  const hit = built.find((b) => b.from.every((x, i) => x === from[i]));
  if (hit) return hit.titles;
  const titles = buildLibrary(files, progress, { chosen, canHevc: hevc, downloaded, offline, profile });
  built = [{ from, titles }, ...built].slice(0, 2);
  return titles;
}

/** Your files and the shared ones, as one list (the same list for every screen, so the build above is shared). */
let merged: { own: CloudFile[]; list: Incoming[]; files: CloudFile[] } | undefined;
function withShared(own: CloudFile[], list: Incoming[]): CloudFile[] {
  if (!list.length) return own;
  if (merged?.own !== own || merged.list !== list) merged = { own, list, files: [...own, ...list.flatMap((s) => s.files)] };
  return merged.files;
}

/** The titles the watching profile may see (a kids profile: those rated for children), shared ones included. */
export function useTitles(): Title[] {
  const all = useBuilt(true);
  const kid = useKid();
  const rules = useKidsRules();
  return useMemo(() => (kid ? all.filter((t) => kidsMay(t, rules)) : all), [all, kid, rules]);
}

/**
 * Every title of yours, whoever is watching (background work: artwork, skips, sorting, TMDB lookups).
 * Titles shared with you aren't in it: they're someone else's and can't be changed.
 */
export function useAllTitles(): Title[] {
  return useBuilt(false);
}

function useBuilt(shared: boolean): Title[] {
  const own = useLibrary((s) => s.files);
  const list = useShared((s) => (shared ? s.list : NO_SHARES));
  const files = withShared(own, list);
  const { all: progress, profile } = useProgress();
  const chosen = useVersionChoice((s) => s.chosen);
  const offline = useLibrary((s) => s.offline);
  // Downloads only decide which copy plays while offline.
  const downloaded = useOffline((s) => (offline ? s.keys : NONE));
  return useMemo(() => titlesFrom(files, progress, profile, chosen, downloaded, offline), [files, progress, profile, chosen, downloaded, offline]);
}

const NO_SHARES: Incoming[] = [];

/** All the titles (shared ones too), outside a component (after marking something watched, for Trakt), with the newest progress. */
export function titlesNow(): Title[] {
  const { files, offline } = useLibrary.getState();
  const shared = sharedFilesNow();
  const downloaded = offline ? useOffline.getState().keys : NONE;
  const { profile } = useProgress.getState();
  return buildLibrary(shared.length ? [...files, ...shared] : files, progressNow(profile), { chosen: useVersionChoice.getState().chosen, canHevc: canHevc(), downloaded, offline, profile });
}

/** A title by id, or by an id it had before its copies were grouped (old links, the player's history). */
export function useTitle(id: string | undefined) {
  const titles = useTitles();
  return useMemo(() => (id ? titles.find((t) => t.id === id) || titles.find((t) => t.legacyIds?.includes(id)) : undefined), [titles, id]);
}
