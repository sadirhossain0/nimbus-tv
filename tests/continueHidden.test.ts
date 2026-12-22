const kept = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
import { hiddenNow, isHidden, setHidden } from "../src/continueHidden";
import { continueWatching } from "../src/model";
import { useProfiles } from "../src/profiles";
import { title } from "./fixtures";
import { done, eq, ok } from "./t";

const watched = (name: string, at: number) => {
  const t = title(name, { lastWatched: at });
  t.videos[0].progress = { t: 600, d: 6000, at } as never;
  return t;
};
const row = (ts: ReturnType<typeof watched>[]) => { const h = hiddenNow(); return continueWatching(ts, (t) => isHidden(h, t)).map((c) => c.title.name); };

const a = watched("Paper Moons", 100), b = watched("Low Tide", 200);
eq(row([a, b]), ["Low Tide", "Paper Moons"], "both are in the row, newest first");
setHidden(b, true);
eq(row([a, b]), ["Paper Moons"], "the removed one is gone, the other stays");
eq(b.videos[0].progress!.t, 600, "its place is kept");
ok(!isHidden(hiddenNow(), title("Never Watched")), "a title never watched isn't hidden");
eq(row([a, { ...b, lastWatched: 300 }]), ["Low Tide", "Paper Moons"], "watched again: it comes back");
useProfiles.setState({ active: "other" } as never);
eq(row([a, b]), ["Low Tide", "Paper Moons"], "another profile's row isn't changed");
useProfiles.setState({ active: "main" } as never);
setHidden(b, false);
eq(row([a, b]), ["Low Tide", "Paper Moons"], "Undo puts it back");
done();
