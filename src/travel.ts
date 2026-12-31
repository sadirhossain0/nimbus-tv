/**
 * A title's picture travels: from the card you pick to the poster on its page, and back into the card
 * when you leave. One picture is moved, scaled and cropped over the page (never laid out again), so
 * it's light enough for a TV; where either end can't be found, the screens just fade as they always did.
 */
import { type Box4, EASE_MOVE, EASE_OUT, FAST, MID, SLOW, boxOf, coverOf, still, whenDone } from "../nimbus/src/core/motion";
import { type Route, useNav } from "./nav";

type Flight = { id: string; from: Box4; radius: number; src: string; ratio: number; home?: Box4 };
let flight: Flight | null = null;
/** What was last pressed, with a finger, the mouse or the remote: only a picture you pressed travels. */
let pressed: Element | null = null;
/** The last card pressed, and where it was. */
let card: { id: string; box: Box4 } | null = null;
function press(el: Element | null | undefined) {
  pressed = el || null;
  const pic = pressed?.querySelector<HTMLElement>("[data-title]");
  if (pic) card = { id: pic.dataset.title!, box: boxOf(pic) };
}
/** Where each open title's picture left from, so it goes back into that same card (a title can be in several rows). */
const origins = new Map<string, Box4>();
let ghost: HTMLElement | null = null;

const POSTER = "[data-testid=title-poster]";
const inView = (r: DOMRect) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
const pic = (box: Element | null) => {
  const i = box?.querySelector("img");
  return i && i.complete && i.naturalWidth ? i : null;
};
// Old TV browsers draw a moving crop slowly: they keep the plain fade. (This came with Chromium 86.)
const able = () => !still() && typeof document.body.replaceChildren === "function" && typeof document.body.animate === "function";

const shownFor = (id: string) => [...document.querySelectorAll<HTMLElement>("[data-title]")].filter((e) => e.dataset.title === id && inView(e.getBoundingClientRect()));

/** The picture that was pressed: the card's own, or the one on the sheet its button is in. */
function sourceOf(id: string): HTMLElement | null {
  const all = shownFor(id);
  return all.find((e) => e.closest("[role=dialog]")) || all.find((e) => pressed?.contains(e)) || null;
}

/** The card it left from: the nearest one to that place. */
function returnTo(id: string, o: Box4): HTMLElement | null {
  const far = (e: Element) => { const r = e.getBoundingClientRect(); return Math.hypot(r.left - o.x, r.top - o.y); };
  return shownFor(id).sort((a, b) => far(a) - far(b))[0] || null;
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
  const origin = origins.get(id);
  if (home) origins.delete(id);
  if (home && !origin) return;
  const box = forward ? sourceOf(id) : document.querySelector<HTMLElement>(POSTER);
  const img = pic(box);
  if (!box || !img || !inView(box.getBoundingClientRect())) return;
  flight = { id, from: boxOf(box), radius: parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0, src: img.currentSrc || img.src, ratio: img.naturalWidth / img.naturalHeight, home: home ? origin : undefined };
  // From the sheet on a phone, it goes back into the card the sheet was opened from.
  if (forward) origins.set(id, card?.id === id ? card.box : flight.from);
  // The sheet it leaves from slides away without it.
  if (forward && box.closest("[role=dialog]")) {
    img.style.visibility = "hidden";
    setTimeout(() => { img.style.visibility = ""; }, 500);
  }
}

export function installTravel() {
  window.addEventListener("pointerdown", (e) => { press((e.target as Element | null)?.closest?.("button, a")); }, { capture: true, passive: true });
  window.addEventListener("keydown", () => press(document.activeElement), { capture: true, passive: true });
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
    const box = f.home ? returnTo(f.id, f.home) : document.querySelector<HTMLElement>(POSTER);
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
  const ms = f.home ? MID : SLOW;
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
    whenDone(g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FAST, fill: "forwards" }), FAST, () => { g.remove(); if (ghost === g) ghost = null; });
  });
}

/** A screen just opened: its rows come up one after another (not when going back: that's as you left it). */
export function rowsIn(main: HTMLElement) {
  if (still() || !main.animate) return;
  const parts = [...main.querySelectorAll<HTMLElement>("[data-row], [data-arrives]")].filter((e) => !e.parentElement?.closest("[data-row], [data-arrives]") && e.getBoundingClientRect().top < innerHeight).slice(0, 6);
  parts.forEach((e, i) => e.animate?.([{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }], { duration: SLOW, delay: 30 + i * 45, easing: EASE_OUT, fill: "backwards" }));
}
