import { ageRating, crewGroups, factBits, qualityBadges } from "../src/titleFacts";
import type { Info } from "../src/tmdb";
import { done, eq } from "./t";
import { file, title } from "./fixtures";

const vid = (name: string, media?: { w: number; h: number }) => {
  const f = file(name, media ? { media: { ...media, dur: 0 } as never } : {});
  return { file: f, ref: f.key, name, art: {} as never, sidecars: [] } as never;
};

eq(qualityBadges([vid("Film.2019.2160p.HDR.DDP5.1.Atmos.mkv")]), ["4K", "HDR", "5.1", "Atmos"], "4K HDR 5.1 Atmos from the name");
eq(qualityBadges([vid("Film.2019.1080p.WEB-DL.x264.mkv")]), ["HD"], "1080p is HD");
eq(qualityBadges([vid("film.mkv", { w: 3840, h: 1600 })]), ["4K"], "wide 4K from the picture size");
eq(qualityBadges([vid("Film.2017.1080p.TrueHD.7.1.DV.mkv")]), ["HD", "Dolby Vision", "7.1"], "Dolby Vision and 7.1");
eq(qualityBadges([vid("Home video 2017 1.mp4", { w: 640, h: 360 })]), [], "a year and a number are not 7.1");
eq(qualityBadges([{ ...vid("a.720p.mkv"), versions: [vid("a.2160p.mkv")] } as never]), ["4K"], "the best copy counts");

const info = (o: Partial<Info>): Info => ({ type: "movie", id: 1, title: "X", overview: "", genres: [], cast: [], at: 0, ...o });
eq(ageRating(info({ certs: { GB: "12A", US: "PG-13" } })), "PG-13", "US rating first");
eq(ageRating(info({ certs: { DE: "12" } })), "12", "any rating otherwise");
eq(ageRating(info({})), undefined, "no rating");

const fmt = (s: number) => `${Math.round(s / 60)}m`;
eq(factBits(title("Arrival", { year: 2016 }), info({ runtime: 116, certs: { US: "PG-13" }, genres: ["Drama", "Sci-Fi", "Mystery", "War"] }), () => 0, fmt),
  ["2016", "116m", "PG-13", "Drama, Sci-Fi, Mystery"], "movie facts");
eq(factBits(title("Home", {}), undefined, () => 600, fmt), ["10m", "Movie"], "no info: the file's length and the kind");

eq(crewGroups(info({ crew: [{ name: "A", job: "Director" }, { name: "B", job: "Writer" }, { name: "C", job: "Writer, Novel" }] })).map(([l, ps]) => [l, ps.map((p) => p.name)]),
  [["Director", ["A"]], ["Writers", ["B", "C"]]], "director and writers");

done();
