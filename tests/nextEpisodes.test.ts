// Auto-download next episodes: what to fetch after finishing one, and what to clear.
import type { Title, Video } from "../src/model";
import { episodeOf, freshlyFinished, nextToFetch, toClear } from "../src/nextEpisodes";
import { file } from "./fixtures";
import { done, eq } from "./t";

const W = { t: 1190, d: 1200, at: 5 }; // watched
const H = { t: 300, d: 1200, at: 5 }; // half
const ep = (e: number, progress?: { t: number; d: number; at: number }, versions: Video[] = []): Video => {
  const f = file(`e${e}.mkv`);
  return { file: f, ref: f.key, name: `Episode ${e}`, art: {} as never, sidecars: [], season: 1, episode: e, progress, versions } as Video;
};
const show = (videos: Video[]): Title => ({ id: "s", cat: "series", name: "Show", kind: "show", videos, seasons: [1], added: 0, lastWatched: 5 } as Title);

const alt = ep(4);
const s = show([ep(1, W), ep(2, W), ep(3, W), ep(4, undefined, [alt]), ep(5, W), ep(6), ep(7)]);
const movie = { id: "m", kind: "movie", videos: [ep(0, W)] } as unknown as Title;

eq(episodeOf([movie, s], s.videos[2].file.key)?.index, 2, "finds the episode by its file key");
eq(episodeOf([movie, s], alt.file.key)?.index, 3, "…or by another version of it");
eq(episodeOf([movie, s], movie.videos[0].file.key), undefined, "a movie isn't an episode");

eq(nextToFetch(s, 2, 2).map((v) => v.episode), [4, 6], "after episode 3: the next two not yet watched (5 is watched, skipped)");
eq(nextToFetch(s, 2, 1).map((v) => v.episode), [4], "one at a time");
eq(nextToFetch(s, 6, 2), [], "the last episode: nothing after it");

const before = { a: H, b: W };
eq(freshlyFinished(before, { a: W, b: W }), ["a"], "half-watched to watched counts");
eq(freshlyFinished(before, { ...before }), [], "already watched doesn't count again");
eq(freshlyFinished({}, { c: H }), [], "starting an episode doesn't count");

const auto = new Set([s.videos[1].file.key, s.videos[5].file.key, alt.file.key]);
eq(toClear([s], auto).map((v) => v.episode), [2], "only auto-downloaded episodes that are watched are cleared");
eq(toClear([s], new Set()), [], "nothing auto-downloaded: nothing cleared");
done();
