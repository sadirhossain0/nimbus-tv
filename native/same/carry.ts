/** What the web app writes down for the native one that takes its place, by its own code, for native/core/tests/carry.rs. */
import { writeFileSync } from "node:fs";
import { collectCarry, registerCarry } from "@core/carryOver";
import { useLibrary } from "@core/library";
import { useOffline } from "@core/offline";
import { setPin } from "@core/security";
import { settings, useSettings } from "@core/settings";
import { setAutoDownload } from "../../src/autoDownload";
import { installTvCarry } from "../../src/carry";
import { saveChannel } from "../../src/channels";
import { useDownloads } from "../../src/downloads";
import { dismiss } from "../../src/firstFinds";
import { deviceId } from "../../src/party";
import { saveLocalProgress } from "../../src/progress";
import { rememberSearch } from "../../src/recentSearches";
import { useShared } from "../../src/shared";
import { setSound } from "../../src/sound";
import { saveSubOffset } from "../../src/subTiming";
import { chooseVersion } from "../../src/versionChoice";
import { saveShowLang } from "../../src/watchPrefs";
import { watchTimer } from "../../src/watchTime";
import { file, title } from "../../tests/fixtures";

let clock = 1_790_000_000_000;
Date.now = () => clock;
crypto.getRandomValues = ((a: Uint8Array) => a.map((_, i) => (a[i] = (i * 7 + 1) % 251))) as never;

const show = title("Harbor Lights", { kind: "show" });
const film = file("Low Tide (2025).mkv", { key: "main:9" });
useLibrary.setState({ account: { id: "77", name: "Me" } as never, files: [film, file("notes.pdf", { key: "main:10" })] });
useSettings.getState().set({ ...settings(), theme: "light", dest: "channel", channel: { id: "42", hash: "-7", title: "Nimbus TV" } });
await setPin("2468");
// A film as the player tells it: positions with fractions, one whose length isn't known, and time watched.
saveLocalProgress("main:9", 61.523, 5400.04);
saveLocalProgress("main:11", 5, NaN);
saveLocalProgress("main:12", 10, 20, "kid0001");
const timer = watchTimer(show, show.videos[0], "main");
for (let i = 0; i < 40; i++) { timer.tick(true); clock += 2500; }
timer.stop();
saveChannel("main", { name: "Evenings", shows: ["a1"] });
rememberSearch("main", "tide");
saveShowLang("h1", { sub: null });
saveShowLang("h2", { audio: "ja", sub: "en" });
saveSubOffset("main:8", 0.5);
chooseVersion("m1", "main:9");
setSound("night");
setAutoDownload({ on: true, count: 1 });
useDownloads.setState({ queue: ["main:14"], failed: { "main:3": "Gone" }, prefs: { limit: 5e9, perShow: 3 } });
useOffline.setState({ keys: new Set(["main:9", "main:10"]) });
useShared.setState({ list: [{ id: "9", hash: "-4", title: "Films", owner: "Alex", items: [], files: [], at: 0 }] });
dismiss();
deviceId();
// As Trakt, the phone remote, the layout and marks on their way keep theirs (src/trakt.ts, phoneRemote.ts, layouts.tsx, Watched.tsx).
localStorage.setItem("nimbustv-layout", "sidebar");
localStorage.setItem("nimbustv-trakt", JSON.stringify({ access: "a", refresh: "r", expires: clock, scrobble: true, history: false }));
localStorage.setItem("nimbustv-remote", JSON.stringify({ on: true, token: "abcdefghijklmnopqrst", port: 8679, used: clock }));
localStorage.setItem("nimbustv-watch-pending", JSON.stringify({ kid0001: { "main:12": [10, 20, clock] }, "main:7": [1, 2, 3] }));
installTvCarry();
registerCarry("odd", () => { throw new Error("one that fails doesn't stop the rest"); });
const note = await collectCarry();
writeFileSync(process.argv[2], JSON.stringify({ ...note, prefs: { ...(note!.prefs as object), ver: "" } }, null, 1));
process.exit(0);
