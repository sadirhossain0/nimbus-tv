// File and folder names: what the library reads from them.
import { hasReleaseTags, hasSeasonEpisode, isVideoName, parseName, seasonFromFolder, subtitleLanguage, titleFromFolder } from "../src/parse";
import names from "../scripts/release-names.mjs";
import { done, eq, ok } from "./t";

const norm = (s?: string) => (s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
let right = 0;
for (const [name, want] of names as [string, { t: string | string[]; y?: number; s?: number; e?: number; noE?: boolean }][]) {
  const p = parseName(name);
  const good = ([] as string[]).concat(want.t).map(norm).includes(norm(p.title)) &&
    (want.y === undefined || p.year === want.y) && (want.s === undefined || p.season === want.s) &&
    (want.noE ? p.episode === undefined : want.e === undefined || p.episode === want.e);
  if (good) right++;
  else ok(false, `${name}: want ${JSON.stringify(want)}, got ${JSON.stringify(p)}`);
}
ok(right === names.length, `${right}/${names.length} release names read right`);

// The parts of a name, exactly.
eq(parseName("Breaking.Bad.S05E14.Ozymandias.720p.WEB-DL.mkv"), { title: "Breaking Bad", season: 5, seasonSaid: true, episode: 14, episodeName: "Ozymandias" }, "episode name after S05E14");
eq(parseName("Doctor.Who.2005.S01E01.mkv"), { title: "Doctor Who", year: 2005, season: 1, seasonSaid: true, episode: 1 }, "a show's year before S01E01");
eq(parseName("the.wire.1x05.mkv"), { title: "The Wire", season: 1, seasonSaid: true, episode: 5 }, "1x05, all lowercase gets capitals");
eq(parseName("Show Season 2 Episode 7.mp4"), { title: "Show", season: 2, seasonSaid: true, episode: 7 }, "'Season 2 Episode 7' in words");
eq(parseName("[Group] Hunter x Hunter (2011) - 148 [1080p].mkv"), { title: "Hunter x Hunter", year: 2011, season: 1, episode: 148 }, "anime: the year tells the remake apart");
eq(parseName("Cowboy Bebop - Session 05.mkv"), { title: "Cowboy Bebop", season: 1, episode: 5 }, "anime 'Session 05'");
eq(parseName("Frieren S2 - 03.mkv"), { title: "Frieren", season: 2, seasonSaid: true, episode: 3 }, "anime season before the number");
eq(parseName("www.Site.xyz - Dune Part Two (2024) 1080p.mkv"), { title: "Dune Part Two", year: 2024 }, "a site name in front is dropped");
eq(parseName("Blade Runner 2049.mkv").title, "Blade Runner 2049", "a far-future 'year' stays in the title");
eq(parseName("iCarly.S01E01.mkv").title, "iCarly", "names with their own capitals are left alone");
eq(parseName("Holiday 2019 03 04.mp4").episode, undefined, "a date isn't an episode number");
eq(parseName("Movie (2010).srt"), { title: "Movie", year: 2010 }, "subtitle extensions are dropped too");

ok(isVideoName("a.MKV") && isVideoName("b.m2ts") && !isVideoName("c.srt") && !isVideoName("mkv"), "video extensions");
ok(hasReleaseTags("Film.2020.WEB-DL.mkv") && hasReleaseTags("[Grp] Show - 01.mkv") && hasReleaseTags("Film (2014) [YTS.MX].mp4"), "release tags: source, leading group, known site");
ok(!hasReleaseTags("Trip 2023 1080p.mp4") && !hasReleaseTags("Clip 4K HDR.mov"), "a resolution alone isn't a release tag");
ok(hasSeasonEpisode("x.S01E02.mkv") && hasSeasonEpisode("x 3x07") && !hasSeasonEpisode("x - 05.mkv"), "S01E02 markers, not anime numbers");

eq([seasonFromFolder("Season 2"), seasonFromFolder("S03"), seasonFromFolder("Staffel 4"), seasonFromFolder("Specials")], [2, 3, 4, undefined], "season folders");
eq(titleFromFolder("Inception (2010)"), { title: "Inception", year: 2010 }, "title folder with a year");

eq(subtitleLanguage("Movie.en.srt"), { lang: "en", label: "English", forced: false }, "subtitle: two-letter code");
eq(subtitleLanguage("Movie.pt-BR.forced.srt"), { lang: "pt", label: "Portuguese (Brazil) (forced)", forced: true }, "subtitle: region and forced");
eq(subtitleLanguage("Movie.Bangla.srt").label, "Bengali", "subtitle: a language's own name");
eq(subtitleLanguage("Movie.srt"), { lang: "und", label: "Subtitles", forced: false }, "subtitle: no language");
done();
