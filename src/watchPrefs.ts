/**
 * Watching for a while: the audio and subtitle language picked for each show (remembered on this
 * device), the sleep timer, and "Are you still watching?" after a few episodes in a row with no one
 * touching the remote.
 */
import { NS } from "@config";
import { create } from "zustand";

// ---- languages per show --------------------------------------------------------------------

const LANGS = `${NS}-show-langs`;
/** Shows remembered (the most recently changed are kept). */
const MAX_SHOWS = 300;

/** `audio`: a track's language (or its label); `sub`: a subtitle language, null = picked Off. */
export interface ShowLang {
  audio?: string;
  sub?: string | null;
  at: number;
}

function readAll(): Record<string, ShowLang> {
  try {
    const v = JSON.parse(localStorage.getItem(LANGS) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export function showLang(titleId: string): ShowLang | undefined {
  return readAll()[titleId];
}

export function saveShowLang(titleId: string, p: { audio?: string; sub?: string | null }) {
  const all = readAll();
  all[titleId] = { ...all[titleId], ...p, at: Date.now() };
  const ids = Object.keys(all);
  if (ids.length > MAX_SHOWS) {
    ids.sort((a, b) => all[a].at - all[b].at).slice(0, ids.length - MAX_SHOWS).forEach((id) => delete all[id]);
  }
  try {
    localStorage.setItem(LANGS, JSON.stringify(all));
  } catch {
    /* storage blocked: this visit only */
  }
}

/** The audio track matching a remembered choice: the same name, else the same language. */
export function pickAudio<T extends { lang?: string; label: string }>(tracks: T[], want: string | undefined): T | undefined {
  if (!want) return undefined;
  const w = want.toLowerCase();
  return tracks.find((t) => t.label.toLowerCase() === w) || tracks.find((t) => t.lang && t.lang.toLowerCase() === w);
}

/**
 * What to remember for an audio track: its language (names change between episodes: "Japanese",
 * "Japanese 5.1"), or its name when it has none or shares it (English and English commentary).
 */
export function audioKey<T extends { lang?: string; label: string }>(t: T, all: T[]): string {
  const lang = t.lang && t.lang !== "und" ? t.lang : "";
  return lang && all.filter((x) => x.lang === t.lang).length === 1 ? lang : t.label;
}

// ---- sleep timer ---------------------------------------------------------------------------

/**
 * `at`: when to pause (ms) and `mins` the choice; `end`: at the end of the current episode or movie.
 * It carries on into the next episode, and is forgotten when the app restarts.
 */
export const useSleep = create<{ at: number | null; mins: number | null; end: boolean }>(() => ({ at: null, mins: null, end: false }));
export const SLEEP_CHOICES = [15, 30, 45, 60, 90] as const;
export function setSleep(choice: number | "end" | null) {
  useSleep.setState(
    choice === "end" ? { at: null, mins: null, end: true } : choice ? { at: Date.now() + choice * 60_000, mins: choice, end: false } : { at: null, mins: null, end: false },
  );
}
export const sleepLabel = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);

// ---- are you still watching? ---------------------------------------------------------------

/** Episodes in a row (the one started by hand counts) before asking. */
export const STILL_AFTER = 3;
let autoRun = 0;

/** The next episode is about to start by itself. */
export function noteAutoplay() {
  autoRun++;
}
/** Someone pressed a key, clicked or tapped. */
export function noteInteraction() {
  autoRun = 0;
}
/**
 * A player opened. Started by hand: the count starts again, and a sleep timer that already ran out
 * (the app was left open) or was set for the end of the last video is dropped. (Safe to call twice.)
 */
export function notePlayerOpened(byAutoplay: boolean) {
  if (byAutoplay) return;
  autoRun = 0;
  const s = useSleep.getState();
  if (s.end || (s.at !== null && Date.now() >= s.at)) setSleep(null);
}
/** Ask before playing the next episode by itself? */
export const shouldAsk = () => autoRun + 1 >= STILL_AFTER;
