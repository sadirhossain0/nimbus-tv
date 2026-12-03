/**
 * In the background, while the app is open and nothing plays: works out intros and credits for
 * videos that have fingerprints, and fingerprints videos that came in another way (downloader
 * bot, Nimbus, a Telegram chat, another device), only around where you are in the shows you
 * watch (see wanted). Streaming a video's start and end costs data once per video; Settings →
 * Skip intro & credits turns it off.
 */
import { NS } from "@config";
import { useLibrary } from "@core/library";
import { useEffect, useRef } from "react";
import { useAdder } from "./adder";
import { artBusy } from "./autoart";
import { nextUp, type Title, type Video } from "./model";
import { useNav } from "./nav";
import { detectAndSave, hasFingerprint, needsDetect, saveFingerprint, scanVideo, useSkipPrefs } from "./skips";

const TRIED = `${NS}-fp-tried`;
const RETRY_AFTER = 7 * 24 * 3600 * 1000;
/** Detection that failed (offline, say): not again for a while. */
const failed = new Map<string, number>();

function tried(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(TRIED) || "{}");
  } catch {
    return {};
  }
}
function markTried(key: string) {
  try {
    localStorage.setItem(TRIED, JSON.stringify({ ...tried(), [key]: Date.now() }));
  } catch {
    /* storage full */
  }
}

const quiet = () =>
  document.visibilityState === "visible" &&
  !useLibrary.getState().offline &&
  !useLibrary.getState().syncing &&
  !useNav.getState().stack.some((r) => r.name === "player") &&
  !useAdder.getState().jobs.some((j) => j.stage !== "done" && j.stage !== "error") &&
  !artBusy();

let busy = false;
let abort: AbortController | null = null;
export const skipsBusy = () => busy;

/** Titles being watched first, then the newest. */
const order = (titles: Title[]) => [...titles].sort((a, b) => b.lastWatched - a.lastWatched || b.added - a.added);

const NEW_FOR = 14 * 24 * 3600 * 1000;
/**
 * The videos worth streaming a fingerprint for: streaming costs data (about the first 10 and last
 * 8 minutes of an episode), so not the whole library. For a show being watched: the episode up
 * next, the two after it and the one before it (to compare with). For a show added in the last
 * two weeks and not started: its first two episodes. For a film being watched: that film (its
 * credits). Videos added through this app are fingerprinted from the file while uploading.
 */
export function wanted(titles: Title[], now = Date.now()) {
  const out: { t: Title; v: Video }[] = [];
  for (const t of order(titles)) {
    if (t.lastWatched) {
      const up = nextUp(t);
      if (up.how === "done") continue;
      if (t.kind === "movie") {
        if (up.how === "resume") out.push({ t, v: up.video });
        continue;
      }
      const i = Math.max(0, t.videos.indexOf(up.video));
      const near = [i, i + 1, i + 2, i - 1, i + 3].filter((k) => k >= 0 && k < t.videos.length).slice(0, 4);
      for (const k of near) out.push({ t, v: t.videos[k] });
    } else if (t.kind === "show" && now - t.added < NEW_FOR) {
      for (const v of t.videos.slice(0, 2)) out.push({ t, v });
    }
  }
  return out;
}

async function work(titles: Title[]) {
  if (busy || !quiet()) return;
  // 1. Work out intros and credits where fingerprints are ready (cheap: a few KB each).
  for (const t of order(titles)) {
    for (const v of t.videos) {
      if ((failed.get(v.ref) || 0) > Date.now() - 10 * 60_000) continue;
      if (!needsDetect(t, v, hasFingerprint)) continue;
      busy = true;
      try {
        await detectAndSave(t, v);
      } catch (e) {
        console.warn("[skips] couldn't work out", v.file.name, e);
        failed.set(v.ref, Date.now());
      } finally {
        busy = false;
      }
      return;
    }
  }
  // 2. Fingerprint the next video that has none.
  if (!useSkipPrefs.getState().find) return;
  const t0 = tried();
  let todo: { t: Title; v: Video } | null = null;
  for (const c of wanted(titles)) {
    const x = c.v;
    if (!hasFingerprint(x) && !x.file.missing.length && !(t0[x.file.key] && Date.now() - t0[x.file.key] < RETRY_AFTER)) {
      todo = c;
      break;
    }
  }
  if (!todo) return;
  busy = true;
  abort = new AbortController();
  try {
    const fp = await scanVideo(todo.v.file, todo.t.kind, abort.signal);
    await saveFingerprint(todo.v.ref, fp);
  } catch (e) {
    console.warn("[skips] no fingerprint for", todo.v.file.name, e);
    if (!abort.signal.aborted) markTried(todo.v.file.key);
  } finally {
    busy = false;
    abort = null;
  }
}

/** Runs while the app is open; one step every few seconds. */
export function useAutoSkips(titles: Title[], enabled: boolean) {
  const latest = useRef(titles);
  latest.current = titles;
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => {
      if (busy && abort && !quiet()) abort.abort(); // something started playing: stop, retry later
      else work(latest.current);
    }, 5000);
    return () => clearInterval(id);
  }, [enabled]);
}
