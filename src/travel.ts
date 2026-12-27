/**
 * A title's picture travels: from the card you pick to the poster on its page, and back into the card
 * when you leave. One picture is moved, scaled and cropped over the page (never laid out again), so
 * it's light enough for a TV; where either end can't be found, the screens just fade as they always did.
 */
import { type Box4, EASE_MOVE, EASE_OUT, boxOf, coverOf, still, whenDone } from "../nimbus/src/core/motion";
import { type Route, useNav } from "./nav";

type Flight = { id: string; from: Box4; radius: number; src: string; ratio: number; home: boolean };
let flight: Flight | null = null;
/** Where the last press was: the same title can be in several rows, and it leaves from the one pressed. */
let tapped = { x: 0, y: 0 };
let ghost: HTMLElement | null = null;

const POSTER = "[data-testid=title-poster]";
const inView = (r: DOMRect) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
const pic = (box: Element | null) => {
  const i = box?.querySelector("img");
  return i && i.complete && i.naturalWidth ? i : null;
};
// Old TV browsers draw a moving crop slowly: they keep the plain fade. (This came with Chromium 86.)
const able = () => !still() && typeof document.body.replaceChildren === "function" && typeof document.body.animate === "function";

/** The picture of a title that's in view: in the sheet over the page, the focused card, else the nearest to the last press. */
function cardOf(id: string): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>("[data-title]")].filter((e) => e.dataset.title === id && inView(e.getBoundingClientRect()));
  const far = (e: Element) => { const r = e.getBoundingClientRect(); return Math.hypot(r.left + r.width / 2 - tapped.x, r.top + r.height / 2 - tapped.y); };
  return all.find((e) => e.closest("[role=dialog]")) || all.find((e) => e.closest(":focus")) || all.sort((a, b) => far(a) - far(b))[0] || null;
}

const top = (s: Route[]) => s[s.length - 1];

/** Called as the screen is about to change, while the old one is still there. */
function leave(now: Route[], was: Route[]) {
  flight = null;
  const a = top(was), b = top(now);
  const forward = b.name === "title" && a.name !== "player" && now.length > was.length;
  const home = a.name === "title" && b.name !== "player" && now.length < was.length;
  if ((!forward && !home) || !able()) return;
  const id = forward ? (b as { id: string }).id : (a as { id: string }).id;
  const box = forward ? cardOf(id) : document.querySelector<HTMLElement>(POSTER);
  const img = pic(box);
  if (!box || !img || !inView(box.getBoundingClientRect())) return;
  flight = { id, from: boxOf(box), radius: parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0, src: img.currentSrc || img.src, ratio: img.naturalWidth / img.naturalHeight, home };
  // The sheet it leaves from slides away without it.
  if (forward && box.closest("[role=dialog]")) {
    img.style.visibility = "hidden";
    setTimeout(() => { img.style.visibility = ""; }, 500);
  }
}

export function installTravel() {
  window.addEventListener("pointerdown", (e) => { tapped = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true });
  useNav.subscribe((s, p) => { if (s.stack !== p.stack) leave(s.stack, p.stack); });
}

/** Called once the new screen is there and scrolled to its place. */
export function arrive() {
  ghost?.remove();
  ghost = null;
  const f = flight;
  flight = null;
  if (!f) return;
  let tries = 0;
  const look = () => {
    const box = f.home ? cardOf(f.id) : document.querySelector<HTMLElement>(POSTER);
    if (box && inView(box.getBoundingClientRect())) return fly(f, box);
    // Long lists draw their rows a moment later.
    if (++tries < 4) requestAnimationFrame(look);
  };
  look();
}

function fly(f: Flight, box: HTMLElement) {
  const to = boxOf(box), radius = parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0;
  // The picture as large as it has to be to fill both ends.
  const h = Math.max(to.h, to.w / f.ratio), full = { x: to.x + (to.w - h * f.ratio) / 2, y: to.y + (to.h - h) / 2, w: h * f.ratio, h };
  const a = coverOf(full, f.from, f.radius), b = coverOf(full, to, radius);
  const g = document.createElement("div");
  g.className = "tv-ghost";
  Object.assign(g.style, { left: `${full.x}px`, top: `${full.y}px`, width: `${full.w}px`, height: `${full.h}px`, transform: b.transform, clipPath: b.clipPath });
  const first = new Image();
  first.src = f.src;
  g.append(first);
  // The other end's own picture comes up over it on the way.
  const src = box.querySelector("img")?.src;
  const ms = f.home ? 300 : 380;
  if (src && src !== f.src) {
    const next = new Image();
    next.src = src;
    Object.assign(next.style, { left: `${to.x - full.x}px`, top: `${to.y - full.y}px`, width: `${to.w}px`, height: `${to.h}px` });
    g.append(next);
    next.animate([{ opacity: 0 }, { opacity: 0, offset: 0.15 }, { opacity: 1, offset: 0.75 }, { opacity: 1 }], { duration: ms });
  }
  document.body.append(g);
  ghost = g;
  box.style.visibility = "hidden";
  const move = g.animate([a, b], { duration: ms, easing: f.home ? EASE_MOVE : EASE_OUT });
  whenDone(move, ms, () => {
    box.style.visibility = "";
    whenDone(g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, fill: "forwards" }), 90, () => { g.remove(); if (ghost === g) ghost = null; });
  });
}

/** A screen just opened: its rows come up one after another (not when going back: that's as you left it). */
export function rowsIn(main: HTMLElement) {
  if (still() || !main.animate) return;
  const parts = [...main.querySelectorAll<HTMLElement>("[data-row], [data-arrives]")].filter((e) => !e.parentElement?.closest("[data-row], [data-arrives]") && e.getBoundingClientRect().top < innerHeight).slice(0, 6);
  parts.forEach((e, i) => e.animate?.([{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: 30 + i * 45, easing: EASE_OUT, fill: "backwards" }));
}
