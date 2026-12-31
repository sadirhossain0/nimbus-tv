// Voice search and outside searches in an Android emulator (CI): the remote's search key opens the
// app's Search (not the system's), and "search for …" from another app (SearchEntry) opens Search with
// that text, whether the app was running or not. The emulator has no speech recognizer, so the system
// listening screen itself isn't tested here; the bridge must still answer without throwing.
// Last, the page's own process is ended on purpose: the app has to stay open.
//
// Needs: a debuggable build (NIMBUS_DEBUGGABLE=1 android/build-apk.sh), a running emulator and adb.
// Usage: node android/voice-test.mjs <apk>
import { execFileSync } from "node:child_process";

const [apk] = process.argv.slice(2);
const PKG = "app.nimbus.tv";
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64e6 }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
let passed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  ok ? passed++ : failed++;
};

/** The part of the device's log that says why the app closed. */
function showLog() {
  console.log("\n--- device log ---");
  const log = adb("logcat", "-d", "-b", "main,system,crash,events").split("\n");
  console.log(log.filter((l) => !/PackageWatchdog/.test(l) && /nimbus|AndroidRuntime|FATAL|ActivityTaskManager|am_kill|am_proc|am_crash|am_anr|lowmemorykiller|killinfo|Force stopping|sandboxed_process|page's process/i.test(l)).slice(-200).map((l) => l.slice(0, 400)).join("\n"));
}
process.on("exit", (code) => { if (code) try { showLog(); } catch (e) { console.log(`No log: ${e.message}`); } });

let ws;
let seq = 0;
const waiting = new Map();
let appPid = "";
async function connect() {
  try { ws?.close(); } catch { /* already closed */ }
  let pid = "";
  for (let i = 0; i < 30 && !pid; i++) {
    await sleep(1000);
    try { pid = adb("shell", "pidof", PKG); } catch { /* not yet */ }
  }
  if (!pid) throw new Error("The app isn't running");
  appPid = pid;
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    await sleep(1000);
    try {
      // Just installed again, the app can start twice: the first one's number leads nowhere.
      appPid = pid = adb("shell", "pidof", PKG);
      adb("forward", "--remove-all");
      adb("forward", "tcp:9223", `localabstract:webview_devtools_remote_${pid}`);
      const list = await (await fetch("http://127.0.0.1:9223/json")).json();
      page = list.find((p) => p.type === "page" && p.webSocketDebuggerUrl);
    } catch { /* WebView not up yet */ }
  }
  if (!page) throw new Error("Couldn't reach the app's WebView");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
  };
  // The page reloading (as it can while the app starts) drops the connection: answer what's waiting.
  ws.onclose = () => {
    for (const [, r] of waiting) r({ result: { exceptionDetails: { text: "page went away" } } });
    waiting.clear();
  };
}
async function js(expression) {
  if (ws.readyState !== WebSocket.OPEN) await connect();
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
  const d = await new Promise((r) => {
    waiting.set(id, r);
    // A page that reloaded under the call never answers it.
    setTimeout(() => waiting.has(id) && (waiting.delete(id), r({ result: { exceptionDetails: { text: "no answer" } } })), 10000);
  });
  if (d.result?.exceptionDetails) throw new Error(JSON.stringify(d.result.exceptionDetails).slice(0, 400));
  return d.result?.result?.value;
}
async function until(expr, ms) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    try { v = await js(expr); } catch { v = undefined; }
    if (v) return v;
    await sleep(500);
  }
  return v;
}
const box = () => js(`document.querySelector("[data-testid=tv-search]")?.value ?? null`);
const resumed = () => adb("shell", "dumpsys", "activity", "activities").split("\n").find((l) => /mResumedActivity|topResumedActivity/.test(l)) || "";

/** Past sign-in (the demo) and "Who's watching?", into the app. */
async function intoApp() {
  const ready = `!!document.querySelector("[data-testid=demo-button], nav, [aria-label=Search]")`;
  await until(ready, 30000);
  await sleep(1500); // let a start-up reload settle
  await until(ready, 30000);
  const step = async (expr) => { try { return await js(expr); } catch { await sleep(1500); return js(expr).catch(() => undefined); } };
  if (await step(`!!document.querySelector("[data-testid=demo-button]")`)) {
    await step(`document.querySelector("[data-testid=demo-button]").click(), true`);
    await sleep(4000);
  }
  await step(`document.querySelector("[data-testid=whats-new-ok]")?.click(), true`);
  await step(`document.querySelector("[data-testid^=profile-]")?.click(), true`);
  await sleep(1000);
}

adb("install", "-r", "-g", apk);
// Not waiting for it with -W: on an emulator that stands still, that takes minutes.
const open = () => {
  try {
    execFileSync("adb", ["shell", "am", "start", "-n", `${PKG}/app.nimbus.cloud.MainActivity`], { encoding: "utf8", timeout: 60000 });
  } catch (e) {
    if (e.code !== "ETIMEDOUT") throw e;
    console.log("The emulator took more than a minute to answer.");
  }
};
adb("logcat", "-G", "16M"); // room for all of it
adb("logcat", "-b", "all", "-c"); // the tests before this one closed the app too
open();
await connect();
await intoApp();

// The bridge answers (the emulator has no recognizer, so most likely false).
const avail = await js(`typeof NimbusPlayer.voiceAvailable === "function" ? NimbusPlayer.voiceAvailable() : "missing"`);
check(typeof avail === "boolean", `voiceAvailable() answers (${avail})`);
check(!(await js(`!!document.querySelector("[data-testid=search-voice]")`)) || avail === true, "no mic button without a recognizer");

// 1. The search key: the app's Search, not the system's.
await js(`window.__heard = []; addEventListener("keydown", (e) => e.key === "BrowserSearch" && __heard.push("page"));
  addEventListener("nimbus-search-key", () => __heard.push("app")); true`);
check((await box()) === null, "starts away from Search");
adb("shell", "input", "keyevent", "84"); // KEYCODE_SEARCH
await sleep(2500);
const heard = await js("window.__heard.join(',')");
check((await box()) !== null, `search key: the app's Search opens (the key came as: ${heard || "nothing"})`);
check(heard === "page" || heard === "app", "search key: handled once");
if (avail) adb("shell", "input", "keyevent", "4"); // close the listening screen
await sleep(1000);
check(resumed().includes(PKG), `search key: still in the app (${resumed().trim()})`);

// 2. A search from another app, while the app runs.
// An emulator can stand still for half a minute, and one question without an answer takes 10 seconds: so there's time for several.
adb("shell", "am", "start", "-n", `${PKG}/app.nimbus.cloud.SearchEntry`, "-a", "android.intent.action.SEARCH", "--es", "query", "subtitles");
check((await until(`document.querySelector("[data-testid=tv-search]")?.value === "subtitles"`, 40000)) === true, "ACTION_SEARCH: Search opens with the text");
adb("shell", "am", "start", "-n", `${PKG}/app.nimbus.cloud.SearchEntry`, "-a", "com.google.android.gms.actions.SEARCH_ACTION", "--es", "query", "profiles");
check((await until(`document.querySelector("[data-testid=tv-search]")?.value === "profiles"`, 40000)) === true, "Assistant's SEARCH_ACTION: Search opens with the text");

// 3. The same with the app closed.
adb("shell", "am", "force-stop", PKG);
await sleep(1500);
adb("shell", "am", "start", "-n", `${PKG}/app.nimbus.cloud.SearchEntry`, "-a", "android.intent.action.SEARCH", "--es", "query", "trakt");
await connect();
const coldPid = appPid;
await intoApp();
const hit = await until(`document.querySelector("[data-testid=tv-search]")?.value === "trakt"`, 20000);
const seen = await js(`document.querySelector("[data-testid=tv-search]")?.value ?? "(not on Search)"`).catch(() => "(no answer)");
check(hit === true, `app closed: it opens on Search with the text (${seen})`);
let nowPid = "";
try { nowPid = adb("shell", "pidof", PKG); } catch { /* gone */ }
check(nowPid === coldPid, `…in the same run of the app, no crash (${coldPid} → ${nowPid || "not running"})`);

// 4. The page's own process ends, as when Android needs its memory: the app stays open and starts the page again.
await js("window.__before = true");
ws.send(JSON.stringify({ id: ++seq, method: "Page.crash" }));
await sleep(4000);
await connect();
check(appPid === coldPid, `page's process ended: the app itself stays (${coldPid} → ${appPid})`);
check((await until(`!window.__before && !!document.querySelector("[data-testid=demo-button], nav, [aria-label=Search]")`, 40000)) === true, "…and the page is back");

try {
  adb("shell", "pidof", PKG);
  check(true, "the app is still running");
} catch {
  check(false, "the app is still running");
}
ws.close();
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
