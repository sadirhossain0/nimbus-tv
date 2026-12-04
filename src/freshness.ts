/**
 * What other devices did shows here without reopening the app: where you got to in a video, watched
 * marks, new uploads. The library is read again from Telegram when the app comes back to the front
 * (switching back to the window, or reopening the app on a phone or TV), at most once a minute, and
 * every 10 minutes while it's on screen. Not while a video plays: the player needs the connection.
 */
import { sync, useLibrary } from "@core/library";
import { current } from "./nav";

const BACK_GAP = 60_000;
const IDLE_EVERY = 10 * 60_000;

function refresh(gap: number) {
  const s = useLibrary.getState();
  if (!s.backend || s.offline || s.syncing || !s.lastSync) return;
  if (document.visibilityState !== "visible" || current().name === "player") return;
  if (Date.now() - s.lastSync < gap) return;
  sync();
}

document.addEventListener("visibilitychange", () => refresh(BACK_GAP));
window.addEventListener("focus", () => refresh(BACK_GAP));
setInterval(() => refresh(IDLE_EVERY), 60_000);
