/**
 * TV remotes: Android TV sends standard keys; LG webOS sends its own key codes (Back = 461, and the
 * play/pause/stop/fast-forward/rewind buttons). Everything is turned into the standard names.
 */

const WEBOS_KEYS: Record<number, string> = {
  461: "GoBack",
  415: "MediaPlay",
  19: "MediaPause",
  413: "MediaStop",
  417: "MediaFastForward",
  412: "MediaRewind",
};

/** Running as the LG webOS app (the package opens this site with ?webos=1). */
export const isWebOS = (() => {
  try {
    if (new URLSearchParams(location.search).has("webos")) sessionStorage.setItem("nimbustv-webos", "1");
    return sessionStorage.getItem("nimbustv-webos") === "1" || /Web0S|webOS/i.test(navigator.userAgent);
  } catch {
    return /Web0S|webOS/i.test(navigator.userAgent);
  }
})();

/** The key's standard name, also for webOS remote buttons. */
export function keyOf(e: { key: string; keyCode?: number }): string {
  return (e.keyCode !== undefined && WEBOS_KEYS[e.keyCode]) || e.key;
}

export const isBackKey = (k: string) => k === "Escape" || k === "GoBack" || k === "BrowserBack";

/** Back on the first screen: leave the app where the TV expects it (webOS goes to the TV's home). */
export function leaveApp() {
  const w = window as any;
  if (!isWebOS) return;
  if (w.webOS?.platformBack) w.webOS.platformBack();
  else if (w.PalmSystem?.platformBack) w.PalmSystem.platformBack();
  else window.close();
}
