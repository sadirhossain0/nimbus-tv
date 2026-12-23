/**
 * Runs the web app's own rules on many names and made-up libraries and writes down the answers; native/core/tests/same.rs
 * asks the native engine the same and compares. Run after changing one of these rules: node native/same/make.mjs
 */
import { writeFileSync } from "node:fs";
import type { CloudFile } from "@core/types";
import { allVideos, buildLibrary, continueWatching, copiesOf, fmtDuration, norm, runtimeOf, versionKey, type Title } from "../../src/model";
import { hasReleaseTags, hasSeasonEpisode, parseName, seasonFromFolder, subtitleLanguage } from "../../src/parse";
import { isExtra, versionInfo, versionScore } from "../../src/versions";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { daysBetween, upcoming, whenLabel } from "../../src/airing";
import { autoName, pickNext } from "../../src/channels";
import { addedAgo, newEpisodes, recentMovies, sourcesOf, topTen, unwatched } from "../../src/homeRows";
import { certOk, kidsMay } from "../../src/kids";
import { applyFilters, optionsFor } from "../../src/libraryFilters";
import { episodesIn, gapsText, missingEpisodes, seasonsText } from "../../src/missingEpisodes";
import { keyOf, keysOf, listHash } from "../../src/mylist";
import { addRecent } from "../../src/recentSearches";
import { like, useBecauseYouWatched, useFeatures, useMoreLikeThis } from "../../src/recommend";
import { episodeQuery, libraryGenres, searchEpisodes, searchTitles, withAliases } from "../../src/search";
import { groupWaiting, memberGuess, skippedText } from "../../src/sortBatch";
import { identify, isInbox, placeFor, settle, type Guess, type SeasonInfo } from "../../src/sortGuess";
import { crewGroups, factBits, qualityBadges } from "../../src/titleFacts";
import { type Info, useTmdb } from "../../src/tmdb";
import { cleanQuery, pickMatch, type SearchResult } from "../../src/tmdbMatch";
import { addTime, type WatchLog } from "../../src/watchTime";
import { howLong, summarize, yearsOf } from "../../src/yearStats";
import releases from "../../scripts/release-names.mjs";

let seed = 20261;
const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };
const one = <T,>(a: T[]) => a[rnd(a.length)];
const maybe = <T,>(p: number, v: () => T) => (rnd(100) < p ? v() : undefined);

const TITLES = ["Glass Harbor", "the long tide", "Shōgun Moon", "WALL-B", "iCarla", "Amélie's Attic", "2049 Nights", "Night 2001", "Tom & Ava", "Part of Us", "Season of Rain", "S.W.A.T", "Up", "11 22 63", "Où est Léa", "Дом у моря", "葬送の道", "Hunter x Hunter", "Mr. Robotnik", "Room 104", "24", "9-1-1", "Session Nine", "élan vital", "Ep Kingdom", "A.I. Rising", "Extended Family", "Web of Lies"];
const TAGS = ["1080p", "2160p.WEB-DL.DDP5.1.Atmos.DV.H.265-FLUX", "720p BluRay x264", "4K HDR10+", "[1080p] [YTS.MX]", "(1080p) [A1B2C3D4]", "DVDRip.XviD", "HDTV", "x265 10bit AAC 5.1", "Hi10P", "REMUX TrueHD.7.1", "NF WEBRip DUAL Audio", "{tmdb-1234}", "", "", "PROPER", "576p", "AV1 Opus"];
const EXT = [".mkv", ".mp4", ".MKV", ".avi", ".m2ts", ".webm"];
const MARK = [() => `S0${1 + rnd(3)}E${String(1 + rnd(14)).padStart(2, "0")}`, () => `s${1 + rnd(12)} e${1 + rnd(120)}`, () => `${1 + rnd(4)}x0${1 + rnd(9)}`, () => `Season ${1 + rnd(3)} Episode ${1 + rnd(9)}`,
  () => `- ${String(1 + rnd(40)).padStart(2, "0")}`, () => `- ${1 + rnd(1200)}v2`, () => `Ep ${1 + rnd(20)}`, () => `E0${1 + rnd(9)}`, () => `- Session 0${1 + rnd(9)}`, () => `0${1 + rnd(9)}`, () => `S02 - 0${1 + rnd(9)}`, () => `S01E0${1 + rnd(4)}-E0${5 + rnd(4)}`, () => "- 2019", () => `S${1 + rnd(3)}`];
const EXTRA = ["", "", "", "", "CD1", "Part 2", "Trailer", "Sample", "Deleted Scenes", "Ozymandias", "Extended", "- The One"];

const dotted = (s: string) => (rnd(3) ? s : s.replace(/ /g, one([".", "_", " . "])));
function name() {
  const year = maybe(45, () => { const y = 1919 + rnd(120); return one([`(${y})`, `${y}`, `[${y}]`]); });
  const bits = [maybe(8, () => one(["[SubsPlease]", "[Grp-1]", "www.Site.xyz -", "Site.com -", "www.films.to"])), one(TITLES), year, maybe(45, () => one(MARK)()), one(EXTRA), one(TAGS)].filter(Boolean);
  return dotted(bits.join(" ")) + one(EXT);
}

const thisYear = new Date().getFullYear();
const names = [...new Set([...(releases as [string, unknown][]).map((r) => r[0]), ...Array.from({ length: 700 }, name),
  "", ".mkv", "Holiday 2019 03 04.mp4", "IMG_2047.mp4", "VID-20240102-WA0003.mp4", "2019.mkv", "1917.2019.mkv", "Trip 2023 1080p.mp4", "a - 05.mkv", " - 05.mkv", "[x].mkv", "Movie (2010).srt", "Show - 1999.mkv", "Show 007.mkv", "Show 07 [1080p].mkv", "x.y.z", "Film 2020 – .mkv"])];
const media = (w: number, h: number) => ({ w, h, dur: 0 });
const nameAnswers = names.map((n) => {
  const f = { name: n, size: 1e9 } as CloudFile;
  const v = versionInfo(f);
  return { n, p: parseName(n), tags: hasReleaseTags(n), se: hasSeasonEpisode(n), extra: isExtra(n), norm: norm(n), v: [v.res ?? null, v.codec ?? null, !!v.hdr, v.source ?? null, !!v.tenBit, v.label], s: [versionScore(f, true), versionScore(f, false)] };
});
const sizes = [[1920, 800], [3840, 1600], [1280, 720], [720, 576], [640, 360], [1080, 1920], [1024, 576], [0, 720]].map(([w, h]) => ({ w, h, res: versionInfo({ name: "a.mkv", media: media(w, h) } as CloudFile).res ?? null }));
const subs = ["Movie.en.srt", "Movie.English.srt", "Movie.pt-BR.forced.srt", "Movie.Bangla.srt", "Movie.srt", "en.srt", "Movie.forced.srt", "Movie.FRE.vtt", "a.b.jpn.ass"].map((n) => ({ n, l: subtitleLanguage(n) }));
const folders = ["Season 2", "S03", "Staffel 4", "Specials", " season 10 ", "s 1", "Season", "Season 100"].map((n) => ({ n, s: seasonFromFolder(n) ?? null }));
const words = [...TITLES, ...names.slice(0, 60), "a", "A", "b", "á", "Á", "ab", "a b", "a-b", "a_b", "a.b", "10", "9", "m:main:12", "m:main:9", "m:saved:9", "", "é", "z", "Z", "(x)", "[x]", "#1", "~a", "&b"];
const order = { words, sorted: [...words].sort((a, b) => a.localeCompare(b, "en")) };

/** A made-up library: films with copies, shows with seasons, things in Downloads, artwork, subtitles, progress here and synced. */
function library(size: number) {
  const now = 1_790_000_000_000;
  const files: CloudFile[] = [];
  let id = 10;
  const add = (o: Partial<CloudFile>, meta: object = {}) => {
    const key = `m:main:${id++}`;
    const parts = maybe(6, () => 3) || 1;
    files.push({ key, src: "main", name: "x.mkv", size: 1e8 + rnd(90) * 1e8, mime: "video/x-matroska", category: "video", folder: "/", date: now - rnd(400) * 3_600_000, fav: false, tags: [], partCount: parts,
      missing: parts > 1 && !rnd(3) ? (rnd(2) ? [0, 1, 2] : [1]) : [], parts: [{ src: "main", id: id - 1, date: 0, name: "", size: 0, mime: "", meta: { v: 1, p: "/", ...meta }, hasThumb: false }], ...o } as CloudFile);
    return files[files.length - 1];
  };
  const shows = TITLES.slice(0, 9), films = TITLES.slice(6, 16);
  for (let i = 0; i < size; i++) {
    const watched = () => { const d = rnd(9) ? 1200 + rnd(6000) : 0; return [rnd(d + 1), d, now - rnd(5000) * 60_000]; };
    const m: Record<string, unknown> = {};
    if (!rnd(3)) m.wp = watched();
    if (!rnd(6)) m.wpp = { kid1: watched() };
    const dur = maybe(60, () => ({ w: 1920, h: one([800, 1080, 2160, 480]), dur: one([5400, 5410, 5700, 7200, 0]) }));
    const kind = rnd(10);
    let f: CloudFile;
    if (kind < 4) {
      const t = one(films), y = one([2001, 2019, 2019, 2019]);
      f = add({ name: `${dotted(`${t} ${y}`)} ${one(TAGS)}${one(EXT)}`, folder: one([`/Movies/${t} (${y})`, `/Movies/${t}`, "/Movies", "/films"]), media: dur }, m);
      if (!rnd(6)) f.parts[0].meta!.md = { tm: 100 + rnd(3) };
    } else if (kind < 8) {
      const t = one(shows), s = 1 + rnd(3);
      f = add({ name: `${dotted(t)} ${one(MARK)()} ${one(EXTRA)} ${one(TAGS)}${one(EXT)}`, folder: one([`/TV Series/${t}/Season ${s}`, `/TV Series/${t}`, `/tv shows/${t} (2011)/S0${s}`, `/Anime/${t}`, "/Anime", "/TV Series"]), media: dur }, m);
    } else f = add({ name: name(), folder: one(["/Downloads", "/", "/Trips/Lisbon", "/.hidden"]), media: dur }, m);
    if (!rnd(5)) f.parts[0].meta!.md = { ...(f.parts[0].meta!.md || {}), ...one([{ id: `v${i}` }, { t: one(TITLES), y: 2015 }, { s: 2, e: 1 + rnd(9), en: "By hand" }, { id: `v${i}`, t: "Named", e: 3 }, { t: "" }]) };
    if (!rnd(25)) f.trashed = now;
    const ref = f.parts[0].meta!.md?.id || f.key;
    for (const k of ["thumb", "backdrop", "trick", "trick", "sub", "fp"] as const) if (!rnd(6)) add({ name: `${k}.webp`, category: "photo", folder: "/.art" }, { as: { of: rnd(4) ? ref : f.key, k, i: rnd(3) } });
    if (!rnd(5)) add({ name: one([f.name.replace(/\.[^.]+$/, one([".en.srt", ".srt", ".Bangla.vtt"])), "other.fr.srt"]), category: "document", folder: f.folder });
  }
  const here: Record<string, { t: number; d: number; at: number }> = {};
  for (const f of files) if (!rnd(4)) here[f.key] = { t: rnd(6000), d: rnd(5) ? 6000 : 0, at: now - rnd(5000) * 60_000 };
  return { files, here };
}

const short = (t: Title) => ({
  id: t.id, cat: t.cat, name: t.name, year: t.year ?? null, kind: t.kind, seasons: t.seasons, added: t.added, last: t.lastWatched, legacy: t.legacyIds || [], copies: Object.entries(t.copyIds || {}),
  videos: t.videos.map((v) => ({ key: v.file.key, ref: v.ref, s: v.season ?? null, e: v.episode ?? null, name: v.name, p: v.progress ? [v.progress.t, v.progress.d, v.progress.at] : null, choice: versionKey(t, v), run: runtimeOf(v), copies: copiesOf(v).slice(1).map((c) => c.file.key),
    art: [v.art.thumb?.key ?? null, v.art.backdrop?.key ?? null, v.art.fp?.key ?? null, v.art.trick.map((a) => a.file.key), v.art.subs.map((a) => a.file.key)], subs: v.sidecars.map((s) => [s.file.key, s.lang, s.label]) })),
});
const libraries = [40, 120, 200].map((n, i) => {
  const { files, here } = library(n);
  const plain = buildLibrary(files, here);
  const chosen: Record<string, string> = {};
  for (const t of plain) for (const v of t.videos) if (v.versions && rnd(2)) chosen[versionKey(t, v)] = v.versions[0].file.key;
  const kept = plain.flatMap(allVideos).map((v) => v.file.key).filter(() => !rnd(4));
  const asked = [{}, { canHevc: true, chosen }, { offline: true, downloaded: kept, chosen, profile: "kid1" }];
  return {
    // The files' parts say what matters; leave out what's always the same.
    files, here,
    answers: asked.slice(0, i ? 3 : 2).map((o) => {
      const titles = buildLibrary(files, here, { ...o, downloaded: (o as { downloaded?: string[] }).downloaded && new Set(kept) });
      return { o, titles: titles.map(short), next: continueWatching(titles).map((x) => [x.title.id, x.up.video.file.key, x.up.how]) };
    }),
  };
});

const lengths = [0, 29, 31, 59, 60, 3599, 3600, 5400, 8100.5, 90000].map((s) => [s, fmtDuration(s)]);

// ---- What TMDB says, made up, and everything worked out from it and the library.
const GENRES = ["Drama", "Comedy", "Science Fiction", "Sci-Fi & Fantasy", "Action & Adventure", "Action", "Family", "Kids", "War"];
const PEOPLE = ["Ana Reyes", "Tom Okafor", "Léa Martin", "Kenji Mori", "Sam Lee", "Ida Berg", "Noor Khan", "Eli Stone"];
const day = (n: number) => new Date(Date.UTC(2026, 8, 21) + n * 86400000).toISOString().slice(0, 10);
const today = day(0);
function about(t: Title): Info {
  const air = (n: number) => ({ s: 1 + rnd(3), e: 1 + rnd(9), name: "x", date: day(n) });
  return {
    type: t.kind === "show" ? "tv" : "movie", id: rnd(5000) + 1, title: rnd(4) ? t.name : one(TITLES), year: maybe(80, () => 1990 + rnd(36)), overview: "", genres: Array.from({ length: rnd(4) }, () => one(GENRES)).filter((g, i, a) => a.indexOf(g) === i),
    runtime: maybe(50, () => 90 + rnd(60)), at: 1, cast: Array.from({ length: rnd(9) }, () => rnd(PEOPLE.length)).filter((g, i, a) => a.indexOf(g) === i).map((i) => ({ ...(i % 3 ? { id: i } : {}), name: PEOPLE[i] })),
    crew: maybe(70, () => [{ name: one(PEOPLE), job: one(["Director", "Creator", "Director, Writer"]) }, { id: 77, name: "Jo Falk", job: one(["Writer", "Novel", "Producer"]) }]),
    collection: maybe(15, () => ({ id: 1 + rnd(2), name: "Collection" })), status: one(["Returning Series", "Ended", "Canceled", "In Production", undefined]),
    last: maybe(70, () => air(-rnd(60))), next: maybe(40, () => air(rnd(20) - 3)), eps: maybe(75, () => ({ 0: 4, 1: 6 + rnd(9), 2: 6 + rnd(9), 3: 6 + rnd(9) })),
    certs: maybe(80, () => one<Record<string, string>>([{ US: "PG-13", GB: "12A" }, { US: "PG" }, { US: "TV-PG", GB: "U" }, { US: "R", GB: "PG" }, { US: "G", GB: "15" }, { US: "TV-Y7" }, { GB: "PG" }, { US: "NR", GB: "U" }, { DE: "6", FR: "12" }, { KR: "All" }, { DE: "16+" }, { US: "R" }, { SG: "M18" }])),
    // Most shows: seasons with a few more episodes than there are here, and maybe one more season.
    ...(t.kind === "show" && rnd(5) ? { status: "Ended", last: undefined, eps: Object.fromEntries([...new Set([...t.videos.map((v) => v.season ?? 1), ...(rnd(3) ? [] : [1, 2])])].filter((n) => n > 0).map((n) => [n, Math.max(1, ...t.videos.filter((v) => (v.season ?? 1) === n).flatMap(episodesIn)) + rnd(4)])) } : {}),
  } as Info;
}
const now = 1_790_000_000_000;
const { files, here } = library(170);
for (const f of files) if (!rnd(4)) f.parts[0].meta!.hn = one(["Film club · Night · x", "Sam Lee", "film club"]);
for (const f of files) if (!rnd(12)) Object.assign(f, { src: one(["saved", "share:77:main"]) });
for (const f of files) if (!rnd(6) && f.parts[0].meta) f.parts[0].meta.md = { ...f.parts[0].meta.md, ks: 1 } as never;
const titles = buildLibrary(files, here);
const infos: Record<string, Info> = {};
for (const t of titles) if (rnd(5)) infos[t.id] = JSON.parse(JSON.stringify(about(t)));
const infoOf = (t: Title) => infos[t.id];
const ctx = { genres: (t: Title) => infoOf(t)?.genres, year: (t: Title) => t.year ?? infoOf(t)?.year, sources: (t: Title) => t.videos.map((v) => sourcesOf([{ ...t, videos: [v] }])[0]?.id).filter(Boolean) };
const ids = (l: Title[]) => l.map((t) => t.id);
const QUERIES = ["glass", "glass harbor", "shogun", "wal", "harbr", "comedy", "comedy 2019", "movies drama", "ana reyes", "ana", "tom okaf", "anime", "x265", "s2e3", "glass 1x05", "season 1 episode 3", "ozymandias", "by hand", "дом", "2019", "  ", "a", "sci-fi", "u", "named", "tide long", "lighthouse", "quiet", "way home"];
const FILTERS = [{ quality: "4k" }, { quality: "1080", watched: "unwatched" }, { watched: "progress" }, { watched: "watched" }, { decade: 2010 }, { genre: "Drama" }, { subs: true }, { source: "saved" }, { source: "chat:film club", decade: 2010 }] as const;
const known = titles.filter((t) => infoOf(t) && t.cat !== "unsorted");
/** What a hook of the web app answers, with the made-up titles and what TMDB says about them. */
function asked<T>(hook: () => T): T {
  let out!: T;
  renderToString(createElement(() => { out = hook(); return null; }));
  return out;
}
Object.assign(useTmdb.getInitialState(), { status: "ok", info: Object.fromEntries(titles.filter(infoOf).map((t) => [`movie:${t.id}`, infoOf(t)])), matches: Object.fromEntries(titles.filter(infoOf).map((t) => [t.id, { type: "movie", id: t.id }])) });
(globalThis as { madeUpTitles?: Title[] }).madeUpTitles = titles;
const feats = asked(() => useFeatures(titles));
/** Every third episode has a name from TMDB. */
const EPS = ["The Lighthouse", "Glass and Water", "Long Way Home", "A Quiet Tide"];
const epNames: Record<string, string> = {};
titles.forEach((t) => t.kind === "show" && t.videos.forEach((v, i) => { if (rnd(3) === 1) epNames[v.file.key] = one(EPS); }));
const top = topTen(titles, now);
const up = upcoming(titles.filter((t) => t.kind === "show" && infoOf(t)).map((t) => ({ ...infoOf(t), title: t })), today, "en-US");
const allow = new Set(ids(titles).filter(() => !rnd(9))), block = new Set(ids(titles).filter(() => !rnd(9)));
const opts = optionsFor(titles, ctx);
const channel = { id: "c", name: "x", shows: titles.filter((t) => t.kind === "show").map((t) => listHash(keyOf(t))), seen: titles.filter((t) => t.kind === "show").flatMap((t, i) => (i % 2 ? t.videos.map((v) => listHash(v.ref)) : [])) };
const dice = Array.from({ length: 60 }, () => rnd(1000) / 1000);
const rows = {
  files, here, infos, today, now,
  top: [ids(top.list), top.thisWeek], fresh: newEpisodes(titles, now).map((e) => [e.title.id, e.video.file.key, e.count]), movies: ids(recentMovies(titles)), unwatched: ids(unwatched(titles)),
  ago: [0, 1, 2, 9].map((d) => addedAgo(now - d * 86400000, now)), sources: sourcesOf(titles, (id) => `share ${id}`).map((s) => [s.id, s.label, ids(s.titles)]),
  filters: FILTERS.map((f) => [f, ids(applyFilters(titles, f, ctx))]), offered: opts,
  found: QUERIES.map((q) => [q, searchTitles(titles, q, infoOf).map((h) => [h.title.id, h.why ?? null]), searchEpisodes(titles, q, (_, v) => epNames[v.file.key]).map((h) => [h.title.id, h.video.file.key, h.name]), episodeQuery(q)]),
  genres: libraryGenres(titles, infoOf), like: known.map((t) => [t.id, ids(like(t, titles, feats, 12)), ids(like(t, titles, feats, 12, true)), ids(asked(() => useMoreLikeThis(t)))]), because: [1, 2, 5].map((n) => [n, asked(() => useBecauseYouWatched(titles, n)).map((r) => [r.seed.id, ids(r.list)])]), epNames,
  up: { out: up.out.map((e) => [e.title.id, e.when, e.days, e.have?.file.key ?? null, e.missing ?? null]), soon: up.soon.map((e) => [e.title.id, e.when, e.days]), returning: ids(up.returning) },
  when: [-40, -13, -5, -1, 0, 1, 3, 7, 200].map((d) => [day(d), whenLabel(day(d), today, "en-US"), daysBetween(today, day(d))]),
  each: titles.map((t) => { const i = infoOf(t); const m = missingEpisodes(t, i || {}, today); return [t.id, m.gaps.map((g) => [g.s, g.eps]), m.seasons, gapsText(m), seasonsText(m), factBits(t, i, runtimeOf, fmtDuration), qualityBadges(t.videos), crewGroups(i).map(([l, p]) => [l, p.map((x) => x.name)]),
    [6, 10, 13].map((age) => certOk(i?.certs, age as 6) ?? null), kidsMay(t, { allow, block, age: 10, matches: { [t.id]: { type: "movie", id: 1 } }, info: i ? { "movie:1": i } : {} }), listHash(keyOf(t)), [...new Set(keysOf(t).map(listHash))].sort(), t.videos.map(episodesIn)]; }),
  allow: [...allow], block: [...block], channel, dice, plays: (() => { let i = 0; const r = () => dice[i++]; const out = []; let at: { t: Title; v: Title["videos"][0] } | undefined; for (let k = 0; k < 25; k++) { at = pickNext(channel, titles, at, undefined, r)!; out.push([at.t.id, at.v.file.key]); } return out; })(),
};
/** Shows with gaps, one rule each: episodes here, and what TMDB says. */
const eps = (s: number, ...n: number[]) => n.map((e) => `Tide Lines S${String(s).padStart(2, "0")}E${String(e).padStart(2, "0")}.mkv`);
const aired = (s: number, e: number, ago: number) => ({ s, e, name: "", date: day(-ago) });
const gapped = ([
  ...[0, 3, 5, 7, 8, 30].map((ago) => [eps(1, 1, 2, 4), { eps: { 1: 8 }, last: aired(1, 6, ago) }]),
  [[...eps(0, 1, 9), ...eps(1, 1, 3)], { eps: { 0: 3, 1: 3 }, status: "Ended" }],
  [[...eps(1, 1, 3), "Tide Lines Season 1 bonus.mkv"], { eps: { 1: 5, 2: 4 }, status: "Ended" }],
  [eps(1, 1, 9), { eps: { 1: 5 }, status: "Ended" }], [eps(3, 1), { eps: { 1: 5, 2: 5 }, status: "Ended" }], [eps(1, 1), { eps: { 1: 5 }, status: "Returning Series" }],
  [eps(2, 2), { eps: { 1: 5, 2: 5, 3: 9, 4: 0 }, last: aired(3, 2, 40) }], [eps(1, 1), { eps: { 1: 5 }, last: aired(1, 7, 40) }], [eps(1, 1), { eps: { 1: 3, 2: 2 }, last: aired(0, 1, 40) }], [eps(1, 1), {}],
] as [string[], Partial<Info>][]).map(([names, info]) => {
  const list = names.map((n, i) => ({ key: `g${i}`, src: "main", name: n, size: 1, mime: "", category: "video", folder: "/TV Series/Tide Lines/Season 1", date: i, fav: false, tags: [], parts: [{ src: "main", id: i, meta: { v: 1, p: "/" } }], partCount: 1, missing: [] })) as unknown as CloudFile[];
  const m = missingEpisodes(buildLibrary(list, {})[0], info, today);
  return { files: list, info, got: [m.gaps.map((g) => [g.s, g.eps]), m.seasons, gapsText(m), seasonsText(m)] };
});
const doubles = ["S01E01E02", "S01E01-E03", "1x01-02", "S01E01-14", "S01E01 720p", "S01E01.E02", "s01e01&02", "S01E02", "S01E01-1080p"].map((n) => ({ n: `Show ${n}.mkv`, e: episodesIn({ episode: 1, file: { name: `Show ${n}.mkv` } } as never) }));

// ---- Watch time.
const log: WatchLog = { years: {} };
const watched = Array.from({ length: 900 }, (_, i) => ({ id: `t${rnd(i < 400 ? 9 : 450)}`, name: "N", kind: one(["show", "show", "movie"]) as "show", ep: `e${rnd(6)}`, secs: 20 + rnd(1800), at: Date.UTC(2025, 9, 1) + i * 4_000_000 + rnd(9) * 60_000 }));
watched.unshift({ id: "t0", name: "N", kind: "show", ep: "e1", secs: 30, at: Date.UTC(2023, 4, 5) }, { id: "t0", name: "N", kind: "show", ep: "e1", secs: 60, at: Date.UTC(2024, 4, 5) }, { id: "t0", name: "N", kind: "show", ep: "e1", secs: 59, at: Date.UTC(2024, 4, 9) });
for (const w of watched) addTime(log, w);
const year = { watched, log, years: yearsOf(log), of: [2023, 2024, 2025, 2026].map((y) => summarize(log, y)), long: [0, 59, 60, 2700, 3600, 12000, 359999, 360000, 4000000].map((s) => [s, howLong(s)]) };

// ---- TMDB's search answers, made up, and sorting downloads with them.
const result = (name: string): SearchResult => ({ id: 1 + rnd(90000), ...(rnd(2) ? { title: name } : { name }), ...(rnd(3) ? {} : { original_name: one(["葬送のフリーレン", "Der Hafen", name.toUpperCase()]) }), ...(rnd(6) ? { release_date: `${1995 + rnd(30)}-05-01` } : { first_air_date: "2016-02-02" }), genre_ids: one([[16], [18, 35], [], [16, 10759]]),
  original_language: one(["en", "ja", "de"]), origin_country: one([["JP"], ["US"], []]), vote_count: one([0, 12, 900, 20000]), poster_path: one(["/a.jpg", "/b.jpg"]) } as SearchResult);
const matches = Array.from({ length: 250 }, () => {
  const t = one(TITLES); const res = Array.from({ length: rnd(6) }, () => result(one([t, t, `${t}: The Return`, `The ${t}`, `${t} US`, one(TITLES)])));
  const want = { name: t, year: maybe(60, () => 1995 + rnd(30)), anime: !rnd(3) };
  const p = pickMatch(res, want);
  return { res, want, got: p && [p.result.id, p.confident, p.score] };
});
const SEASONS: SeasonInfo[] = [{ n: 0, name: "Specials", episodes: 30 }, { n: 1, name: "Season 1", episodes: 12 }, { n: 2, name: "Harbor Lights", episodes: 24 }, { n: 3, name: "The Long Tide", episodes: 20 }, { n: 4, name: "The Long Tide: Return", episodes: 9 }];
const db: Record<string, SearchResult[]> = {};
const search = async (q: string, kind: "movie" | "tv", y?: number) => (db[`${kind}:${q}:${y ?? ""}`] ??= rnd(4) ? [result(q), ...(rnd(2) ? [result(one([`${q} Again`, one(TITLES)]))] : [])] : []);
const parts = ["Shōgun Moon Harbor Lights - 03.mkv", "[Grp] WALL-B The Long Tide - 04 [1080p].mkv", "[Grp] iCarla Nowhere Land - 05.mkv", "[Grp] Glass Harbor - 30 [720p].mkv", "Wedding.mp4"];
const sorted: unknown[] = [];
const guesses: Record<string, Guess | null> = {};
const loose = titles.filter((t) => t.cat === "unsorted").flatMap((t) => t.videos);
for (const [i, n] of [...names.slice(0, 330), ...parts, ...parts, ...parts].entries()) {
  const how = one([{}, { trusted: true }, { needTmdb: true }]);
  const g0 = await identify(n, undefined, how);
  const g = await identify(n, search, { ...how, ...(i % 3 ? { seasons: async () => SEASONS } : {}) });
  const v = loose[i % loose.length];
  const s = g && settle(i % 2 ? { ...g, checked: true } : g, titles);
  guesses[v.file.key] = s;
  sorted.push([n, how, i % 3 > 0, g0, g, i % 2 > 0, s, v.file.key, s && placeFor(s, v.file, titles)]);
}
const groups = groupWaiting(loose, guesses);
const sorting = { db, seasons: SEASONS, sorted, guesses, loose: loose.map((v) => v.file.key), groups: groups.map((g) => [g.key, g.videos.map((v) => v.file.key)]), members: groups.filter((g) => g.guess).map((g) => [g.key, g.videos.map((v) => [memberGuess(g.guess!, v, guesses[v.file.key]), memberGuess(g.guess!, v, guesses[v.file.key], 7)])]),
  skipped: [[0, 0], [1, 0], [0, 1], [2, 1], [3, 4]].map(([a, b]) => [a, b, skippedText({ noGuess: a, needSeason: b })]), inbox: ["", "/", "/Downloads", "/downloads/x", "/Downloads2", "/Movies"].map((f) => [f, isInbox(f)]) };
const small = { hash: ["", "a", "r:m:main:12", "s:shogun moon", "葬送🎬"].map((s) => [s, listHash(s)]), clean: ["Glass Harbor Season 2", "Up (2009)", "Series 3", "  a  b ", "S.W.A.T"].map((s) => [s, cleanQuery(s)]),
  recent: [["Dune", ["dune", "x"]], ["a", ["x"]], [" the  sea ", ["1", "2", "3", "4", "5", "6", "7", "8"]]].map(([q, l]) => [q, l, addRecent(l as string[], q as string)]), channel: [1, 2, 5].map((n) => [TITLES.slice(0, n), autoName(TITLES.slice(0, n).map((name) => ({ name }) as Title))]) };
writeFileSync(process.argv[2], JSON.stringify({ thisYear, gapped, names: nameAnswers, sizes, subs, folders, order, libraries, lengths, rows, doubles, year, matches, sorting, small }) + "\n");
