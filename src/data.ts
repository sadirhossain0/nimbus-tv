import { useLibrary } from "@core/library";
import { useOffline } from "@core/offline";
import { useMemo } from "react";
import { buildLibrary, type Title } from "./model";
import { useProgress } from "./progress";
import { canHevc, useVersionChoice } from "./versionChoice";
import { kidsMay, useKid, useKidsRules } from "./kids";

const NONE = new Set<string>();

/** The titles the watching profile may see (a kids profile: those rated for children). */
export function useTitles(): Title[] {
  const all = useAllTitles();
  const kid = useKid();
  const rules = useKidsRules();
  return useMemo(() => (kid ? all.filter((t) => kidsMay(t, rules)) : all), [all, kid, rules]);
}

/** Every title, whoever is watching (background work: artwork, skips, sorting, TMDB lookups). */
export function useAllTitles(): Title[] {
  const files = useLibrary((s) => s.files);
  const { all: progress, profile } = useProgress();
  const chosen = useVersionChoice((s) => s.chosen);
  const offline = useLibrary((s) => s.offline);
  // Downloads only decide which copy plays while offline.
  const downloaded = useOffline((s) => (offline ? s.keys : NONE));
  return useMemo(() => buildLibrary(files, progress, { chosen, canHevc: canHevc(), downloaded, offline, profile }), [files, progress, profile, chosen, downloaded, offline]);
}

/** The same titles, outside a component (after marking something watched, for Trakt). */
export function titlesNow(): Title[] {
  const { files, offline } = useLibrary.getState();
  const downloaded = offline ? useOffline.getState().keys : NONE;
  const { all, profile } = useProgress.getState();
  return buildLibrary(files, all, { chosen: useVersionChoice.getState().chosen, canHevc: canHevc(), downloaded, offline, profile });
}

/** A title by id, or by an id it had before its copies were grouped (old links, the player's history). */
export function useTitle(id: string | undefined) {
  const titles = useTitles();
  return useMemo(() => (id ? titles.find((t) => t.id === id) || titles.find((t) => t.legacyIds?.includes(id)) : undefined), [titles, id]);
}
