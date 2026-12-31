// The new home screens' rows: Top 10, new episodes, recently added, unwatched, sources.
import type { Title, Video } from "../src/model";
import { addedAgo, newEpisodes, recentMovies, sourceOf, sourcesOf, topTen, unwatched } from "../src/homeRows";
import { file } from "./fixtures";
import { done, eq, ok } from "./t";

const NOW = new Date(2026, 11, 17, 20, 0).getTime();
const DAY = 86_400_000;
let n = 0;
const vid = (o: { at?: number; date?: number; ep?: number; src?: string; hn?: string } = {}): Video => {
  const f = file(`v${++n}.mkv`, { date: o.date ?? NOW - 60 * DAY, src: (o.src || "main") as never });
  if (o.hn) f.parts = [{ meta: { v: 1, p: "/", hn: o.hn } } as never];
  return { file: f, ref: f.key, name: f.name, art: {} as never, sidecars: [], episode: o.ep, season: o.ep ? 1 : undefined,
    progress: o.at ? { t: 600, d: 1200, at: o.at } : undefined } as Video;
};
const T = (name: string, kind: "movie" | "show", videos: Video[], added = NOW - 60 * DAY): Title => ({
  id: name, cat: kind === "movie" ? "movies" : "series", name, kind, videos, seasons: [1], added,
  lastWatched: Math.max(0, ...videos.map((v) => v.progress?.at || 0)),
} as Title);

// Top 10.
const binge = T("Binge", "show", [1, 2, 3, 4, 5, 6].map((e) => vid({ ep: e, at: NOW - 2 * DAY })));
const film = T("Film", "movie", [vid({ at: NOW - DAY })]);
const old = T("Old", "movie", [vid({ at: NOW - 30 * DAY })]);
const two = T("Two", "show", [vid({ ep: 1, at: NOW - 3 * DAY }), vid({ ep: 2, at: NOW - 3 * DAY })]);
const never = T("Never", "movie", [vid()]);
let top = topTen([film, old, never, binge, two], NOW);
eq(top.list.map((t) => t.id), ["Binge", "Two", "Film"], "Top 10: most watched this week first (6 episodes beat 2 beat 1); older and unwatched not in it");
ok(!top.thisWeek, "…but 'Old' was watched too: not all this week, so the label drops 'this week'");
top = topTen([film, binge, two], NOW);
ok(top.thisWeek, "everything in it watched this week: 'this week'");
top = topTen([film, old, never], NOW);
eq([top.list.map((t) => t.id), top.thisWeek], [["Film", "Old"], false], "fewer than three this week: filled with everything watched");
eq(topTen([never], NOW).list, [], "nothing watched yet: no Top 10");
const loose = { ...T("S03E13 - Ceasefire.mp4", "show", [vid({ ep: 13, at: NOW - 3600_000 })]), cat: "unsorted" } as Title;
eq(topTen([loose, film, binge, two], NOW).list.map((t) => t.id), ["Binge", "Two", "Film"], "a video not sorted yet isn't in the Top 10");
eq(newEpisodes([{ ...loose, videos: [vid({ ep: 13, date: NOW - DAY })] }], NOW), [], "…nor in New episodes");

// New episodes.
const show = T("Show", "show", [vid({ ep: 1, at: NOW - 20 * DAY }), vid({ ep: 2, date: NOW - 2 * DAY }), vid({ ep: 3, date: NOW - 5 * 3600_000 })]);
const fresh = T("Whole", "show", [1, 2, 3, 4, 5].map((e) => vid({ ep: e, date: NOW - DAY })));
const ne = newEpisodes([show, fresh, film], NOW);
eq(ne.map((x) => [x.title.id, x.video.episode, x.count]), [["Show", 3, 2]], "new episodes of a show you had: the newest, and how many; a whole new show isn't 'new episodes'");
eq([addedAgo(NOW - 3600_000, NOW), addedAgo(NOW - DAY, NOW), addedAgo(NOW - 3 * DAY, NOW)], ["added today", "yesterday", "3 days ago"], "added today / yesterday / 3 days ago");

// Recently added and unwatched.
const a = T("A", "movie", [vid()], NOW - DAY), b = T("B", "movie", [vid()], NOW - 2 * DAY);
eq(recentMovies([b, show, a]).map((t) => t.id), ["A", "B"], "recently added movies: movies only, newest first");
eq(unwatched([a, film, show, b]).map((t) => t.id), ["A", "B"], "unwatched: nothing of it watched");

// Sources.
const saved = T("S", "movie", [vid({ src: "saved" })]);
const copied = T("C", "movie", [vid({ hn: "Movie Vault · Films · Some caption" })]);
const copied2 = T("C2", "show", [vid({ hn: "movie vault" }), vid({ hn: "Movie Vault" })]);
const shared = T("Sh", "movie", [vid({ src: "share:abc" })]);
eq(sourceOf(copied.videos[0]), { id: "chat:movie vault", label: "Movie Vault", kind: "chat" }, "copied from a chat: the chat's name");
const srcs = sourcesOf([saved, copied, copied2, shared, a], (id) => `From ${id}`);
eq(srcs.map((s) => [s.label, s.titles.length]), [["Movie Vault", 2], ["Saved Messages", 1], ["From abc", 1]], "sources: biggest first; a title counted once per source; Nimbus's own storage isn't a source");
eq(sourcesOf([saved, copied, copied2], undefined, 2).map((s) => s.label), ["Movie Vault"], "a minimum size");
done();
