/**
 * What other devices did shows here without reopening the app: where you got to in a video, watched
 * marks, new uploads. The library is read again from Telegram when the app comes back to the front
 * (switching back to the window, or reopening the app on a phone or TV), at most once a minute, and
 * every 10 minutes while it's on screen and someone has used it in the last half hour (a TV left on
 * all night isn't read all night). Not while a video plays: the player needs the connection. A read
 * that failed (the first one included) is tried again a minute later.
 */
import { sync, useLibrary } from "@core/library";
import { current } from "./nav";

const BACK_GAP = 60_000;
const IDLE_EVERY = 10 * 60_000;
const IDLE_INPUT = 30 * 60_000;
let lastTry = 0;
let lastInput = Date.now();

function refresh(gap: number, idle = false) {
  const s = useLibrary.getState();
  if (!s.backend || s.offline || s.syncing) return;
  if (document.visibilityState !== "visible" || current().name === "player") return;
  if (idle && Date.now() - lastInput > IDLE_INPUT) return;
  const failed = !s.lastSync || lastTry > s.lastSync;
  if (Date.now() - Math.max(s.lastSync, lastTry) < (failed ? BACK_GAP : gap)) return;
  lastTry = Date.now();
  sync();
}

for (const ev of ["keydown", "pointerdown", "wheel", "touchstart"]) window.addEventListener(ev, () => (lastInput = Date.now()), { capture: true, passive: true });
document.addEventListener("visibilitychange", () => refresh(BACK_GAP));
window.addEventListener("focus", () => refresh(BACK_GAP));
setInterval(() => refresh(IDLE_EVERY, true), 60_000);
