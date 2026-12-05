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
import { current } from "./nav";
import { activeId, MAIN } from "./profiles";
import { progressNow, saveManyLocalProgress, type Progress } from "./progress";
import { syncTrakt, traktOn, useTrakt } from "./trakt";

/** Telegram edits go one at a time, in the order they were made, so a quick watched → unwatched lands right. */
let queue: Promise<unknown> = Promise.resolve();
let traktTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Marks not in Telegram yet, by file: kept on the device (also over a restart) and sent once the
 * library has been synced with Telegram, so they're compared with what's there now: one older than
 * Telegram's (another device watched since) is dropped, not sent. A failed edit waits for the next
 * sync (Sync now, or the next start).
 */
type Wp = [number, number, number];
const PENDING_KEY = `${NS}-watch-pending`;
/** By profile, then file. (1.6 before profiles kept them by file only: those are the first profile's.) */
let pending: Record<string, Record<string, Wp>> = (() => {
  try {
    const all = JSON.parse(localStorage.getItem(PENDING_KEY) || "{}");
    const flat = Object.entries(all).filter(([, v]) => Array.isArray(v));
    if (!flat.length) return all;
    const out: Record<string, Record<string, Wp>> = Object.fromEntries(Object.entries(all).filter(([, v]) => !Array.isArray(v))) as any;
    out[MAIN] = { ...out[MAIN], ...(Object.fromEntries(flat) as Record<string, Wp>) };
    return out;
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
const done = (profile: string, key: string, wp: Wp) => {
  if (pending[profile]?.[key] !== wp) return;
  delete pending[profile][key];
  if (!Object.keys(pending[profile]).length) delete pending[profile];
  keep();
};

function send(profile: string, key: string, wp: Wp) {
  (pending[profile] ||= {})[key] = wp;
  keep();
  queue = queue
    .then(async () => {
      if (pending[profile]?.[key] !== wp) return; // a newer mark for this video is on its way
      const { offline, backend, files, lastSync } = useLibrary.getState();
      // Not before a sync: until then the list is the one saved on this device, maybe out of date.
      if (offline || !backend || !lastSync) return;
      const file = files.find((f) => f.key === key);
      if (!file) return done(profile, key, wp); // deleted since
      // Played here since the mark (and not saved there yet)? Then that is what goes (the newest,
      // even while it's still held back from the screens by the player).
      const local = progressNow(profile)[key];
      const out: Wp = local && local.at > wp[2] ? [local.t, local.d, local.at] : wp;
      const meta = file.parts[0]?.meta;
      const there = profile === MAIN ? meta?.wp : meta?.wpp?.[profile];
      // While the player is open, only to Telegram: putting it in the library too would rebuild every
      // screen for a position this device already shows. The next change there (leaving the player
      // saves one) brings it in.
      if (!there || there[2] < out[2]) await saveWatchProgress(file, out, profile, { quiet: current()?.name === "player" });
      done(profile, key, wp);
    })
    .catch(() => {});
}

/**
 * Where playback got to, for your other devices: sent like a mark, one edit at a time, so it isn't
 * lost when the edit fails or the app is closed first (it goes after the next sync instead).
 */
export const keepPosition = (profile: string, key: string, wp: Wp) => send(profile, key, wp);

useLibrary.subscribe((s, prev) => {
  if (!s.backend && prev.backend) {
    // signed out: these were for that account's files
    pending = {};
    keep();
    return;
  }
  // a sync just finished: the list is what Telegram has now
  if (s.lastSync > prev.lastSync && s.backend && !s.offline) {
    for (const [profile, marks] of Object.entries(pending)) for (const [key, wp] of Object.entries(marks)) send(profile, key, wp);
  }
});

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
  const profile = activeId();
  saveManyLocalProgress(marks, profile);
  for (const v of todo) {
    const m = marks[v.file.key];
    send(profile, v.file.key, [m.t, m.d, m.at]);
  }
  // Trakt: finished here and not there yet gets added by the next sync. Unwatched isn't removed from
  // your Trakt history (that would delete plays other apps logged); it just isn't marked again here.
  if (on && profile === MAIN && traktOn() && useTrakt.getState().saved?.history !== false) {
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
