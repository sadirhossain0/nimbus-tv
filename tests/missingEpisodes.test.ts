import { episodesIn, gapsText, missingEpisodes, numbers, seasonsText } from "../src/missingEpisodes";
import type { Title, Video } from "../src/model";
import { file } from "./fixtures";
import { done, eq } from "./t";

const vid = (s: number | undefined, e: number | undefined, name = `Low Tide S${s}E${e}.mkv`) => ({ file: file(name), season: s, episode: e, name, sidecars: [], art: {} }) as unknown as Video;
const show = (eps: Record<number, number[]>, extra: Video[] = []) => ({ id: "x", name: "Low Tide", kind: "show", videos: [...Object.entries(eps).flatMap(([s, es]) => es.map((e) => vid(+s, e))), ...extra] }) as unknown as Title;
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const today = "2026-12-22";
const ended = { eps: { 0: 5, 1: 8, 2: 8, 3: 6 }, status: "Ended", last: { s: 3, e: 6, name: "", date: "2020-01-01" } };
const text = (t: Title, i: Parameters<typeof missingEpisodes>[1] = ended) => { const m = missingEpisodes(t, i, today); return [gapsText(m), seasonsText(m)]; };

eq(text(show({ 1: upTo(8), 2: [1, 2, 3, 5, 6, 8], 3: upTo(6) })), ["Season 2: missing 4 and 7", ""], "gaps in an older season");
eq(text(show({ 1: upTo(8), 2: upTo(8), 3: upTo(6) })), ["", ""], "a complete show");
eq(text(show({ 2: upTo(8) })), ["", "Seasons 1 and 3 aren't in your library"], "whole seasons apart from gaps");
eq(numbers([2, 3, 4, 5, 8, 10]), "2–5, 8 and 10", "runs are shortened");
eq(numbers([1, 2]), "1 and 2", "two in a row aren't a run");

// Still being made.
const airing = { eps: { 1: 8, 2: 10 }, status: "Returning Series", last: { s: 2, e: 4, name: "", date: "2026-11-01" } };
eq(text(show({ 1: upTo(8), 2: [1, 3] }), airing), ["Season 2: missing 2 and 4", ""], "episodes not out yet aren't missing");
eq(text(show({ 1: upTo(8), 2: [1, 3] }), { ...airing, last: { ...airing.last, date: "2026-12-20" } }), ["Season 2: missing 2", ""], "this week's episode is left to the New episode line");
eq(text(show({ 1: upTo(8) }), { eps: { 1: 8, 2: 10 }, status: "Returning Series", last: { s: 1, e: 8, name: "", date: "2026-01-01" } }), ["", ""], "a season that hasn't started");
eq(text(show({ 1: [1] }), { eps: { 1: 8 }, status: "Returning Series" }), ["", ""], "nothing known about what's out");

// Numbers that don't line up: say nothing.
eq(text(show({ 1: [...upTo(8), 9, 11] })), ["", ""], "numbered on past the season's end");
eq(text(show({ 1: [1, 2], 4: [1] })), ["", ""], "a season TMDB doesn't have");
eq(text(show({ 1: [1, 2], 2: upTo(8), 3: upTo(6) }, [vid(1, undefined, "extra.mkv")])), ["", ""], "a file without a number in that season");
eq(text(show({ 1: upTo(8), 2: upTo(8), 3: upTo(6) }, [vid(0, 1)])), ["", ""], "specials don't count");
eq(text(show({ 1: [1] }), { status: "Ended" }), ["", ""], "no counts yet");

// Double episodes.
for (const n of ["Low Tide S01E01E02.mkv", "Low.Tide.S01E01-E02.1080p.mkv", "Low Tide S01E01-02.mkv", "Low Tide 1x01-02.mkv", "Low Tide S01E01 & E02.mkv"]) eq(episodesIn(vid(1, 1, n)), [1, 2], `double: ${n}`);
for (const n of ["Low Tide S01E01.1080p.mkv", "Low Tide S01E01-1080p.mkv", "Low Tide S01E01 - Eleven.mkv", "Low Tide S01E01 2019.mkv"]) eq(episodesIn(vid(1, 1, n)), [1], `single: ${n}`);
done();
