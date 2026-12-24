// Casting's native side in an Android emulator (CI), without a Chromecast: on a phone the bridge says
// casting is possible, looking for TVs starts and stops without trouble (the engine's network discovery,
// the Wi-Fi multicast lock), the list is valid JSON, and casting to a device that isn't there changes
// nothing. Playing on a real Chromecast isn't tested here.
//
// Needs: a debuggable build (NIMBUS_DEBUGGABLE=1 android/build-apk.sh), a running emulator and adb.
// Usage: node android/cast-test.mjs <apk>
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
    adb("forward", "tcp:9224", `localabstract:webview_devtools_remote_${pid}`);
    const list = await (await fetch("http://127.0.0.1:9224/json")).json();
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

check((await js("NimbusPlayer.castAvailable()")) === true, "phone: casting is offered");
await js("NimbusPlayer.castScan(true), true");
await sleep(6000);
const list = await js("NimbusPlayer.castDevices()");
let parsed = null;
try { parsed = JSON.parse(list); } catch { /* checked below */ }
check(Array.isArray(parsed), `looking for TVs: a list comes back (${list})`);
await js("NimbusPlayer.castScan(false), true");
await js("NimbusPlayer.castScan(true), true");
await sleep(1500);
await js("NimbusPlayer.castScan(false), true");
check(true, "looking can start and stop again");
await js("NimbusPlayer.castStart('not-a-device'), true");
await sleep(1000);
check(JSON.parse(await js("NimbusPlayer.state()")).cast === undefined, "casting to a TV that isn't there: nothing changes");
await js("NimbusPlayer.castStop(), true");
try {
  adb("shell", "pidof", PKG);
  check(true, "the app is still running");
} catch {
  check(false, "the app is still running");
}
ws.close();
if (failed) {
  const log = adb("logcat", "-d").split("\n").filter((l) => /vlc|NativePlayer|Cast|AndroidRuntime|FATAL/i.test(l));
  console.log(log.slice(-120).join("\n"));
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
