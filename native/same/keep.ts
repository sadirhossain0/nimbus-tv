/**
 * What the web app writes (to Telegram, and on the device) and what it makes of TMDB's answers; native/core/tests/keep.rs
 * does the same with the native engine and compares. Run after changing one of these: node native/same/make.mjs
 */
import { writeFileSync } from "node:fs";
import { saveWatchProgress, useLibrary } from "@core/library";
import { assemble } from "@core/meta";
import type { FileMeta, RawItem } from "@core/types";
import { buildLibrary, type Title } from "../../src/model";
import { setOnMyList } from "../../src/mylist";
import { addProfile, deleteProfile, setForKids, updateProfile, useProfiles } from "../../src/profiles";
import { progressNow, saveManyLocalProgress, type Progress } from "../../src/progress";
import { loadCollection, loadInfo, loadPerson, loadSeason, loadSeasons, resolve, searchTmdb, setTmdbKey, useTmdb, type Info } from "../../src/tmdb";
import { createStore, kept, set } from "./kv";

let seed = 777;
const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };
const one = <T,>(a: readonly T[]) => a[rnd(a.length)];
const maybe = <T,>(p: number, v: () => T) => (rnd(100) < p ? v() : undefined);
const NOW = 1_790_000_000_000, DAY = 86_400_000;
let clock = NOW;
Date.now = () => clock;
// The same ids every time.
crypto.getRandomValues = ((a: Uint8Array) => a.map((_, i) => (a[i] = rnd(256)))) as never;
const failed = async (f: () => Promise<unknown>) => { try { await f(); return null; } catch (e) { return (e as Error).message; } };

// ---- Storage that writes down what it's given.
let nextId = 1000;
const wrote: FileMeta[] = [], removed: number[] = [];
const backend = {
  addMarker: async (meta: FileMeta): Promise<RawItem> => { wrote.push(structuredClone(meta)); return { src: "main", id: nextId++, date: clock, name: "", size: 0, mime: "", meta, hasThumb: false, folderMarker: true } as RawItem; },
  remove: async (items: RawItem[]) => { removed.push(...items.map((i) => i.id)); },
  updateMeta: async (_: RawItem, meta: FileMeta) => { wrote.push(structuredClone(meta)); },
  storageId: () => "x", destinationLabel: () => "",
};
const show = (items: RawItem[]) => useLibrary.setState({ backend: backend as never, items, ...assemble(items), offline: false, lastSync: 1, account: { name: "Maya Lind" } as never });
show([]);

// ---- Profiles.
const steps: unknown[] = [];
async function step(what: string, args: unknown[], f: () => Promise<unknown>) {
  clock += 1000;
  const n = wrote.length, r = removed.length;
  const error = await failed(f);
  const st = useProfiles.getState();
  steps.push({ what, args, error, wrote: wrote[n] ?? null, removed: removed.length - r, now: { list: st.list, allow: st.kidsAllow, block: st.kidsBlock }, at: clock });
}
const idOf = (n: number) => useProfiles.getState().list[n]?.id ?? "gone";
const add = (o: Parameters<typeof addProfile>[0]) => step("add", [o], () => addProfile(o));
const change = (n: number, o: Parameters<typeof updateProfile>[1]) => { const id = idOf(n); return step("change", [id, o], () => updateProfile(id, o)); };
const kids = (t: string, how: "allow" | "hide" | null) => step("kids", [t, how], () => setForKids(t, how));
await add({ name: "  Leo   the  Great and very long name ", avatar: 3 });
await add({ name: "leo the great and ve", avatar: 1 });
await add({ name: "   ", avatar: 1 });
await add({ name: "Mina", avatar: 2, kid: true, age: 6, pin: "" });
await add({ name: "Zoë 🎬🎬", avatar: 5, kid: true, age: 10, pin: "1234" });
await change(0, { kid: true });
await change(0, { name: "Maya", avatar: 7, pin: "0000" });
await change(0, { pin: "" });
await change(2, { age: 13 });
await change(2, { name: "MAYA" });
await change(2, { kid: false });
await change(2, { kid: true, name: "Mina B" });
await change(9, { name: "x" });
await add({ name: "Five", avatar: 0, age: 6 });
await add({ name: "Six", avatar: 0 });
await add({ name: "Seven", avatar: 0 });
await kids("m:movies:x", "allow"); await kids("s:anime:y", "hide"); await kids("m:movies:x", "hide"); await kids("s:anime:y", null); await kids("葬送", "allow");
{ const id = idOf(1); await step("delete", [id], () => deleteProfile(id)); }
await step("delete", ["main"], () => deleteProfile("main"));
await step("kids", ["x".repeat(3800), "allow"], () => setForKids("x".repeat(3800), "allow"));
const markers = useLibrary.getState().items;

// ---- My List.
const file = (i: number, folder: string, name: string, meta: object = {}): RawItem => ({ src: "main", id: i, date: NOW + i, name, size: 1e9, mime: "video/x-matroska", meta: { v: 1, p: folder, ...meta }, hasThumb: false }) as RawItem;
const films = Array.from({ length: 40 }, (_, i) => file(i + 1, i % 4 ? `/Movies/Quiet Tide ${i} (2011)` : `/TV Series/Harbor ${i}/Season 1`, i % 4 ? `Quiet Tide ${i} (2011).mkv` : `Harbor ${i} S01E01.mkv`));
films.push(file(90, "/Movies/Quiet Tide 5 (2011)", "Quiet Tide 5 2011 1080p.mkv"));
show([...markers, ...films]);
const titles = buildLibrary(useLibrary.getState().files, {});
const lists: unknown[] = [];
for (let i = 0; i < 60; i++) {
  const t = titles[rnd(12)], on = rnd(3) > 0;
  clock += 1000;
  const n = wrote.length, r = removed.length;
  const error = await failed(() => setOnMyList(t, on));
  lists.push({ title: t.id, on, error, wrote: wrote[n] ?? null, removed: removed.length - r, at: clock });
}

// ---- How far.
const carried: unknown[] = [];
for (let i = 0; i < 80; i++) {
  const wpp = maybe(70, () => Object.fromEntries(Array.from({ length: rnd(9) }, (_, k) => [`prof${k}`, [rnd(5000), 5000, NOW - rnd(9e6)]])));
  const item = file(500 + i, "/Movies/A", one(["a.mkv", "b.mkv"]), { ...(wpp ? { wpp } : {}), ...(maybe(30, () => ({ wp: [5, 10, NOW - 50] })) || {}), nt: "é".repeat(rnd(2) ? 0 : 500 + rnd(480)) });
  show([item]);
  const wp: [number, number, number] = [one([0, 12, 61.25, 1200.5]), one([0, 5000, 5000.75]), NOW + i], profile = one(["main", "main", "prof1", "prof3", "new"]);
  const n = wrote.length;
  await saveWatchProgress(useLibrary.getState().files[0], wp, profile);
  carried.push({ meta: item.meta, wp, profile, wrote: wrote[n] ?? null });
}
const places = (n: number, from: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`m:main:${rnd(4000)}`, { t: rnd(900), d: 900, at: from + i * 7 + rnd(6) }])) as Record<string, Progress>;
const rounds = [places(1500, NOW), places(900, NOW - 5000), places(2500, NOW + 500)];
rounds.forEach((r) => saveManyLocalProgress(r, "someone"));
const positions = { rounds, all: progressNow("someone") };

// ---- TMDB's answers, made up.
const NAMES = ["Glass Harbor", "The Long Tide", "Quiet Water", "Lantern Row", "Salt and Smoke"], WHO = ["Ana Reyes", "Tom Okafor", "Iris Vale", "Joon Park", "Mara Lund", "Eli Stone"];
const nothing = <T,>(p: number, v: () => T) => (rnd(100) < p ? v() : one([undefined, null, ""] as const));
const date = () => nothing(85, () => `${1980 + rnd(46)}-${String(1 + rnd(12)).padStart(2, "0")}-${String(1 + rnd(28)).padStart(2, "0")}`);
const pic = () => nothing(80, () => `/p${rnd(999)}.jpg`);
const person = () => { const id = 1 + rnd(12); return { id, name: WHO[id % 6], character: nothing(80, () => one(["Kit", "Nurse", "Self"])), profile_path: pic() }; };
const crew = (n: number) => Array.from({ length: n }, () => ({ ...person(), job: one(["Director", "Screenplay", "Writer", "Novel", "Story", "Producer", "Editor", "Creator"]) }));
const aired = () => maybe(75, () => ({ air_date: date(), season_number: rnd(5), episode_number: rnd(30), name: nothing(80, () => one(NAMES)), still_path: pic() }));
const videos = () => maybe(80, () => ({ results: Array.from({ length: rnd(6) }, () => ({ site: one(["YouTube", "YouTube", "Vimeo"]), key: one(["abcdef123_-", "x", "ZZZZZZZZ", "bad key!!"]) + (rnd(2) ? "" : rnd(9)), name: nothing(70, () => "Official"), type: one(["Trailer", "Teaser", "Clip", "Featurette"]), official: !rnd(2), iso_639_1: one(["en", "de"]), published_at: maybe(80, () => `20${10 + rnd(15)}-01-0${1 + rnd(9)}T00:00:00.000Z`) })) }));
const movie = () => ({ title: one(NAMES), release_date: date(), overview: nothing(80, () => "A story."), vote_count: rnd(60), vote_average: rnd(10000) / 1000, genres: maybe(90, () => [{ id: 1, name: "Drama" }, { id: 2, name: "Comedy" }].slice(rnd(3))), runtime: one([0, 95, 121, undefined]), poster_path: pic(), backdrop_path: pic(),
  credits: maybe(90, () => ({ cast: Array.from({ length: rnd(20) }, person), crew: crew(rnd(12)) })), belongs_to_collection: one([null, undefined, { id: 5, name: "Tides", poster_path: pic(), backdrop_path: pic() }]), status: "Released", videos: videos(),
  release_dates: maybe(85, () => ({ results: ["US", "GB", "DE"].slice(rnd(3)).map((c) => ({ iso_3166_1: c, release_dates: Array.from({ length: rnd(4) }, () => ({ type: 1 + rnd(5), certification: one(["", " ", "PG-13", "R", " 12A "]) })) })) })) });
const tv = () => ({ name: one(NAMES), first_air_date: date(), overview: nothing(80, () => "A story."), vote_count: 15 + rnd(12), vote_average: 7.25 + rnd(9) / 100, genres: [{ name: "Drama" }], episode_run_time: one([[], [45, 50], undefined]), poster_path: pic(), backdrop_path: pic(), number_of_seasons: rnd(6), created_by: maybe(70, () => [person(), person()]),
  credits: { cast: Array.from({ length: rnd(5) }, person), crew: crew(rnd(5)) }, status: one(["Returning Series", "Ended", "", undefined]), last_episode_to_air: aired(), next_episode_to_air: aired(), seasons: maybe(90, () => Array.from({ length: rnd(6) }, (_, n) => ({ season_number: n, name: n ? `Season ${n}` : "Specials", episode_count: rnd(12) || undefined }))),
  content_ratings: maybe(80, () => ({ results: ["US", "GB", "KR"].map((c) => ({ iso_3166_1: c, rating: one(["TV-14", "", " 15 ", "All"]) })) })), videos: videos() });
const role = () => ({ media_type: one(["movie", "movie", "tv", "person"]), id: rnd(9), title: maybe(60, () => one(NAMES)), name: one(NAMES), release_date: date(), character: nothing(75, () => one(["Kit", "Nurse Kit", "Host"])), genre_ids: one([[], [18], [10767], [10763, 18]]), poster_path: pic(), backdrop_path: pic(), vote_count: rnd(99999) });
const docs: Record<string, unknown> = {};
for (let i = 1; i <= 60; i++) { docs[`/movie/${i}`] = movie(); docs[`/tv/${i}`] = tv(); }
for (let i = 1; i <= 12; i++) {
  docs[`/collection/${i}`] = { name: "Tides", overview: nothing(50, () => "All of them."), poster_path: pic(), backdrop_path: pic(), parts: maybe(90, () => Array.from({ length: rnd(7) }, (_, k) => ({ id: k, title: one(NAMES), adult: !rnd(6), release_date: date(), poster_path: pic(), backdrop_path: pic(), vote_count: rnd(500) }))) };
  docs[`/person/${i}`] = { name: one(WHO), profile_path: pic(), biography: nothing(60, () => "Born by the sea."), known_for_department: nothing(80, () => "Acting"), birthday: date(), deathday: date(), place_of_birth: nothing(60, () => "Porto"), combined_credits: maybe(90, () => ({ cast: Array.from({ length: rnd(14) }, role), crew: Array.from({ length: rnd(10) }, () => ({ ...role(), job: one(["Director", "Screenplay", "Story", "Creator", "Gaffer"]) })) })) };
  docs[`/tv/${i}/season/1`] = { episodes: maybe(90, () => Array.from({ length: rnd(8) }, (_, e) => ({ episode_number: e + 1, name: one(NAMES), overview: nothing(60, () => "It rains."), still_path: pic(), runtime: one([0, 44, null]) }))) };
}
// Undefined and missing are the same in JSON; from here on both sides read the same text.
const answers = JSON.parse(JSON.stringify(docs)) as Record<string, unknown>;
const asked: string[] = [];
let away = false;
globalThis.fetch = (async (u: URL, o: { headers: Record<string, string> }) => {
  if (away) throw new TypeError("offline");
  const q = [...u.searchParams].sort().map((p) => p.join("=")).join("&");
  asked.push(`${u.pathname}?${q}${o.headers.Authorization ? ` ${o.headers.Authorization}` : ""}`);
  const p = u.pathname.slice(2);
  if (p.startsWith("/search/")) {
    const name = u.searchParams.get("query")!, y = u.searchParams.get("year") ?? u.searchParams.get("first_air_date_year");
    const results = y && name.length % 2 ? [] : name.length % 5 ? [{ id: 1 + (name.length % 60), title: name, name, release_date: `${y ?? 2011}-01-01`, first_air_date: `${y ?? 2011}-01-01`, vote_count: 900, genre_ids: [16], original_language: "ja" }, { id: 7, title: "Else", vote_count: 3 }] : [];
    return { ok: true, status: 200, json: async () => ({ results }) };
  }
  const d = answers[p];
  return { ok: !!d, status: d ? 200 : 404, json: async () => structuredClone(d) };
}) as never;
const took = async <T,>(f: () => Promise<T>) => { const n = asked.length; let got: T | { error: string }; try { got = await f(); } catch (e) { got = { error: (e as Error).message }; } return { got, asked: asked.slice(n) }; };
setTmdbKey("0123456789abcdef0123456789abcdef");
const infos: unknown[] = [], rest: unknown[] = [];
for (let i = 1; i <= 61; i++) for (const type of ["movie", "tv"] as const) infos.push({ type, id: i, ...(await took(() => loadInfo({ type, id: i }))) });
setTmdbKey(" a long read access token ");
for (let i = 1; i <= 13; i++) rest.push({ what: "collection", id: i, ...(await took(() => loadCollection(i))) }, { what: "person", id: i, ...(await took(() => loadPerson(i))) }, { what: "season", id: i, ...(await took(() => loadSeason(i, 1))) }, { what: "seasons", id: i, ...(await took(() => loadSeasons(i))) });
for (const [q, k, y] of [["Quiet Tide Season 2", "tv", 2011], ["Où & co: “a+b”", "movie", undefined], ["Tide (2009)", "movie", 2009], ["Tides", "movie", 2009]] as const) rest.push({ what: "search", query: q, kind: k, year: y ?? null, ...(await took(async () => (await searchTmdb(q, k, y)).map((r) => r.id))) });
/** How long what's kept is used, also when TMDB can't be reached. */
const store = createStore("nimbustv-tmdb", "cache");
const day = (n: number) => { const d = new Date(NOW + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const ages: unknown[] = [];
clock = NOW;
for (let i = 0; i < 60; i++) {
  const type = one(["movie", "tv", "tv"] as const), id = 1 + rnd(60);
  const was = { type, id, title: "Kept", overview: "", genres: [], cast: [], at: NOW - one([0.5, 0.9, 1.1, 6, 8]) * DAY, v: one([5, 5, 5, 4]), status: one(["Ended", "Returning Series", "Pilot"]), next: maybe(50, () => ({ s: 1, e: 1, name: "", date: day(rnd(3) - 1) })), eps: maybe(80, () => ({ 1: 3 })) } as unknown as Info;
  await set(`i:${type}:${id}`, was, store);
  away = !rnd(4);
  const r = await took(() => loadInfo({ type, id }));
  ages.push({ was, away, title: (r.got as Info).title, asked: r.asked.length });
}
away = false;

// ---- Which entry a title gets.
kept.clear();
for (const [i, t] of titles.entries()) {
  if (i % 9 === 1) await set(`m:${t.id}`, { m: null, at: NOW - 2 * DAY }, store);
  if (i % 9 === 2) await set(`m:${t.id}`, { m: null, at: NOW - 8 * DAY }, store);
  if (i % 9 === 3) await set(`m:${t.id}`, { m: { type: t.kind === "movie" ? "movie" : "tv", id: 3 }, at: 1 }, store);
}
const before = Object.fromEntries([...kept].map(([k, v]) => [k.slice(store.length), v]));
for (const [i, t] of titles.entries()) if (i % 9 === 4) t.videos[0].file.parts[0].meta!.md = { tm: 11 };
useTmdb.setState({ matches: {}, info: {} });
for (const t of titles) await resolve(t);
const matched = { files: titles.flatMap((t: Title) => t.videos.flatMap((v) => [v.file, ...(v.versions || []).map((x) => x.file)])), before, matches: useTmdb.getState().matches, kept: Object.fromEntries([...kept].filter(([k]) => k.startsWith(`${store}m:`)).map(([k, v]) => [k.slice(store.length), v])) };

writeFileSync(process.argv[2], JSON.stringify({ now: NOW, steps, films, lists, carried, positions, answers, infos, rest, ages, matched }) + "\n");
