import { active, applyFilters, optionsFor, parseFilters, qualityOf, watchStateOf, type FilterCtx } from "../src/libraryFilters";
import type { Title } from "../src/model";
import { done, eq } from "./t";
import { file, title } from "./fixtures";

const ep = (name: string, progress?: { t: number; d: number }) => {
  const f = file(name);
  return { file: f, ref: f.key, name, art: {} as never, sidecars: [], progress: progress && { ...progress, at: 1 } } as never;
};
const a = title("Alpha", { year: 1994 });
a.videos[0].file.name = "Alpha.1994.2160p.mkv";
const b = title("Bravo", { year: 2021 });
b.videos[0].file.name = "Bravo.2021.1080p.mkv";
b.videos[0].progress = { t: 600, d: 6000, at: 1 } as never;
const c = title("Charlie", { year: 1999 });
c.videos[0].file.name = "Charlie.720p.mkv";
c.videos[0].progress = { t: 5990, d: 6000, at: 1 } as never;
c.videos[0].sidecars = [{ file: file("Charlie.en.srt"), lang: "en", label: "English" }];
const show = { ...title("Delta"), kind: "show", videos: [ep("Delta S01E01.mkv", { t: 2700, d: 2700 }), ep("Delta S01E02.mkv")] } as Title;
const all = [a, b, c, show];

const genres: Record<string, string[]> = { "t-Alpha": ["Drama"], "t-Bravo": ["Comedy", "Drama"] };
const ctx: FilterCtx = { genres: (t) => genres[t.id], year: (t) => t.year, sources: (t) => (t.id === "t-Bravo" ? ["chat:films"] : ["saved"]) };
const names = (l: Title[]) => l.map((t) => t.name);

eq([qualityOf(a), qualityOf(b), qualityOf(c), qualityOf(show)], ["4k", "1080", "720", undefined], "quality from names");
eq([watchStateOf(a), watchStateOf(b), watchStateOf(c), watchStateOf(show)], ["unwatched", "progress", "watched", "progress"], "watched states");
eq(names(applyFilters(all, { quality: "4k" }, ctx)), ["Alpha"], "4K only");
eq(names(applyFilters(all, { decade: 1990 }, ctx)), ["Alpha", "Charlie"], "the 1990s");
eq(names(applyFilters(all, { genre: "Drama", watched: "unwatched" }, ctx)), ["Alpha"], "filters combine");
eq(names(applyFilters(all, { subs: true }, ctx)), ["Charlie"], "has subtitles");
eq(names(applyFilters(all, { source: "chat:films" }, ctx)), ["Bravo"], "from one chat");
eq(names(applyFilters(all, {}, ctx)), names(all), "no filter: everything");
eq(active({ quality: "4k", subs: false }), 1, "count of filters on");

const o = optionsFor(all, ctx);
eq(o, { quality: ["4k", "1080", "720"], watched: ["unwatched", "progress", "watched"], decades: [2020, 1990], genres: ["Comedy", "Drama"], subs: "some" }, "options offered");

eq(parseFilters('{"quality":"4k","decade":1990,"genre":"Drama","junk":1,"watched":"maybe"}'), { quality: "4k", decade: 1990, genre: "Drama" }, "saved filters read back");
eq(parseFilters("not json"), {}, "broken saved value");
done();
