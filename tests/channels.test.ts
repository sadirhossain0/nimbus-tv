const kept = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
import { autoName, channelsOf, notePlayed, pickNext, removeChannel, saveChannel, showKey, showsOf, type Pick } from "../src/channels";
import type { Title } from "../src/model";
import { file, title } from "./fixtures";
import { done, eq, ok } from "./t";

const show = (name: string, n: number) => title(name, { kind: "show", videos: Array.from({ length: n }, (_, i) => { const f = file(`${name} S01E${i + 1}.mkv`); return { file: f, ref: f.key, name: `e${i + 1}`, season: 1, episode: i + 1, art: {} as never, sidecars: [] }; }) } as Partial<Title>);
const long = show("Long Tide", 60), short = show("Short Harbor", 4), other = show("Not Picked", 5), film = title("Paper Moons");
const lib = [long, short, other, film];

saveChannel("kid", { name: "Evenings", shows: [showKey(long), showKey(short)] });
const id = channelsOf("kid")[0].id;
const ch = () => channelsOf("kid")[0];
eq(showsOf(ch(), lib).map((t) => t.name), ["Long Tide", "Short Harbor"], "its shows");
eq(channelsOf("main"), [], "each profile has its own");

// An evening of 40 episodes.
let now: Pick | undefined;
const ran: Pick[] = [];
for (let i = 0; i < 40; i++) {
  now = pickNext(ch(), lib, now)!;
  notePlayed("kid", id, now.v);
  ran.push(now);
}
ok(ran.every((p) => p.t === long || p.t === short), "only its shows");
ok(ran.every((p, i) => !i || p.t !== ran[i - 1].t), "never the same show twice in a row");
const longOnes = ran.filter((p) => p.t === long).map((p) => p.v.ref);
eq(new Set(longOnes).size, longOnes.length, "no repeats while there are new ones");
const shortOnes = ran.filter((p) => p.t === short).map((p) => p.v.ref);
eq(new Set(shortOnes.slice(0, 4)).size, 4, "a short show plays all of it before going round again");
ok(shortOnes.every((r, i) => !i || r !== shortOnes[i - 1]), "and doesn't repeat what it just played");

saveChannel("kid", { id, name: "Nights", shows: [showKey(short)] });
eq([ch().name, ch().shows.length, ch().seen.length > 0], ["Nights", 1, true], "changing it keeps what has played");
ok(pickNext(ch(), lib, { t: short, v: short.videos[0] })!.t === short, "one show on its own goes on");
eq(pickNext(ch(), lib, undefined, () => false), undefined, "nothing playable (offline)");
eq(pickNext(ch(), [other]), undefined, "its shows are gone");
short.videos[0].file.missing = [1] as never;
ok(Array.from({ length: 50 }, () => pickNext(ch(), lib)!.v).every((v) => v !== short.videos[0]), "a video with missing parts is skipped");

eq([autoName([long]), autoName([long, short]), autoName([long, short, other, other])], ["Long Tide", "Long Tide & Short Harbor", "Long Tide, Short Harbor & 2 more"], "named after its shows");
removeChannel("kid", id);
eq(kept.size, 0, "deleted");
done();
