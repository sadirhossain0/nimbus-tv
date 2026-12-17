/**
 * Sorting downloads: videos that arrive in the library's inbox (the top folder, or /Downloads
 * where the downloader bot puts them) are identified from their names (and TMDB, when it's on) and
 * filed into Movies, TV Series or Anime, next to what's already there.
 *
 * Only on strong evidence, since a wrong filing is worse than none: release details in the name
 * (WEB-DL, x265, [Group]…, not just "1080p": "Holiday 2019 1080p" could be a home video), an
 * episode marker for a show, the year for a film, and TMDB having that very name. A new S01E02 episode
 * of a show already in the library needs no release details. Without TMDB, a show that isn't in
 * the library yet asks (TV series or anime?). Everything else waits in
 * "Sort downloads" with its best guess. What was sorted remembers where it came from (md.of, on
 * the file itself, so every device knows): Undo moves it back and leaves it alone from then on.
 */
import { NS } from "@config";
import { moveFiles, moveWithDetails, useLibrary } from "@core/library";
import type { CloudFile, MediaDetails, RawItem } from "@core/types";
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { useAdder } from "./adder";
import type { Title, Video } from "./model";
import { useNav } from "./nav";
import { identify, isInbox, placeFor, settle, type Guess, type Search, type SeasonInfo, type Seasons } from "./sortGuess";
import { markScanned, scanFile, wasScanned } from "./libraryScan";
import { fileProblem, runBatch, type BatchState } from "./sortBatch";
import { loadSeasons, searchTmdb, tmdbOn, useTmdb } from "./tmdb";

export { identify, isInbox, settle, type Guess };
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

const keyOf = (i: RawItem) => `${i.src}:${i.id}`;
/**
 * The file as the library has it right now: its details may have changed since the list was made
 * (skip markers found in the background, say), and the edit rewrites them all.
 */
function current(file: CloudFile): CloudFile {
  const items = useLibrary.getState().items;
  const now = (p: RawItem) => items.find((x) => keyOf(x) === keyOf(p)) || p;
  return { ...file, parts: file.parts.map(now), extraParts: file.extraParts?.map(now) };
}
const mdOf = (f: CloudFile) => ({ ...((f.parts[0]?.meta?.md || {}) as MediaDetails) });

/** File one video (and its subtitles) where the guess says. */
export async function fileVideo(v: Video, g: Guess, titles: Title[], tmdbMatches?: Record<string, { id: number } | null>) {
  const file = current(v.file);
  const { folder, md } = placeFor(g, file, titles, tmdbMatches);
  await moveWithDetails(file, folder, md);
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
  const file = current(v.file);
  const md = mdOf(file);
  const back = md.of || "/";
  for (const k of ["of", "t", "y", "s", "e", "en", "tm"] as const) delete md[k];
  md.ks = 1;
  await moveWithDetails(file, back, md);
  const subs = companions(v);
  if (subs.length) await moveFiles(subs, back).catch(() => {});
}

/** Leave an unsorted video where it is (no more guessing). */
export async function leaveIt(v: Video) {
  const file = current(v.file);
  await moveWithDetails(file, file.folder || "/", { ...mdOf(file), ks: 1 });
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

// ---- many at once (Sort downloads' selection) ----------------------------------------------

interface Filed { key: string; name: string; file: CloudFile; from: string; md: MediaDetails | undefined; subs: CloudFile[] }
export const useBatch = create<BatchState & { running: boolean; stopping: boolean; filed: Filed[]; undoing: boolean; skipped: string; kind: "file" | "undo" | "leave" }>(() => ({
  total: 0, done: 0, failed: [], waiting: 0, running: false, stopping: false, filed: [], undoing: false, skipped: "", kind: "file",
}));
/** Put back by Undo: not filed automatically again this session. */
const held = new Set<string>();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** File these (one Undo puts them all back). Auto-sorting waits meanwhile. */
export async function fileMany(items: { v: Video; g: Guess }[], titles: Title[], skipped = "") {
  if (useBatch.getState().running) return;
  const matches = useTmdb.getState().matches;
  useBatch.setState({ running: true, stopping: false, filed: [], failed: [], done: 0, total: items.length, waiting: 0, stopped: undefined, skipped, kind: "file" });
  // Wait for a step of auto-sorting already under way (it could be editing one of these).
  while (working) await sleep(200);
  try {
    const { filed, state } = await runBatch(items, {
      file: async (v, g) => {
        const file = current(v.file);
        const rec: Filed = { key: v.file.key, name: v.file.name, file, from: file.folder || "/", md: file.parts[0]?.meta?.md as MediaDetails | undefined, subs: companions(v) };
        await fileVideo(v, g, titles, matches);
        return rec;
      },
      sleep,
      stop: () => useBatch.getState().stopping,
      progress: (st) => useBatch.setState({ ...st }),
    });
    useBatch.setState({ ...state, filed });
  } finally {
    useBatch.setState({ running: false, stopping: false });
  }
}

/** Leave these where they are (no Undo needed: they're only marked as looked at). */
export async function leaveMany(videos: Video[]) {
  if (useBatch.getState().running) return;
  useBatch.setState({ running: true, stopping: false, filed: [], failed: [], done: 0, total: videos.length, waiting: 0, stopped: undefined, skipped: "", kind: "leave" });
  while (working) await sleep(200);
  try {
    const { state } = await runBatch(videos.map((v) => ({ v, g: null as never })), {
      file: (v) => leaveIt(v), sleep, stop: () => useBatch.getState().stopping, progress: (st) => useBatch.setState({ ...st }),
    });
    useBatch.setState({ ...state });
  } finally {
    useBatch.setState({ running: false, stopping: false });
  }
}

export const stopMany = () => useBatch.setState({ stopping: true });

/** Undo the last batch: every video back where it was, with the details it had. */
export async function undoMany() {
  const b = useBatch.getState();
  if (b.running || b.undoing || !b.filed.length) return;
  useBatch.setState({ kind: "undo", undoing: true, running: true, stopping: false, total: b.filed.length, done: 0, failed: [], waiting: 0, stopped: undefined, skipped: "" });
  const left = [...b.filed];
  try {
    const { state } = await runBatch(left.map((f) => ({ v: { file: { key: f.key, name: f.name } } as Video, g: null as never })), {
      file: async (v) => {
        const f = left.find((x) => x.key === v.file.key)!;
        held.add(f.key);
        await moveWithDetails(current(f.file), f.from, f.md);
        if (f.subs.length) await moveFiles(f.subs.map(current), f.from).catch(() => {});
        f.key = "";
        return null;
      },
      sleep,
      stop: () => useBatch.getState().stopping,
      progress: (st) => useBatch.setState({ ...st }),
    });
    // What couldn't be put back (Stop, offline) can still be undone.
    useBatch.setState({ ...state, filed: left.filter((f) => f.key) });
  } finally {
    useBatch.setState({ running: false, undoing: false, stopping: false });
  }
}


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
const seasonLists = new Map<number, Promise<SeasonInfo[]>>();
/** A show's TMDB seasons, once per show. */
const seasons: Seasons = (id) => {
  let p = seasonLists.get(id);
  if (!p) {
    p = loadSeasons(id);
    seasonLists.set(id, p);
    p.catch(() => seasonLists.delete(id));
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
/** Telegram or TMDB unreachable, or Telegram asking to slow down: everything waits. */
let pausedUntil = 0;
let backoff = 60_000;


/** One video per step: work out what it is; file it if sure (and sorting is on). */
export async function sortStep(titles: Title[]) {
  if (working || useBatch.getState().running || !quiet() || Date.now() < pausedUntil) return;
  const list = waiting(titles);
  const { guesses } = useGuesses.getState();
  const matches = useTmdb.getState().matches;
  const withTmdb = tmdbOn() && useTmdb.getState().status !== "badkey";
  const auto = useSortPref.getState().on;
  const fresh = (v: Video) => (failedAt.get(v.file.key) || 0) < Date.now() - 10 * 60_000 && !held.has(v.file.key);
  const ready = (v: Video) => { const g = guesses[v.file.key]; return !!g && settle(g, titles, matches).sure; };
  // Not sure from its name: look inside the file once (also videos guessed before the scan existed).
  const scanDue = (v: Video) => { const g = guesses[v.file.key]; return v.file.key in guesses && (!g || !g.sure) && !wasScanned(v.file.key); };
  const target =
    (auto && list.find((v) => fresh(v) && ready(v))) ||
    list.find((v) => fresh(v) && (!(v.file.key in guesses) || (withTmdb && guesses[v.file.key] && !guesses[v.file.key]!.checked))) ||
    list.find((v) => fresh(v) && scanDue(v));
  if (!target) return;
  working = true;
  useGuesses.setState({ busy: true });
  try {
    let g = guesses[target.file.key];
    if (g === undefined || (withTmdb && g && !g.checked)) {
      // (Found inside the file before TMDB was on: looked at again the same way, now with TMDB.)
      g = g?.via ? (await scanFile(target.file, withTmdb ? search : undefined)) ?? g : await identify(target.file.name, withTmdb ? search : undefined, withTmdb ? { seasons } : {});
      if (g && withTmdb) g.checked = true;
      useGuesses.setState((s) => ({ guesses: { ...s.guesses, [target.file.key]: g ?? null } }));
    }
    if ((!g || !g.sure) && !wasScanned(target.file.key)) {
      const found = await scanFile(target.file, withTmdb ? search : undefined);
      markScanned(target.file.key);
      if (found && (!g || found.sure || (!g.tm && found.tm))) {
        if (withTmdb) found.checked = true;
        g = found;
        useGuesses.setState((s) => ({ guesses: { ...s.guesses, [target.file.key]: found } }));
      }
    }
    if (g && auto && settle(g, titles, matches).sure) await fileVideo(target, g, titles, matches);
    backoff = 60_000;
  } catch (e: any) {
    const m = String(e?.errorMessage || e?.message || e);
    console.warn("[sort]", target.file.name, e);
    if (fileProblem(m)) {
      failedAt.set(target.file.key, Date.now());
      const had = useGuesses.getState().guesses[target.file.key];
      // Couldn't file it (a caption too long, say): it waits for a look instead.
      if (had?.sure) useGuesses.setState((s) => ({ guesses: { ...s.guesses, [target.file.key]: { ...had, sure: false, why: `Couldn't file it: ${m}` } } }));
    } else {
      // Not this file's fault: try again later (as long as Telegram asks, if it says), starting
      // with the others, so one file that keeps failing can't hold up the rest.
      failedAt.set(target.file.key, Date.now());
      const wait = Number(e?.seconds) > 0 ? Number(e.seconds) * 1000 + 5000 : backoff;
      pausedUntil = Date.now() + wait;
      backoff = Math.min(backoff * 2, 30 * 60_000);
    }
  } finally {
    working = false;
    useGuesses.setState({ busy: false });
  }
}

/** Work out the guesses for these videos now (the Sort downloads screen is open). */
export async function guessNow(videos: Video[]) {
  const withTmdb = tmdbOn() && useTmdb.getState().status !== "badkey";
  // Shown in batches: one screen update per guess is slow with hundreds waiting.
  let found: Record<string, Guess | null> = {};
  let last = Date.now();
  const flush = () => {
    if (!Object.keys(found).length) return;
    const add = found;
    found = {};
    last = Date.now();
    useGuesses.setState((s) => ({ guesses: { ...s.guesses, ...add } }));
  };
  for (const v of videos) {
    const had = useGuesses.getState().guesses[v.file.key];
    if (had !== undefined && !(withTmdb && had && !had.checked)) continue;
    try {
      const g = await identify(v.file.name, withTmdb ? search : undefined, withTmdb ? { seasons } : {});
      if (g && withTmdb) g.checked = true;
      found[v.file.key] = g ?? null;
    } catch (e) {
      console.warn("[sort]", v.file.name, e);
    }
    if (Date.now() - last > 250) flush();
  }
  flush();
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
