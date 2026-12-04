/**
 * Mark movies and episodes watched or unwatched by hand. It shows on this device at once, then goes to
 * Telegram (so your other devices see it) and, when history sync is on, to Trakt.
 */
import { saveWatchProgress, useLibrary } from "@core/library";
import type { CloudFile } from "@core/types";
import { CheckCircleOutlineRounded, CheckCircleRounded } from "@mui/icons-material";
import { Button, IconButton } from "@mui/material";
import { titlesNow } from "./data";
import { hasWatched, isFinished, runtimeOf, type Video } from "./model";
import { saveManyLocalProgress, type Progress } from "./progress";
import { syncTrakt, traktOn, useTrakt } from "./trakt";

/** Telegram edits go one at a time, in the order they were made, so a quick watched → unwatched lands right. */
let queue: Promise<unknown> = Promise.resolve();
let traktTimer: ReturnType<typeof setTimeout> | undefined;
/** Marks not in Telegram yet (made offline, or the edit failed): sent when the app is back online. */
const pending = new Map<string, { file: CloudFile; wp: [number, number, number] }>();

function send(file: CloudFile, wp: [number, number, number]) {
  pending.set(file.key, { file, wp });
  queue = queue
    .then(async () => {
      if (pending.get(file.key)?.wp !== wp) return; // a newer mark for this video is on its way
      const { offline, backend } = useLibrary.getState();
      if (offline || !backend) return;
      await saveWatchProgress(file, wp);
      if (pending.get(file.key)?.wp === wp) pending.delete(file.key);
    })
    .catch(() => {});
}

const flush = () => {
  for (const p of [...pending.values()]) send(p.file, p.wp);
};
useLibrary.subscribe((s, prev) => {
  if (pending.size && s.backend && !s.offline && (prev.offline || !prev.backend)) flush();
});
window.addEventListener("online", () => pending.size && flush());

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
    send(v.file, [m.t, m.d, m.at]);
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
