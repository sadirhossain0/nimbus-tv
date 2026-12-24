/** What copies in a shared library's channel say, and what's changed there: the web app's answers, for native/core/tests/shares_same.rs. */
import { writeFileSync } from "node:fs";
import { assemble } from "@core/meta";
import type { FileMeta, RawItem, ShareDef } from "@core/types";
import { aboutOf, cleanShareMeta, planShare, readShare } from "../../src/shareMeta";
import { wantedFor } from "../../src/sharing";

let seed = 77;
const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };
const one = <T,>(a: T[]) => a[rnd(a.length)];
const maybe = (p: number, v: () => unknown) => (rnd(100) < p ? v() : undefined);
const long = (n: number) => "é🎬x".repeat(n).slice(0, n);
/** Mostly what belongs there; sometimes something else. */
const or = (v: () => unknown) => () => (rnd(8) ? v() : one<unknown>(["", 0, null, "x", 7, [1], [1, 2], {}, true, long(121), long(301), long(41)]));

const skips = () => ({ v: maybe(80, or(() => 1)), i: maybe(60, or(() => [rnd(90), 90 + rnd(90)])), ib: maybe(50, or(() => "ep")), c: maybe(60, or(() => [400, 480.5])), cb: maybe(50, or(() => "blackframe")), n: maybe(50, or(() => 3)) });
const details = () => ({ sk: maybe(40, or(skips)), oc: maybe(20, or(() => 40.5)), id: maybe(70, or(() => `v${rnd(99)}`)), t: maybe(70, or(() => "Glass Harbor")), y: maybe(50, or(() => 2021)), s: maybe(50, or(() => 1)), e: maybe(50, or(() => rnd(20))),
  en: maybe(40, or(() => "Pilot")), tm: maybe(40, or(() => 1234)), ii: maybe(20, or(() => [10, 70])), hidden: maybe(20, () => "no") });
const art = () => ({ k: one<unknown>(["thumb", "backdrop", "trick", "sub", "fp", 3]), of: maybe(90, or(() => `v${rnd(99)}`)), i: maybe(40, or(() => 2)), iv: maybe(40, or(() => 10)), tw: maybe(40, or(() => 160)), th: maybe(40, or(() => 90)),
  cols: maybe(40, or(() => 10)), rows: maybe(40, or(() => 10)), n: maybe(40, or(() => 48)), lang: maybe(40, or(() => "en")), label: maybe(40, or(() => "English")) });
const meta = (n: number) => ({
  v: rnd(30) ? 1 : one<unknown>([2, "1", null]), p: rnd(30) ? one(["/Movies/Glass Harbor (2021)", "/", "/TV Series/Tide Lines/Season 1", `/${long(400)}`]) : one<unknown>([3, null, ""]), n: maybe(40, or(() => `Glass Harbor ${n}.mkv`)),
  g: maybe(30, or(() => `g${rnd(9)}`)), i: maybe(30, or(() => rnd(3))), c: maybe(30, or(() => 1 + rnd(3))), t: maybe(30, or(() => 9e9)), h: maybe(40, or(() => "abc123")), md: maybe(60, or(details)), as: maybe(25, or(art)),
  so: rnd(12) ? `main:${rnd(60)}` : one<unknown>([undefined, "", 4, long(41)]), k: maybe(6, () => one(["about", "mylist", ""])), o: maybe(20, or(() => "Sam")), at: maybe(20, or(() => 5)), wp: [1, 2, 3], fav: 1, tg: ["x"], note: "private", hn: "Sam · chat",
}) as unknown as FileMeta;
const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v ?? null));

const cleaned = Array.from({ length: 500 }, (_, n) => { const m = plain(meta(n)); return [m, cleanShareMeta(m) && JSON.stringify(cleanShareMeta(m))]; });
const channels = Array.from({ length: 40 }, () => {
  const items = Array.from({ length: 1 + rnd(40) }, (_, n) => ({ src: "share:9", id: 1 + (rnd(3) ? n : rnd(40)) * 2, date: 1, name: `f${n}.mkv`, size: 9, mime: "video/x-matroska", meta: rnd(15) ? plain(meta(n)) : null, hasThumb: false, folderMarker: !rnd(9) || undefined }) as unknown as RawItem)
    .filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
  return { items: plain(items), about: plain(aboutOf(items)), copies: readShare(items).map((i) => [i.id, JSON.stringify(i.meta)]) };
});

/** A library of messages with everything a video can have. */
const show = (id: number, name: string, p: string, m: object = {}, size = 1e9) => ({ src: "main", id, date: id, name, size, mime: name.endsWith("srt") ? "text/plain" : "video/mp4", meta: { v: 1, p, ...m }, hasThumb: false }) as unknown as RawItem;
const libraries = Array.from({ length: 12 }, (_, l) => {
  const items: RawItem[] = [];
  let id = 1;
  for (const t of ["Glass Harbor", "Paper Planets", "Long Tide"]) {
    const p = `/Movies/${t} (2021)`;
    const md = maybe(60, () => ({ id: `m${id}`, t, y: 2021, ...(rnd(2) ? { sk: { v: 2, i: [1, 9], ib: "ep" } } : {}) }));
    const of = (md as { id: string } | undefined)?.id || `m:main:${id}`;
    items.push(show(id++, `${t}.2021.1080p.mp4`, p, { md, h: "h1", wp: [1, 2, 3], fav: 1, n: maybe(40, () => `${t} renamed.mp4`) }));
    if (rnd(2)) items.push(show(id++, `${t}.2021.2160p.mkv`, p, { x: rnd(4) ? undefined : 1 }));
    for (const k of ["thumb", "backdrop", "trick", "sub", "fp"]) if (rnd(3)) items.push(show(id++, `${k}.jpg`, "/.nimbus-tv", { as: { of, k, i: 0, n: 1, lang: k === "sub" ? "en" : undefined } }, 1000));
    if (rnd(2)) items.push(show(id++, `${t}.2021.1080p.en.srt`, p, {}, 900));
  }
  for (let e = 1; e < 4; e++) items.push(show(id++, `Tide Lines S01E0${e}.mkv`, `/${one(["TV Series", "Anime"])}/Tide Lines/Season 1`, { tg: ["a"] }));
  for (let i = 0; i < 3; i++) items.push(show(id++, `Wide Water.part${i}`, "/Movies/Wide Water (2020)", { g: "w1", i, c: 3, t: 27e8, n: "Wide.Water.2020.mkv" }));
  const from = plain(items);
  const files = assemble(from).files;
  const def = { id: "a", n: "x", ch: "9", ah: "1", cs: one([["movies"], ["series"], ["movies", "anime"], []]), ti: rnd(2) ? ["zzz"] : [], t: 1 } as ShareDef;
  const { wanted, titles } = wantedFor(def, files);
  // Some there already, some old, twice, changed or without words.
  let at = 100;
  const there = plain([...wanted.values()].flatMap((w) => rnd(3) ? [{ ...w.item, src: "share:9", id: at++, meta: rnd(4) ? w.meta : { ...w.meta, p: "/Other" } }, ...(rnd(5) ? [] : [{ ...w.item, src: "share:9", id: at++, meta: w.meta }])] : [])
    .concat([{ ...items[0], src: "share:9", id: at++, meta: null }, { ...items[0], src: "share:9", id: at++, meta: { v: 1, p: "/", so: "main:999" } }, { ...items[0], src: "share:9", id: 1, folderMarker: true, meta: { v: 1, k: "about", p: "/" } }] as never[])) as RawItem[];
  const plan = planShare(wanted, there);
  return { items: from, def: plain(def), titles, wanted: [...wanted.entries()].map(([so, w]) => [so, w.name, JSON.stringify(w.meta)]), there, plan: { add: plan.add.map((w) => w.meta.so), edit: plan.edit.map((e) => [e.item.id, e.want.meta.so]), remove: plan.remove.map((r) => r.id) } };
});
writeFileSync(process.argv[2], JSON.stringify({ cleaned, channels, libraries }) + "\n");
