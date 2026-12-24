// Plays sample videos with Nimbus TV's native player in an Android emulator (CI): files ExoPlayer can
// play stay with it; files it can't (a DivX 3 picture, a WMV/ASF file) must switch to the app's own
// engine (libVLC) and really play there: time moves, the picture has a size, seeking works, both
// sound tracks are listed.
//
// Needs: a debuggable build (NIMBUS_DEBUGGABLE=1 android/build-apk.sh), a running emulator, adb, and
// the samples made by the workflow. Talks to the app's WebView over the DevTools protocol.
// Usage: node android/engine-test.mjs <apk> <samples dir>
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [apk, dir] = process.argv.slice(2);
const PKG = "app.nimbus.tv";
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64e6 }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
let passed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  ok ? passed++ : failed++;
};

adb("install", "-r", "-g", apk);
adb("shell", "am", "start", "-W", "-n", `${PKG}/app.nimbus.cloud.MainActivity`);
let pid = "";
for (let i = 0; i < 30 && !pid; i++) {
  await sleep(1000);
  try { pid = adb("shell", "pidof", PKG); } catch { /* not yet */ }
}
if (!pid) throw new Error("The app didn't start");
let page;
for (let i = 0; i < 60 && !page; i++) {
  await sleep(1000);
  try {
    // Just installed again, the app can start twice: the first one's number leads nowhere.
    pid = adb("shell", "pidof", PKG);
    adb("forward", "tcp:9222", `localabstract:webview_devtools_remote_${pid}`);
    const list = await (await fetch("http://127.0.0.1:9222/json")).json();
    page = list.find((p) => p.type === "page" && p.webSocketDebuggerUrl);
  } catch { /* WebView not up yet */ }
}
if (!page) throw new Error("Couldn't reach the app's WebView");

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0;
const waiting = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
};
async function js(expression) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
  const d = await new Promise((r) => waiting.set(id, r));
  if (d.result?.exceptionDetails) throw new Error(JSON.stringify(d.result.exceptionDetails).slice(0, 400));
  return d.result?.result?.value;
}
const state = async () => JSON.parse(await js("NimbusPlayer.state()"));
async function until(test, ms, what) {
  const end = Date.now() + ms;
  let s;
  while (Date.now() < end) {
    s = await state();
    if (s.error || test(s)) break;
    await sleep(500);
  }
  if (!test(s)) console.log(`     (${what}) last state: ${JSON.stringify(s)}`);
  return s;
}

const v = await js("NimbusPlayer.engineVersion()");
check(typeof v === "string" && !v.startsWith("error") && v.length > 0, `the engine loads (libVLC ${v})`);

// The samples go into the page; the player reads them through the same bridge as Telegram files.
// The app puts in its own __nimbusRange while it starts (App boot). On a slow emulator the WebView
// can be reachable before that, so wait for it; otherwise the app's would replace the test's.
for (let i = 0; i < 60 && !(await js("typeof window.__nimbusRange === 'function'")); i++) await sleep(500);
await js(`window.__samples = {}; window.__nimbusRange = (id, key, start, end) => {
  const b = window.__samples[key];
  const s = b.slice(start, end);
  let t = ""; for (let i = 0; i < s.length; i += 0x8000) t += String.fromCharCode.apply(null, s.subarray(i, i + 0x8000));
  NimbusPlayer.rangeData(id, btoa(t));
}; true`);
async function load(name) {
  const b64 = readFileSync(join(dir, name)).toString("base64");
  for (let i = 0; i < b64.length; i += 1 << 20) {
    await js(`(window.__part = (window.__part || "") + ${JSON.stringify(b64.slice(i, i + (1 << 20)))}, true)`);
  }
  return js(`(() => { const s = atob(window.__part); window.__part = ""; const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); window.__samples[${JSON.stringify(name)}] = u; return u.length; })()`);
}

const sizes = {};
async function play(name, expectEngine) {
  const size = await load(name);
  sizes[name] = size;
  await js(`NimbusPlayer.open(${JSON.stringify(name)}, ${size}, 0), true`);
  const s = await until((s) => s.open && s.pos > 1.5 && (s.w || 0) > 0, 45000, name);
  check(!s.error, `${name}: no error${s.error ? ` (${s.error})` : ""}`);
  check(s.pos > 1.5, `${name}: plays (at ${s.pos}s)`);
  check((s.w || 0) > 0, `${name}: has a picture (${s.w}x${s.h})`);
  check(expectEngine ? s.engine === "vlc" : !s.engine, `${name}: ${expectEngine ? "the app's own engine" : "ExoPlayer"} plays it`);
  return s;
}

// 1. Plain H.264/AAC: ExoPlayer, no switch.
await play("h264.mp4", false);
await js("NimbusPlayer.close(), true");
await sleep(1000);

// 2. DivX 3 (MS-MPEG4) picture in MKV, two sound tracks: ExoPlayer reads it but has no decoder for the picture (Android has none).
let s = await play("divx3.mkv", true);
check((s.audio || []).length === 2, `divx3.mkv: both sound tracks listed (${JSON.stringify(s.audio)})`);
await js("NimbusPlayer.seek(12), true");
s = await until((s) => s.pos >= 12 && s.pos < 20, 20000, "seek");
check(s.pos >= 12 && s.pos < 20, `divx3.mkv: seeking to 0:12 works (at ${s.pos}s)`);
const other = (s.audio || []).find((a) => !a.sel);
if (other) {
  await js(`NimbusPlayer.setAudio(${other.i}), true`);
  s = await until((s) => (s.audio || []).some((a) => a.i === other.i && a.sel), 10000, "track");
  check((s.audio || []).some((a) => a.i === other.i && a.sel), "divx3.mkv: switching sound track works");
}
check(await js("NimbusPlayer.setSound(1)") === true, "divx3.mkv: night mode accepted");
await js("NimbusPlayer.pause(), true");
await sleep(1500);
const p1 = (await state()).pos;
await sleep(1500);
const p2 = (await state()).pos;
check(Math.abs(p2 - p1) < 0.3, `divx3.mkv: pause holds (${p1} → ${p2})`);
await js("NimbusPlayer.setSound(0), true; NimbusPlayer.close(), true");
await sleep(1000);

// 3. WMV in ASF: a form ExoPlayer can't read at all.
await play("wmv.asf", true);
await js("NimbusPlayer.close(), true");
await sleep(1000);

// 4. Opening the DivX 3 file again starts straight with the engine.
s = await play("divx3.mkv", true);
// 5. Looking for Chromecasts mid-film (a second engine instance for that) doesn't disturb it.
if (await js("typeof NimbusPlayer.castScan === 'function'")) {
  const before = (await state()).pos;
  await js("NimbusPlayer.castScan(true), true");
  await sleep(4000);
  const during = await state();
  await js("NimbusPlayer.castScan(false), true");
  check(!during.error && during.pos > before + 1, `looking for TVs mid-film: it keeps playing (${before}s → ${during.pos}s)`);
}
await js("NimbusPlayer.close(), true");
await sleep(1500);
// 6. Paused straight after opening (as "Stop casting" does): it stays silent and still, not playing aloud.
await js(`NimbusPlayer.open("divx3.mkv", ${sizes["divx3.mkv"]}, 0); NimbusPlayer.pause(); true`);
await sleep(6000);
s = await state();
check(s.open && s.playWhenReady === false && s.pos < 1, `paused right after opening: stays paused (at ${s.pos}s, playWhenReady ${s.playWhenReady})`);
await js("NimbusPlayer.close(), true");
await sleep(1500);
check(JSON.parse(await js("NimbusPlayer.state()")).open === false, "closes cleanly");
try {
  adb("shell", "pidof", PKG);
  check(true, "the app is still running");
} catch {
  check(false, "the app is still running");
}

ws.close();
if (failed) {
  console.log("\n--- device log (libVLC, player, crashes) ---");
  const log = adb("logcat", "-d").split("\n").filter((l) => /vlc|NativePlayer|AndroidRuntime|FATAL|ExoPlayer|MediaCodec/i.test(l));
  console.log(log.slice(-150).join("\n"));
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
