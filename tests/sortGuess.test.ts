// Sorting downloads: what a file is, whether it can be filed without asking, and where it goes.
import type { SearchResult } from "../src/tmdbMatch";
import { fromAbsolute, identify, isInbox, matchSeason, placeFor, sameName, settle, type Search, type SeasonInfo } from "../src/sortGuess";
import { file, title } from "./fixtures";
import { done, eq, ok } from "./t";

(async () => {
  ok(isInbox("/") && isInbox("") && isInbox("/Downloads") && isInbox("/downloads/x") && !isInbox("/Movies") && !isInbox("/Downloads2"), "inbox: the top folder and /Downloads");

  // Without TMDB: from the name alone.
  const film = await identify("Oppenheimer.2023.1080p.BluRay.x264-SPARKS.mkv");
  eq([film?.kind, film?.cat, film?.title, film?.year, film?.sure], ["movie", "movies", "Oppenheimer", 2023, true], "a release-named film is sure");
  const home = await identify("Holiday 2019 1080p.mp4");
  ok(home?.kind === "movie" && !home.sure && /home video/.test(home.why || ""), "'Holiday 2019 1080p' could be a home video: asks");
  eq(await identify("Wedding.mp4"), null, "no year, no TMDB: no guess");
  const ep = await identify("Dark.S01E03.Past.and.Present.1080p.NF.WEB-DL.mkv");
  eq([ep?.kind, ep?.cat, ep?.title, ep?.season, ep?.episode, ep?.episodeName, ep?.sure], ["show", "series", "Dark", 1, 3, "Past and Present", true], "S01E03 with release tags is sure");
  const plain = await identify("Breaking Bad S05E14.mkv");
  ok(plain?.untagged === true && !plain.sure, "S05E14 without release tags: untagged, asks for now");
  const anime = await identify("[SubsPlease] Frieren - 05 (1080p).mkv");
  ok(anime?.cat === "anime" && !anime.sure && /TMDB/.test(anime.why || ""), "anime numbering without TMDB: anime, asks");
  ok((await identify("Movie 2020.mkv", undefined, { trusted: true }))?.sure === true, "trusted names (the file's own title) count as release details");
  ok((await identify("Movie.2020.WEB-DL.mkv", undefined, { needTmdb: true }))?.sure === false, "needTmdb: never sure without TMDB");
  eq(await identify("x.mkv"), null, "a one-letter name: no guess");

  // With TMDB (a fake search).
  const asked: string[] = [];
  const db: Record<string, SearchResult[]> = {
    "movie:Oppenheimer": [{ id: 872585, title: "Oppenheimer", release_date: "2023-07-19", vote_count: 9000, poster_path: "/o.jpg" } as SearchResult],
    "tv:Frieren": [{ id: 209867, name: "Frieren: Beyond Journey's End", original_name: "葬送のフリーレン", first_air_date: "2023-09-29", genre_ids: [16], original_language: "ja", origin_country: ["JP"], vote_count: 500 } as SearchResult],
    "tv:Dark": [{ id: 70523, name: "Dark", first_air_date: "2017-12-01", genre_ids: [18], original_language: "de", vote_count: 6000 } as SearchResult],
    "movie:Kids": [{ id: 1, title: "Kids' Choice Awards", release_date: "2001-01-01" } as SearchResult],
    "movie:Wedding": [{ id: 2, title: "Wedding Crashers", release_date: "2005-07-15", vote_count: 4000 } as SearchResult],
    "movie:Arrival": [{ id: 329865, title: "Arrival", release_date: "2016-11-10", vote_count: 17000 } as SearchResult],
  };
  const search: Search = async (q, kind) => { asked.push(`${kind}:${q}`); return db[`${kind}:${q}`] || []; };
  const f2 = await identify("Oppenheimer.2023.1080p.BluRay.x264-SPARKS.mkv", search);
  eq([f2?.tm, f2?.poster, f2?.sure], [872585, "/o.jpg", true], "TMDB agrees: its id and poster");
  const fr = await identify("[SubsPlease] Frieren - 05 (1080p).mkv", search);
  eq([fr?.title, fr?.named, fr?.cat, fr?.tm, fr?.year, fr?.sure], ["Frieren: Beyond Journey's End", "Frieren", "anime", 209867, 2023, true], "anime found on TMDB: its name, Japanese animation is anime");
  const dk = await identify("Dark.S01E03.1080p.NF.WEB-DL.mkv", search);
  ok(dk?.cat === "series" && dk.tm === 70523 && dk.sure, "a German drama is a TV series");
  const kids = await identify("Kids.1995.1080p.BluRay.mkv", search);
  ok(kids?.sure === false, "TMDB only has a similar name ('Kids' Choice Awards'): asks");
  eq(await identify("Wedding.mp4", search), null, "no year: TMDB's 'Wedding Crashers' isn't 'Wedding'");
  const arr = await identify("Arrival.mp4", search);
  eq([arr?.title, arr?.year, arr?.tm, arr?.sure], ["Arrival", 2016, 329865, false], "no year but TMDB has exactly that film: a guess, still asks");
  const missing = await identify("Unknown.Film.2010.WEB-DL.mkv", search);
  ok(missing?.sure === false && missing.why === "Not found on TMDB", "not on TMDB: asks");
  ok(sameName("The Office US", { id: 3, name: "The Office" } as SearchResult) && !sameName("Kids", { id: 1, title: "Kids' Choice Awards" } as SearchResult), "sameName: country suffix ok, longer names not");

  // Which season, when the name doesn't say (seasons shaped like TMDB's; names made up where they don't matter).
  const poke: SeasonInfo[] = [
    { n: 0, name: "Specials", episodes: 40 }, { n: 1, name: "Indigo League", episodes: 82 }, { n: 10, name: "Diamond and Pearl", episodes: 52 },
    { n: 11, name: "DP: Battle Dimension", episodes: 52 }, { n: 12, name: "DP: Galactic Battles", episodes: 53 }, { n: 13, name: "DP: Sinnoh League Victors", episodes: 34 },
    { n: 17, name: "XY", episodes: 48 }, { n: 18, name: "XY: Kalos Quest", episodes: 45 }, { n: 19, name: "XYZ", episodes: 47 },
    { n: 20, name: "Sun & Moon", episodes: 43 }, { n: 21, name: "Sun & Moon: Ultra Adventures", episodes: 49 },
  ];
  eq(matchSeason("DP Galactic Battles", poke, "Pokémon")?.n, 12, "'DP Galactic Battles' is the season called 'DP: Galactic Battles'");
  eq(matchSeason("Galactic Battles", poke)?.n, 12, "…and so is 'Galactic Battles'");
  eq(matchSeason("Sun and Moon", poke)?.n, 20, "'Sun and Moon' is 'Sun & Moon', not '…: Ultra Adventures'");
  eq(matchSeason("XY", poke)?.n, 17, "'XY' is XY, not XYZ or XY: Kalos Quest");
  eq(matchSeason("DP", poke), null, "'DP' fits three seasons: asks");
  eq(matchSeason("Orange Islands", poke), null, "no season by that name: asks");
  eq(matchSeason("Specials", poke), null, "specials are never picked by name");
  eq(matchSeason("Pokemon XY", poke, "Pokémon"), poke[6], "the show's own name in the part is ignored");
  eq(fromAbsolute(90, poke.slice(0, 3)), { season: 10, episode: 8 }, "episode 90 counted from the start: past Indigo League's 82");
  eq(fromAbsolute(500, poke.slice(0, 2)), null, "past the last season: no idea");

  const pokeDb: Record<string, SearchResult[]> = {
    "tv:Pokemon": [{ id: 60572, name: "Pokémon", first_air_date: "1997-04-01", genre_ids: [16, 10759], original_language: "ja", origin_country: ["JP"], vote_count: 2000 } as SearchResult],
    "tv:One Piece": [{ id: 37854, name: "One Piece", first_air_date: "1999-10-20", genre_ids: [16], original_language: "ja", origin_country: ["JP"], vote_count: 5000 } as SearchResult],
  };
  const pokeAsked: string[] = [];
  const pokeSearch: Search = async (q, kind) => { pokeAsked.push(q); return pokeDb[`${kind}:${q}`] || []; };
  const seasons = async (id: number) => id === 60572 ? poke : [{ n: 1, name: "East Blue", episodes: 61 }, { n: 2, name: "Alabasta", episodes: 74 }];
  const gb = await identify("[Grp] Pokemon DP Galactic Battles - 02 [480p].mkv", pokeSearch, { seasons });
  eq([gb?.title, gb?.named, gb?.part, gb?.season, gb?.seasonName, gb?.episode, gb?.cat, gb?.sure], ["Pokémon", "Pokemon", "DP Galactic Battles", 12, "DP: Galactic Battles", 2, "anime", true], "'Pokemon DP Galactic Battles - 02': Pokémon season 12, episode 2 (not season 1)");
  ok(pokeAsked.includes("Pokemon DP Galactic Battles") && pokeAsked.includes("Pokemon"), "tries the whole name, then shorter beginnings");
  const unknownPart = await identify("[Grp] Pokemon Orange Islands - 05 [480p].mkv", pokeSearch, { seasons });
  ok(unknownPart?.seasonAsk === true && unknownPart.sure === false && /Which season/.test(unknownPart.why || ""), "a part TMDB has no season for: asks which season");
  const noSeasons = await identify("[Grp] Pokemon DP Galactic Battles - 02 [480p].mkv", pokeSearch);
  ok(noSeasons?.seasonAsk === true && !noSeasons.sure, "a part but no season list: asks, never season 1");
  const op1050 = await identify("[Grp] One Piece - 100 [1080p].mkv", pokeSearch, { seasons });
  eq([op1050?.season, op1050?.episode, op1050?.seasonAsk, op1050?.sure], [2, 39, true, false], "episode 100 past season 1's 61: suggests season 2 episode 39, asks");
  const op5 = await identify("[Grp] One Piece - 05 [1080p].mkv", pokeSearch, { seasons });
  eq([op5?.season, op5?.episode, op5?.seasonAsk, op5?.sure], [1, 5, undefined, true], "episode 5 fits in season 1: filed there");
  const said = await identify("Pokemon.S12E02.1080p.WEB-DL.mkv", pokeSearch, { seasons });
  eq([said?.season, said?.seasonAsk], [12, undefined], "the name says the season: kept as it is");

  // Settling against the library.
  const library = [title("Breaking Bad", { kind: "show", cat: "series", folder: "/TV Series/Breaking Bad/Season 1" })];
  ok(settle(plain!, library).sure, "an untagged episode of a show already here is filed");
  const newShow = settle({ ...ep!, title: "Nope" }, library);
  ok(!newShow.sure && /TV series or anime/.test(newShow.why || ""), "a new show without TMDB: TV series or anime? asks");
  ok(settle({ ...ep!, title: "Nope", checked: true }, library).sure, "…unless TMDB already said");

  // Where it goes.
  const bb = placeFor(plain!, file("Breaking Bad S05E14.mkv"), library);
  eq([bb.folder, bb.md.t, bb.md.s, bb.md.e, bb.md.of], ["/TV Series/Breaking Bad/Season 5", "Breaking Bad", 5, 14, "/"], "an episode joins its show's folder, by season");
  const op = placeFor(f2!, file("Oppenheimer.2023.mkv", { folder: "/Downloads" }), []);
  eq([op.folder, op.md.t, op.md.y, op.md.tm, op.md.of], ["/Movies/Oppenheimer (2023)", "Oppenheimer", 2023, 872585, "/Downloads"], "a new film gets 'Title (Year)' under Movies, and remembers where it came from");
  const frPlace = placeFor(fr!, file("Frieren - 05.mkv"), [title("Frieren", { kind: "show", cat: "anime", folder: "/Anime/Frieren/Season 1", tm: 209867 })]);
  eq([frPlace.folder, frPlace.md.t], ["/Anime/Frieren/Season 1", "Frieren"], "joins the show by TMDB id, keeping the library's own name");
  const slash = placeFor({ kind: "movie", cat: "movies", title: "AC/DC: Live", year: 1992, sure: true }, file("x.mkv"), []);
  eq(slash.folder, "/Movies/AC-DC: Live (1992)", "a slash in a title can't make a folder");
  done();
})();
