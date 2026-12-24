import { pickKept } from "../src/carryNames";
import { done, eq, ok } from "./t";

const storage = (o: Record<string, string>) => { const k = Object.keys(o); return { length: k.length, key: (i: number) => k[i] ?? null, getItem: (n: string) => o[n] ?? null }; };
const all = {
  "nimbustv-watch": "{}", "nimbustv-watch.kid": "{}", "nimbustv-time-main": "{}", "nimbustv-tmdb-key": "0123", "nimbustv-trakt": "{}", "nimbustv-downloads": "{}",
  // The sign-in is taken from the protected store, never from here; another app's things aren't ours.
  "nimbustv-telegram": "secret", "nimbustv-security": "{}", "nimbustv-watchers": "x", "nimbus-watch": "x", other: "x",
};
const got = pickKept(storage(all));
eq(Object.keys(got).sort(), ["downloads", "time-main", "tmdb-key", "trakt", "watch", "watch.kid"], "only what the native app keeps too");
eq(got["tmdb-key"], "0123", "as it's kept");
ok(!("trakt" in pickKept(storage({ ...all, "nimbustv-trakt-id": "own" }))), "a Trakt sign-in made with someone's own number stays");
done();
