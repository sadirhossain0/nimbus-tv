// Tries the LG package the way a TV runs it: the launcher (a file:// page) asks the package's service
// to start, the app opens from http://127.0.0.1:47917, its service worker streams a film, Back asks
// "Exit Nimbus TV?", and the app still opens once the server has stopped.
// The package's service.js runs here under Node with a stand-in for LG's webos-service module (which
// only exists on a TV), and the launcher's luna:// call is passed to the command it registered.
// Usage: node webos/package-test.cjs <unpacked .ipk folder> <a small .webm>
const { chromium } = require("playwright");
const path = require("path");
const ID = "io.github.sadirhossain0.nimbustv";
const P = path.resolve(process.argv[2], "usr/palm");
// The film is added as "Plain.Film.2001.<ext>", whatever the sample is called, so it shows as Plain Film.
// (Use WebM/VP9: the open-source Chromium that Playwright downloads can't decode H.264.)
const SAMPLE = path.join(require("fs").mkdtempSync(path.join(require("os").tmpdir(), "lgtest-")), "Plain.Film.2001" + path.extname(process.argv[3]));
require("fs").copyFileSync(path.resolve(process.argv[3]), SAMPLE);
const SHOTS = process.env.SHOTS || require("os").tmpdir();
const SVC = path.join(P, "services", ID + ".server");
// Stand-in for the TV's webos-service: records registered commands, counts keep-alive activities.
const commands = {};
const activities = { open: 0 };
const Module = require("module");
const realLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req !== "webos-service") return realLoad.call(this, req, ...rest);
  return function Service(name) {
    this.name = name;
    this.register = (cmd, fn) => (commands[cmd] = fn);
    this.activityManager = { create: (n, cb) => { activities.open++; cb({ n }); }, complete: (a, cb) => { activities.open--; cb && cb(a); } };
  };
};
// Catch the http server service.js starts, to stop it later as if the TV had ended the service.
const srv = require(path.join(SVC, "server.js"));
let running = null;
const realStart = srv.start;
srv.start = (root, onReq, cb) => realStart(root, onReq, (err, s) => { running = s; cb(err, s); });
require(path.join(SVC, "service.js"));
let ok = 0, bad = 0;
const check = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); c ? ok++ : bad++; };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, userAgent: "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/94.0 Safari/537.36 WebAppManager" });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.route("**/webOSTV.js", (r) => r.fulfill({ body: "", contentType: "text/javascript" }));
  await page.exposeFunction("nodeStart", () => new Promise((res) => commands.start({ payload: {}, respond: res })));
  await page.addInitScript(() => {
    if (location.protocol !== "file:") return;
    window.webOS = { platformBack() { window.__back = 1; }, service: { request(uri, o) {
      window.__uri = uri + o.method;
      window.nodeStart().then((r) => (r.returnValue ? o.onSuccess(r) : o.onFailure(r)));
    } } };
  });
  await page.goto("file://" + path.join(P, "applications", ID, "index.html"));
  await page.waitForURL("http://127.0.0.1:47917/?webos=1", { timeout: 20000 });
  check(true, "launcher started the service and opened the app on 127.0.0.1:47917");
  check(activities.open === 1, "the service keeps itself alive while serving");
  await page.getByTestId("demo-button").click({ timeout: 30000 });
  await page.waitForTimeout(4000);
  const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!r?.active; });
  check(sw, "service worker installed on the local origin");
  await page.reload();
  await page.waitForTimeout(3000);
  const ctl = await page.evaluate(() => !!navigator.serviceWorker.controller);
  check(ctl, "service worker controls the page after reload");
  // Add a small film through the app's own Add screen, then play it.
  // Add is an icon in the TV top bar and sits under More on the phone tab bar; which one shows depends on the window size.
  const add = page.getByTestId("nav-add");
  if (!(await add.first().isVisible())) await page.getByTestId("nav-more").click();
  await add.first().click();
  await page.getByTestId("add-cat-movies").click();
  await page.getByTestId("add-input").setInputFiles(SAMPLE);
  await page.getByTestId("add-start").click();
  await page.waitForTimeout(12000);
  await page.screenshot({ path: path.join(SHOTS, "after-upload.png") });
  await page.getByText("Movies", { exact: true }).first().click();
  await page.waitForTimeout(2000);
  await page.getByText(/Plain Film/i).first().click();
  await page.waitForTimeout(2000);
  const play = page.getByRole("button", { name: /^(Play|Resume)/ }).first();
  if (await play.count()) await play.click();
  await page.waitForTimeout(8000);
  const v = await page.evaluate(() => { const v = document.querySelector("video"); return v ? { t: v.currentTime, src: v.currentSrc, err: v.error && v.error.code } : null; });
  console.log("video:", JSON.stringify(v));
  check(!!v && v.t > 0.5 && v.src.includes("/__stream/"), "a video streams through the service worker");
  await page.screenshot({ path: path.join(SHOTS, "playing.png") });
  // Back on the first screen asks before leaving (LG's rule); Cancel keeps the app open.
  await page.evaluate(() => history.length);
  const back = () => page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "GoBack", keyCode: 461, bubbles: true })));
  await page.goto("http://127.0.0.1:47917/?webos=1");
  await page.waitForTimeout(3000);
  for (let i = 0; i < 4 && !(await page.getByTestId("exit-prompt").count()); i++) { await back(); await page.waitForTimeout(700); }
  check(await page.getByText("Exit Nimbus TV?").isVisible(), "Back on the first screen asks \"Exit Nimbus TV?\"");
  await page.screenshot({ path: path.join(SHOTS, "exit.png") });
  await page.getByTestId("exit-cancel").click();
  await page.waitForTimeout(800);
  check(!(await page.getByText("Exit Nimbus TV?").isVisible()), "Cancel keeps the app open");
  // Server gone (TV stopped the service): the app still opens from the cache.
  // The service has ended (unused for a while, or the TV stopped it): the server is gone.
  await new Promise((r) => running.close(r));
  await page.goto("http://127.0.0.1:47917/?webos=1").catch((e) => console.log("nav", e.message));
  await page.waitForTimeout(4000);
  const up = await page.getByText("Plain Film").first().isVisible().catch(() => false);
  check(up, "app opens with the server stopped (cached by the service worker)");
  await page.screenshot({ path: path.join(SHOTS, "offline.png") });
  check(errs.length === 0, "no page errors" + (errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""));
  await browser.close();
  console.log(`${ok}/${ok + bad} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
