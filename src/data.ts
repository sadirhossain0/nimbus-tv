import { useLibrary } from "@core/library";
import { useOffline } from "@core/offline";
import { useMemo } from "react";
import { buildLibrary, type Title } from "./model";
import { useProgress } from "./progress";
import { canHevc, useVersionChoice } from "./versionChoice";
import { kidsMay, useKid, useKidsRules } from "./kids";
import { type Incoming, sharedFilesNow, useShared } from "./shared";

const NONE = new Set<string>();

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

function useBuilt(withShared: boolean): Title[] {
  const own = useLibrary((s) => s.files);
  const shared = useShared((s) => (withShared ? s.list : NO_SHARES));
  const files = useMemo(() => (shared.length ? [...own, ...shared.flatMap((s) => s.files)] : own), [own, shared]);
  const { all: progress, profile } = useProgress();
  const chosen = useVersionChoice((s) => s.chosen);
  const offline = useLibrary((s) => s.offline);
  // Downloads only decide which copy plays while offline.
  const downloaded = useOffline((s) => (offline ? s.keys : NONE));
  return useMemo(() => buildLibrary(files, progress, { chosen, canHevc: canHevc(), downloaded, offline, profile }), [files, progress, profile, chosen, downloaded, offline]);
}

const NO_SHARES: Incoming[] = [];

/** All the titles (shared ones too), outside a component (after marking something watched, for Trakt). */
export function titlesNow(): Title[] {
  const { files, offline } = useLibrary.getState();
  const shared = sharedFilesNow();
  const downloaded = offline ? useOffline.getState().keys : NONE;
  const { all, profile } = useProgress.getState();
  return buildLibrary(shared.length ? [...files, ...shared] : files, all, { chosen: useVersionChoice.getState().chosen, canHevc: canHevc(), downloaded, offline, profile });
}

/** A title by id, or by an id it had before its copies were grouped (old links, the player's history). */
export function useTitle(id: string | undefined) {
  const titles = useTitles();
  return useMemo(() => (id ? titles.find((t) => t.id === id) || titles.find((t) => t.legacyIds?.includes(id)) : undefined), [titles, id]);
}
