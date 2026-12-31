/**
 * What the new home screens show, worked out from the library alone (no screen code here, so it can
 * be tested): the Top 10, new episodes, recently added movies, what's unwatched, and where videos
 * came from (Saved Messages, a chat they were copied from, a library shared with you).
 */
import { hasWatched, type Title, type Video } from "./model";

const DAY = 86_400_000;
const WEEK = 7 * DAY;

export interface TopTen {
  list: Title[];
  /** True when every one was watched in the last 7 days (the label can say "this week"). */
  thisWeek: boolean;
}

/**
 * The profile's most watched titles: videos watched in the last 7 days count first (a binge of six
 * episodes beats one film), then the most recent. Fewer than three this week: everything ever
 * watched fills it (and the label drops "this week"). Nothing watched yet: empty.
 * Unsorted videos aren't titles yet ("S03E13 - Ceasefire.mp4"); they have a row of their own.
 */
export function topTen(titles: Title[], now = Date.now()): TopTen {
  const score = (t: Title) => {
    let week = 0;
    for (const v of t.videos) if (hasWatched(v.progress) && now - v.progress.at < WEEK) week++;
    return week;
  };
  const scored = titles.filter((t) => t.lastWatched > 0 && t.cat !== "unsorted").map((t) => ({ t, week: score(t) }));
  const recent = scored.filter((s) => s.week > 0).sort((a, b) => b.week - a.week || b.t.lastWatched - a.t.lastWatched);
  if (recent.length >= 3) return { list: recent.slice(0, 10).map((s) => s.t), thisWeek: recent.length >= 10 || recent.length === scored.length };
  const all = scored.sort((a, b) => b.week - a.week || b.t.lastWatched - a.t.lastWatched);
  return { list: all.slice(0, 10).map((s) => s.t), thisWeek: false };
}

export interface NewEpisode {
  title: Title;
  video: Video;
  /** How many arrived in the last 14 days. */
  count: number;
}

/** Shows with episodes added in the last 14 days (the newest of each), newest first. Unwatched ones only. */
export function newEpisodes(titles: Title[], now = Date.now()): NewEpisode[] {
  const out: NewEpisode[] = [];
  for (const t of titles) {
    if (t.kind !== "show" || t.cat === "unsorted") continue;
    const fresh = t.videos.filter((v) => now - v.file.date < 14 * DAY && !hasWatched(v.progress));
    if (!fresh.length) continue;
    // Only "new" when the show was there before them (a whole season arriving at once is "recently added").
    if (fresh.length === t.videos.length && t.videos.length > 3) continue;
    const newest = fresh.reduce((a, b) => (b.file.date > a.file.date ? b : a));
    out.push({ title: t, video: newest, count: fresh.length });
  }
  return out.sort((a, b) => b.video.file.date - a.video.file.date);
}

/** "added today", "yesterday", "3 days ago". */
export function addedAgo(ms: number, now = Date.now()) {
  const d = Math.floor((startOfDay(now) - startOfDay(ms)) / DAY);
  return d <= 0 ? "added today" : d === 1 ? "yesterday" : `${d} days ago`;
}
const startOfDay = (ms: number) => {
  const x = new Date(ms);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
};

/** Movies, newest first. */
export const recentMovies = (titles: Title[]) => titles.filter((t) => t.kind === "movie" && t.cat !== "unsorted").sort((a, b) => b.added - a.added);

/** Nothing of it watched yet, newest first. */
export const unwatched = (titles: Title[]) => titles.filter((t) => t.cat !== "unsorted" && !t.videos.some((v) => hasWatched(v.progress))).sort((a, b) => b.added - a.added);

export interface Source {
  id: string;
  label: string;
  kind: "saved" | "chat" | "share";
  titles: Title[];
}

/** Where a video came from: Saved Messages, the chat it was copied from ("hn": "Chat · topic · …"), or a shared library. */
export function sourceOf(v: Video): { id: string; label: string; kind: Source["kind"] } | null {
  const f = v.file;
  if (f.src === "saved") return { id: "saved", label: "Saved Messages", kind: "saved" };
  const share = /^share:([^:]+)/.exec(String(f.src));
  if (share) return { id: `share:${share[1]}`, label: "", kind: "share" };
  const hn = f.parts[0]?.meta?.hn;
  if (hn) {
    const chat = hn.split(" · ")[0].trim();
    if (chat) return { id: `chat:${chat.toLowerCase()}`, label: chat, kind: "chat" };
  }
  return null;
}

/**
 * The sources with at least `min` titles, biggest first. Shared libraries are named by
 * `shareLabel` (their owner's name lives elsewhere).
 */
export function sourcesOf(titles: Title[], shareLabel: (id: string) => string = () => "Shared with you", min = 1): Source[] {
  const by = new Map<string, Source>();
  for (const t of titles) {
    const seen = new Set<string>();
    for (const v of t.videos) {
      const s = sourceOf(v);
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      const had = by.get(s.id) || { ...s, label: s.kind === "share" ? shareLabel(s.id.slice(6)) : s.label, titles: [] };
      had.titles.push(t);
      by.set(s.id, had);
    }
  }
  return [...by.values()].filter((s) => s.titles.length >= min).sort((a, b) => b.titles.length - a.titles.length);
}
