/**
 * Sorting downloads: videos that arrive in the library's inbox (the top folder, or /Downloads
 * where the downloader bot puts them) are identified from their names (and TMDB, when it's on) and
 * filed into Movies, TV Series or Anime, next to what's already there.
 *
 * Only on strong evidence, since a wrong filing is worse than none: a show needs an episode
 * marker in the name, a film its year and release details (1080p, WEB-DL…: "Holiday 2019" could
 * be a home video), and TMDB has to agree (without TMDB: only S01E02-style episodes and films with
 * release details). Everything else waits in
 * "Sort downloads" with its best guess. What was sorted remembers where it came from (md.of, on
 * the file itself, so every device knows): Undo moves it back and leaves it alone from then on.
 */
import { NS } from "@config";
import { moveFiles, moveWithDetails, useLibrary } from "@core/library";
import type { MediaDetails } from "@core/types";
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { useAdder } from "./adder";
import type { Title, Video } from "./model";
import { useNav } from "./nav";
import { identify, isInbox, placeFor, type Guess, type Search } from "./sortGuess";
import { searchTmdb, tmdbOn, useTmdb } from "./tmdb";

export { identify, isInbox, type Guess };
export type { SortCat } from "./sortGuess";

// ---- doing it ------------------------------------------------------------------------------

const PREF = `${NS}-auto-sort`;
export const useSortPref = create<{ on: boolean }>(() => ({ on: readPref() }));
function readPref() {
  try {
    return localStorage.getItem(PREF) !== "0";
  } catch {
    return true;
  }
}
export function setSortPref(on: boolean) {
  try {
    localStorage.setItem(PREF, on ? "1" : "0");
  } catch {
    /* private mode */
  }
  useSortPref.setState({ on });
}

/** Best guesses for what's waiting (this device; worked out again after a restart). */
export const useGuesses = create<{ guesses: Record<string, Guess | null>; busy: boolean }>(() => ({ guesses: {}, busy: false }));

/** Files that move with a video: its subtitles. */
const companions = (v: Video) => v.sidecars.map((s) => s.file);

/** File one video (and its subtitles) where the guess says. */
export async function fileVideo(v: Video, g: Guess, titles: Title[], tmdbMatches?: Record<string, { id: number } | null>) {
  const { folder, md } = placeFor(g, v.file, titles, tmdbMatches);
  await moveWithDetails(v.file, folder, md);
  const subs = companions(v);
  if (subs.length) await moveFiles(subs, folder).catch(() => {});
  useGuesses.setState((s) => {
    const guesses = { ...s.guesses };
    delete guesses[v.file.key];
    return { guesses };
  });
  return folder;
}

/** Put a sorted video back where it came from and leave it there. */
export async function undoSort(v: Video) {
  const md = { ...((v.file.parts[0]?.meta?.md || {}) as MediaDetails) };
  const back = md.of || "/";
  for (const k of ["of", "t", "y", "s", "e", "en", "tm"] as const) delete md[k];
  md.ks = 1;
  await moveWithDetails(v.file, back, md);
  const subs = companions(v);
  if (subs.length) await moveFiles(subs, back).catch(() => {});
}

/** Leave an unsorted video where it is (no more guessing). */
export async function leaveIt(v: Video) {
  const md = { ...((v.file.parts[0]?.meta?.md || {}) as MediaDetails), ks: 1 as const };
  await moveWithDetails(v.file, v.file.folder || "/", md);
  useGuesses.setState((s) => {
    const guesses = { ...s.guesses };
    delete guesses[v.file.key];
    return { guesses };
  });
}

/** Videos waiting to be sorted: in the inbox, not left there on purpose. */
export function waiting(titles: Title[]) {
  const out: Video[] = [];
  for (const t of titles) {
    if (t.cat !== "unsorted") continue;
    for (const v of t.videos) {
      const md = v.file.parts[0]?.meta?.md as MediaDetails | undefined;
      if (!md?.ks && isInbox(v.file.folder) && !v.file.vault && !v.file.missing.length) out.push(v);
    }
  }
  return out;
}

/** Sorted automatically, newest first (Undo). */
export function sortedAutomatically(titles: Title[]) {
  const out: { t: Title; v: Video }[] = [];
  for (const t of titles) for (const v of t.videos) if ((v.file.parts[0]?.meta?.md as MediaDetails | undefined)?.of !== undefined) out.push({ t, v });
  return out.sort((a, b) => b.v.file.date - a.v.file.date);
}

export const sortOnline = () => !useLibrary.getState().offline;

// ---- in the background ---------------------------------------------------------------------

const searches = new Map<string, Promise<any[]>>();
/** TMDB searches, once per name (a season's episodes ask the same thing). */
const search: Search = (q, kind, year) => {
  const k = `${kind}|${q}|${year ?? ""}`;
  let p = searches.get(k);
  if (!p) {
    p = searchTmdb(q, kind, year);
    searches.set(k, p);
    p.catch(() => searches.delete(k));
  }
  return p;
};

const quiet = () =>
  document.visibilityState === "visible" &&
  !useLibrary.getState().offline &&
  !useLibrary.getState().syncing &&
  !useNav.getState().stack.some((r) => r.name === "player") &&
  !useAdder.getState().jobs.some((j) => j.stage !== "done" && j.stage !== "error");

const failedAt = new Map<string, number>();
let working = false;

/** One video per step: work out what it is; file it if sure (and sorting is on). */
export async function sortStep(titles: Title[]) {
  if (working || !quiet()) return;
  const list = waiting(titles);
  const { guesses } = useGuesses.getState();
  const withTmdb = tmdbOn() && useTmdb.getState().status !== "badkey";
  const auto = useSortPref.getState().on;
  const fresh = (v: Video) => (failedAt.get(v.file.key) || 0) < Date.now() - 10 * 60_000;
  const target =
    (auto && list.find((v) => guesses[v.file.key]?.sure && fresh(v))) ||
    list.find((v) => fresh(v) && (!(v.file.key in guesses) || (withTmdb && guesses[v.file.key] && !guesses[v.file.key]!.checked)));
  if (!target) return;
  working = true;
  useGuesses.setState({ busy: true });
  try {
    let g = guesses[target.file.key];
    if (g === undefined || (withTmdb && g && !g.checked)) {
      g = await identify(target.file.name, withTmdb ? search : undefined);
      if (g && withTmdb) g.checked = true;
      useGuesses.setState((s) => ({ guesses: { ...s.guesses, [target.file.key]: g ?? null } }));
    }
    if (g?.sure && auto) await fileVideo(target, g, titles, useTmdb.getState().matches);
  } catch (e: any) {
    console.warn("[sort]", target.file.name, e);
    failedAt.set(target.file.key, Date.now());
    const had = useGuesses.getState().guesses[target.file.key];
    // Couldn't file it (a caption too long, say): it waits for a look instead.
    if (had?.sure) useGuesses.setState((s) => ({ guesses: { ...s.guesses, [target.file.key]: { ...had, sure: false, why: `Couldn't file it: ${String(e?.message || e)}` } } }));
  } finally {
    working = false;
    useGuesses.setState({ busy: false });
  }
}

/** Work out the guesses for these videos now (the Sort downloads screen is open). */
export async function guessNow(videos: Video[]) {
  const withTmdb = tmdbOn() && useTmdb.getState().status !== "badkey";
  for (const v of videos) {
    const had = useGuesses.getState().guesses[v.file.key];
    if (had !== undefined && !(withTmdb && had && !had.checked)) continue;
    try {
      const g = await identify(v.file.name, withTmdb ? search : undefined);
      if (g && withTmdb) g.checked = true;
      useGuesses.setState((s) => ({ guesses: { ...s.guesses, [v.file.key]: g ?? null } }));
    } catch (e) {
      console.warn("[sort]", v.file.name, e);
    }
  }
}

/** Runs while the app is open. */
export function useAutoSort(titles: Title[]) {
  const latest = useRef(titles);
  latest.current = titles;
  useEffect(() => {
    const id = setInterval(() => sortStep(latest.current), 3000);
    return () => clearInterval(id);
  }, []);
}
