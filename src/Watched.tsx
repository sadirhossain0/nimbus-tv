/**
 * Mark movies and episodes watched or unwatched by hand. It shows on this device at once, then goes to
 * Telegram (so your other devices see it) and, when history sync is on, to Trakt.
 */
import { saveWatchProgress, useLibrary } from "@core/library";
import { NS } from "@config";
import { CheckCircleOutlineRounded, CheckCircleRounded } from "@mui/icons-material";
import { Button, IconButton } from "@mui/material";
import { titlesNow } from "./data";
import { hasWatched, isFinished, runtimeOf, type Video } from "./model";
import { saveManyLocalProgress, useProgress, type Progress } from "./progress";
import { syncTrakt, traktOn, useTrakt } from "./trakt";

/** Telegram edits go one at a time, in the order they were made, so a quick watched → unwatched lands right. */
let queue: Promise<unknown> = Promise.resolve();
let traktTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Marks not in Telegram yet (made offline, or the edit failed), by file: sent when the app is back
 * online, also after a restart. One older than what Telegram already has (another device watched
 * since) is dropped, not sent.
 */
type Wp = [number, number, number];
const PENDING_KEY = `${NS}-watch-pending`;
const pending: Record<string, Wp> = (() => {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) || "{}");
  } catch {
    return {};
  }
})();
const keep = () => {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    /* storage full: still kept in memory */
  }
};

function send(key: string, wp: Wp) {
  pending[key] = wp;
  keep();
  queue = queue
    .then(async () => {
      if (pending[key] !== wp) return; // a newer mark for this video is on its way
      const { offline, backend, files } = useLibrary.getState();
      if (offline || !backend) return;
      const file = files.find((f) => f.key === key);
      if (!file) return; // not loaded yet (or gone): kept until it is
      // Played here since the mark (and not saved there yet)? Then that is what goes.
      const local = useProgress.getState().all[key];
      const out: Wp = local && local.at > wp[2] ? [local.t, local.d, local.at] : wp;
      const there = file.parts[0]?.meta?.wp;
      if (!there || there[2] < out[2]) await saveWatchProgress(file, out);
      if (pending[key] === wp) {
        delete pending[key];
        keep();
      }
    })
    .catch(() => {});
}

const flush = () => {
  for (const [key, wp] of Object.entries(pending)) send(key, wp);
};
useLibrary.subscribe((s, prev) => {
  if (!Object.keys(pending).length || !s.backend || s.offline) return;
  // back online, signed in, or the library just loaded
  if (prev.offline || !prev.backend || (!prev.files.length && s.files.length)) flush();
});
window.addEventListener("online", () => Object.keys(pending).length && flush());

export function setWatched(videos: Video[], on: boolean) {
  // Only what changes: finished ones stay as they were; unwatched clears anything started or finished.
  const todo = videos.filter((v) => (on ? !isFinished(v.progress) : hasWatched(v.progress)));
  if (!todo.length) return;
  const now = Date.now();
  const marks: Record<string, Progress> = {};
  todo.forEach((v, i) => {
    const d = Math.round(runtimeOf(v)) || 1;
    // A millisecond apart, as if watched in order, so "next up" is the episode after the last one.
    marks[v.file.key] = on ? { t: d, d, at: now + i } : { t: 0, d: 0, at: now + i };
  });
  saveManyLocalProgress(marks);
  for (const v of todo) {
    const m = marks[v.file.key];
    send(v.file.key, [m.t, m.d, m.at]);
  }
  // Trakt: finished here and not there yet gets added by the next sync. Unwatched isn't removed from
  // your Trakt history (that would delete plays other apps logged); it just isn't marked again here.
  if (on && traktOn() && useTrakt.getState().saved?.history !== false) {
    clearTimeout(traktTimer);
    traktTimer = setTimeout(() => syncTrakt(titlesNow()), 3000);
  }
}

/** "Mark watched" for a movie or a season; the same button says "Mark unwatched" once all are. */
export function MarkWatchedButton({ videos, what, before }: { videos: Video[]; what?: string; before?: () => void }) {
  if (!videos.length) return null;
  const all = videos.every((v) => isFinished(v.progress));
  return (
    <Button data-nav data-testid="mark-watched" aria-pressed={all} startIcon={all ? <CheckCircleRounded sx={{ color: "#7ee0a1" }} /> : <CheckCircleOutlineRounded />}
      onClick={() => {
        before?.();
        setWatched(videos, !all);
      }}
      sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>
      {`Mark ${what ? `${what} ` : ""}${all ? "unwatched" : "watched"}`}
    </Button>
  );
}

/** The tick next to an episode: press it to mark that one watched or unwatched. */
export function EpisodeWatchedButton({ v }: { v: Video }) {
  const done = isFinished(v.progress);
  return (
    <IconButton data-nav data-testid="episode-watched" aria-pressed={done} aria-label={`Mark ${v.name} ${done ? "unwatched" : "watched"}`}
      onClick={() => setWatched([v], !done)} sx={{ color: done ? "#7ee0a1" : "rgba(255,255,255,0.75)", "&:focus-visible": { outline: "2px solid #fff" } }}>
      {done ? <CheckCircleRounded /> : <CheckCircleOutlineRounded />}
    </IconButton>
  );
}
