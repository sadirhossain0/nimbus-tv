/**
 * Phone as a remote. With it switched on (Settings → Phone remote), the Android / Android TV app and
 * the desktop app serve a small remote page on the local network; a phone opens it from the QR code,
 * with no app and no sign-in. The page sends commands; they're turned into the same keys a TV remote
 * sends, so every screen already knows what to do with them. Typed text goes into the field that has
 * focus (or into Search). The page is told what's on screen: the screen, the field being typed in,
 * and what's playing.
 *
 * The browser and LG apps can't listen on the network, so there it isn't offered.
 */
import { create } from "zustand";
import { titlesNow } from "./data";
import { episodeLabel, findVideo } from "./model";
import { current, go, section, type Route } from "./nav";

/** What the app shell provides: NimbusDesktop.remote (desktop) or NimbusRemote (Android). */
type Host = {
  start(token: string, port: number): Promise<{ port?: number; urls?: string[]; error?: string }>;
  stop(): unknown;
  state(json: string): void;
  onCommand(cb: (json: string) => void): void;
  onClients(cb: (n: number) => void): void;
};

let hostCache: Host | null | undefined;
function host(): Host | null {
  if (hostCache !== undefined) return hostCache;
  const w = window as any;
  if (w.NimbusDesktop?.remote) return (hostCache = w.NimbusDesktop.remote as Host);
  const a = w.NimbusRemote;
  if (a && typeof a.start === "function") {
    return (hostCache = {
      start: async (token, port) => JSON.parse(String(a.start(token, port))),
      stop: () => a.stop(),
      state: (json) => a.state(json),
      onCommand: (cb) => (w.__nimbusRemote = cb),
      onClients: (cb) => (w.__nimbusRemoteClients = cb),
    });
  }
  return (hostCache = null);
}

/** Only where the app can serve the remote page (Android, Windows, Mac). */
export const remoteAvailable = () => !!host();

/** The port tried first; the address on the phone keeps working when the app gets it again. */
export const REMOTE_PORT = 8679;
const KEY = "nimbustv-remote";
/** A code no phone has used for this long is replaced, so an old photo of the QR code stops working. */
export const CODE_UNUSED_MS = 30 * 24 * 60 * 60 * 1000;
type Saved = { on: boolean; token: string; port: number; used: number };

function saved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "{}");
    return { on: !!s.on, token: typeof s.token === "string" ? s.token : "", port: Number(s.port) || REMOTE_PORT, used: Number(s.used) || 0 };
  } catch {
    return { on: false, token: "", port: REMOTE_PORT, used: 0 };
  }
}
function save(p: Partial<Saved>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...saved(), ...p }));
  } catch {
    /* private mode: on for this visit only */
  }
}

/** The pairing code: part of the address, so only a phone that scanned it gets in. */
function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Home networks first (192.168…, 10…, 172.16–31…); VPNs and others after. */
const rank = (u: string) => {
  const ip = /\/\/([\d.]+):/.exec(u)?.[1] || "";
  if (ip.startsWith("192.168.")) return 0;
  if (ip.startsWith("10.")) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
  return 3;
};

type RemoteState = { on: boolean; running: boolean; busy: boolean; urls: string[]; clients: number; error: string };
export const useRemote = create<RemoteState>(() => ({ on: saved().on, running: false, busy: false, urls: [], clients: 0, error: "" }));

async function start() {
  const h = host();
  if (!h) return;
  let { token, port, used } = saved();
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token) || (used && Date.now() - used > CODE_UNUSED_MS)) {
    token = newToken();
    save({ token, used: Date.now() });
  } else if (!used) save({ used: Date.now() }); // a code from before this was counted: from now

  useRemote.setState({ busy: true, error: "" });
  try {
    const r = await h.start(token, port);
    if (r.error || !r.port) throw new Error(r.error || "The remote couldn't start.");
    save({ port: r.port });
    useRemote.setState({ running: true, urls: [...(r.urls || [])].sort((a, b) => rank(a) - rank(b)), clients: 0 });
  } catch (e: any) {
    useRemote.setState({ running: false, urls: [], error: String(e?.message || e) });
  } finally {
    useRemote.setState({ busy: false });
  }
}

async function stop() {
  await host()?.stop();
  useRemote.setState({ running: false, urls: [], clients: 0 });
}

export async function setRemoteOn(on: boolean) {
  save({ on });
  useRemote.setState({ on, error: "" });
  if (on) await start();
  else await stop();
}

/** A new code: phones that scanned the old one can't steer the app any more. */
export async function newRemoteCode() {
  save({ token: newToken(), used: Date.now() });
  if (useRemote.getState().on) await start();
}

// ---- commands from the phone ------------------------------------------------------------

const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "MediaPlay", "MediaPause", "MediaFastForward", "MediaRewind"]);
const TEXT_TYPES = new Set(["text", "search", "tel", "email", "url", "password", "number", ""]);

const isField = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type));

function visible(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
}
/** The innermost open layer (dialog, menu, player): it's where a remote's keys go. */
function topLayer(): HTMLElement | null {
  const layers = Array.from(document.querySelectorAll<HTMLElement>("[data-nav-layer]")).filter(visible);
  return layers[layers.length - 1] || null;
}

/** Where a key goes: what has focus, or the open layer when focus is outside it. */
function keyTarget(): HTMLElement {
  const layer = topLayer();
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && (!layer || layer.contains(active))) return active;
  if (layer) {
    if (layer.tabIndex >= 0 || layer.hasAttribute("tabindex")) layer.focus({ preventScroll: true });
    return layer;
  }
  return document.body;
}

const CLICKABLE = "button, a[href], [role=button], [role=menuitem], [role=menuitemradio], [role=option], [role=tab], [role=switch], [data-nav]";

/** A key, as the TV's remote would send it. Events made by a page have no default action, so OK clicks. */
function press(key: string) {
  const el = keyTarget();
  const init = { key, code: key, bubbles: true, cancelable: true, composed: true };
  const down = new KeyboardEvent("keydown", init);
  el.dispatchEvent(down);
  el.dispatchEvent(new KeyboardEvent("keyup", init));
  if (key !== "Enter" || down.defaultPrevented || el === document.body) return;
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) el.click();
  else if (isField(el)) (el as HTMLInputElement).form?.requestSubmit?.();
  else if (el.matches(CLICKABLE)) el.click();
}

/** Puts text into a field the way typing would (React only notices it through the native setter). */
function typeInto(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const area = el instanceof HTMLTextAreaElement;
  const proto = area ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  // A one-line box would silently drop line breaks and run the lines together; keep them apart.
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, area ? text : text.replace(/\s*[\r\n]+\s*/g, " ").trim());
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Typing with no field focused searches: Search opens, and the text goes into its box. */
let searchText: string | null = null;
function typeSearch(text: string) {
  const waiting = searchText !== null;
  searchText = text;
  if (waiting) return;
  if (current().name !== "search") go({ name: "search" });
  const began = Date.now();
  const tick = () => {
    const el = document.activeElement;
    if (current().name === "search" && isField(el)) {
      typeInto(el, searchText!);
      searchText = null;
    } else if (Date.now() - began < 2000) setTimeout(tick, 50);
    else searchText = null;
  };
  setTimeout(tick, 50);
}

function onCommand(json: string) {
  let c: any;
  try {
    c = JSON.parse(json);
  } catch {
    return;
  }
  if (!c || typeof c !== "object") return;
  if (c.t === "key" && KEYS.has(c.k)) press(c.k);
  else if (c.t === "text" && typeof c.v === "string") {
    const text = c.v.slice(0, 500);
    const el = document.activeElement;
    if (searchText === null && isField(el)) typeInto(el, text);
    else typeSearch(text);
  } else if (c.t === "play") {
    const player = document.querySelector('[data-testid="player"]');
    if (player) press(player.querySelector('[aria-label="Pause"]') ? "MediaPause" : "MediaPlay");
  } else if (c.t === "home") section({ name: "home" });
  setTimeout(() => publish(), 80);
}

// ---- what's on screen, for the phone ------------------------------------------------------

let playing: { id: string; title: string; sub: string } | null = null;
function nowPlaying(r: Extract<Route, { name: "player" }>) {
  const id = `${r.titleId}|${r.key}`;
  if (playing?.id !== id) {
    const t = titlesNow().find((x) => x.id === r.titleId || x.legacyIds?.includes(r.titleId));
    const v = findVideo(t, r.key)?.main;
    playing = { id, title: t?.name || "", sub: v ? episodeLabel(v) : "" };
  }
  return playing;
}

function fieldLabel(el: HTMLInputElement | HTMLTextAreaElement) {
  return (el.getAttribute("aria-label") || el.placeholder || el.labels?.[0]?.textContent || "Text").trim().slice(0, 80);
}

function snapshot() {
  const r = current();
  const s: Record<string, unknown> = { v: 1, screen: r.name };
  const el = document.activeElement;
  if (isField(el)) {
    const secret = el instanceof HTMLInputElement && el.type === "password";
    const kind = secret ? "password" : el instanceof HTMLInputElement && (el.type === "tel" || el.type === "number" || el.inputMode === "numeric") ? "number" : "text";
    // A password never goes back to the phone; the phone keeps what was typed there.
    s.field = { label: fieldLabel(el), kind, value: secret ? "" : el.value.slice(0, 500) };
  }
  const player = document.querySelector('[data-testid="player"]');
  if (r.name === "player" && player) {
    const p = nowPlaying(r);
    s.player = { title: p.title, sub: p.sub, playing: !!player.querySelector('[aria-label="Pause"]') };
  }
  return s;
}

let last = "";
let timer: ReturnType<typeof setInterval> | undefined;
function publish(force = false) {
  const h = host();
  if (!h || !useRemote.getState().running) return;
  const json = JSON.stringify(snapshot());
  if (json === last && !force) return;
  last = json;
  h.state(json);
}

/** Starts the remote if it was left on; called once when the app starts. */
export function installPhoneRemote() {
  const h = host();
  if (!h) return;
  h.onCommand(onCommand);
  h.onClients((n) => {
    useRemote.setState({ clients: n });
    clearInterval(timer);
    if (n > 0) {
      save({ used: Date.now() });
      publish(true);
      // Only while a phone is connected: keeps it up to date (focus, typing, play/pause).
      timer = setInterval(() => publish(), 400);
    }
  });
  if (saved().on) void start();
}
