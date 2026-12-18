/**
 * Remote-control navigation: arrow keys move focus to the nearest focusable element in that
 * direction (Android TV D-pad, keyboards). Enter activates it like a click.
 * Elements opt in with data-nav; data-nav-autofocus marks where focus starts on a screen.
 * An area can say where an arrow should go first: data-nav-right="[data-testid=lib-poster]" (also
 * -left, -up, -down) on it or on any element around it. With a "!" in front ("![data-testid=x]"),
 * the arrow only goes there, and does nothing when there's nothing more in that direction.
 */
import { isBackKey, keyOf } from "./remote";
const SELECTOR = "[data-nav]:not([disabled])";

function visible(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  const style = getComputedStyle(el);
  return style.visibility !== "hidden" && style.display !== "none";
}

/** The innermost open layer (dialog/menu/player) gets the keys; everything behind it is ignored. */
function scope(): ParentNode {
  const layers = Array.from(document.querySelectorAll<HTMLElement>("[data-nav-layer]")).filter(visible);
  return layers[layers.length - 1] || document;
}

function candidates() {
  return Array.from(scope().querySelectorAll<HTMLElement>(SELECTOR)).filter(visible);
}

type Dir = "up" | "down" | "left" | "right";

function best(from: DOMRect, dir: Dir, list: HTMLElement[], self: Element | null) {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let pick: HTMLElement | null = null;
  let score = Infinity;
  for (const el of list) {
    if (el === self) continue;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    let main: number, cross: number;
    if (dir === "left") { if (r.right > from.left + 2) continue; main = from.left - r.right; cross = Math.abs(y - cy); }
    else if (dir === "right") { if (r.left < from.right - 2) continue; main = r.left - from.right; cross = Math.abs(y - cy); }
    else if (dir === "up") { if (r.bottom > from.top + 2) continue; main = from.top - r.bottom; cross = Math.abs(x - cx); }
    else { if (r.top < from.bottom - 2) continue; main = r.top - from.bottom; cross = Math.abs(x - cx); }
    // Rows: stay in the same row when moving sideways; prefer aligned items when moving up/down.
    const s = main + cross * (dir === "left" || dir === "right" ? 4 : 1.2);
    if (s < score) { score = s; pick = el; }
  }
  return pick;
}

export function focusEl(el: HTMLElement | null) {
  if (!el) return;
  el.focus({ preventScroll: true });
  // The top bar stays put while the page scrolls; going up to it brings the page back to the top.
  if (el.closest("[data-testid=top-bar]")) {
    window.scrollTo({ top: 0, behavior: scrollY > innerHeight ? "auto" : "smooth" });
    return;
  }
  // Held-down arrows restart the smooth scroll on every press and it falls behind; once the
  // focused item is off screen, jump to it instead.
  const at = el.getBoundingClientRect();
  const behavior: ScrollBehavior = at.bottom < 0 || at.top > innerHeight ? "auto" : "smooth";
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior });
  // Keep rows aligned the way TV apps do: the focused row slides into view with some context.
  const row = el.closest<HTMLElement>("[data-row]");
  if (row) {
    const r = row.getBoundingClientRect();
    if (r.top < 70 || r.bottom > innerHeight - 20) row.scrollIntoView({ block: "center", behavior });
  }
}

export function focusFirst() {
  const list = candidates();
  focusEl(list.find((e) => e.hasAttribute("data-nav-autofocus")) || list[0] || null);
}

const KEYS: Record<string, Dir> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

function atEnd(el: HTMLElement, dir: "left" | "right") {
  if (!(el instanceof HTMLInputElement) || el.selectionStart === null) return false; // textareas: keep the arrows
  if (el.selectionStart !== el.selectionEnd) return false;
  return dir === "left" ? el.selectionStart === 0 : el.selectionEnd === el.value.length;
}

function sameRow(a: DOMRect, b: DOMRect) {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlap > Math.min(a.height, b.height) / 2;
}

export function installSpatialNav(onBack: () => void) {
  document.addEventListener(
    "keydown",
    (e) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      const key = keyOf(e);
      if (isBackKey(key) || (key === "Backspace" && !typing)) {
        if (document.querySelector("[data-nav-layer]")) return; // open layers handle their own Back
        e.preventDefault();
        onBack();
        return;
      }
      const dir = KEYS[key];
      if (!dir) return;
      // In a text box Left/Right move the cursor, until it's at that end of the text: then they leave
      // the box (so the remote can reach a button beside it, like Search's mic).
      const sideways = typing && (dir === "left" || dir === "right");
      if (sideways && !atEnd(t, dir)) return;
      if (t?.closest?.("[data-nav-keys]")) return; // the player handles its own arrows
      const list = candidates();
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || !list.includes(active)) {
        e.preventDefault();
        focusFirst();
        return;
      }
      const raw = active.closest<HTMLElement>(`[data-nav-${dir}]`)?.getAttribute(`data-nav-${dir}`);
      // "!selector": only there (the end of a menu stays put instead of jumping out of it).
      const only = !!raw?.startsWith("!");
      const hint = only ? raw!.slice(1) : raw;
      const preferred = hint ? list.filter((el) => el.matches(hint)) : [];
      const inside = (preferred.length ? best(active.getBoundingClientRect(), dir, preferred, active) : null);
      if (only && !inside) {
        e.preventDefault();
        return;
      }
      const next = inside || best(active.getBoundingClientRect(), dir, list, active);
      // Out of a text box sideways: only to something on the same row (a button beside it), never a jump.
      if (next && sideways && !sameRow(active.getBoundingClientRect(), next.getBoundingClientRect())) return;
      if (next) {
        e.preventDefault();
        focusEl(next);
      }
    },
    true,
  );
}
