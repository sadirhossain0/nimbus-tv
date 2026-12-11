/**
 * Voice search. Android TV / Android: the system's "Listening…" screen through the app
 * (NimbusPlayer.voiceSearch, answered with a `nimbus-voice` event). Chrome on a computer: the
 * browser's speech recognition. Elsewhere (the desktop apps, LG, Firefox) there's no mic button.
 */
import { create } from "zustand";
import { current, go } from "./nav";
import { isWebOS } from "./remote";

const np = () => (window as any).NimbusPlayer;
const WebSpeech = (): any => (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
// Electron has the API but no speech service behind it, so it would only ever fail.
const desktopApp = () => !!(window as any).NimbusDesktop;

export function voiceAvailable(): boolean {
  // Inside the Android app only its own recognizer counts (an older app without one: no button).
  if (np()) {
    try {
      return !!np().voiceAvailable?.();
    } catch {
      return false;
    }
  }
  return !!WebSpeech() && !desktopApp() && !isWebOS;
}

export type VoiceState = "idle" | "listening" | "error";
export const useVoice = create<{ state: VoiceState; message: string }>(() => ({ state: "idle", message: "" }));

const MESSAGES: Record<string, string> = {
  nothing: "Didn't catch that. Try again.",
  "no-speech": "Didn't hear anything. Try again.",
  "not-allowed": "The microphone isn't allowed for this page.",
  "audio-capture": "No microphone found.",
  network: "Voice search needs an internet connection.",
  unavailable: "Voice search isn't available on this device.",
};

/** Text for Search's box: set here, taken by the Search screen. `n` changes every time. */
export const useSpoken = create<{ text: string; n: number }>(() => ({ text: "", n: 0 }));

/** Opens Search with this text in the box. */
export function searchFor(text: string) {
  const t = text.replace(/\s+/g, " ").trim().slice(0, 200);
  if (current().name !== "search") go({ name: "search" });
  useSpoken.setState((s) => ({ text: t, n: s.n + 1 }));
}

function done(text: string | undefined, error: string | undefined) {
  if (text) {
    useVoice.setState({ state: "idle", message: "" });
    searchFor(text);
  } else if (!error || error === "cancelled" || error === "aborted") {
    useVoice.setState({ state: "idle", message: "" });
  } else {
    useVoice.setState({ state: "error", message: MESSAGES[error] || "Voice search didn't work. Try again." });
  }
}

let web: any = null;
let nativeWaiting = false;
let nativeTimer: ReturnType<typeof setTimeout> | undefined;

addEventListener("nimbus-voice", (e) => {
  nativeWaiting = false;
  clearTimeout(nativeTimer);
  const d = (e as CustomEvent).detail || {};
  done(typeof d.text === "string" ? d.text : undefined, d.error);
});

/** Listen once; what's said goes into Search. Pressing it while listening stops. */
export function listen() {
  if (useVoice.getState().state === "listening") {
    web?.abort?.();
    return;
  }
  if (np()) {
    if (!np().voiceSearch || nativeWaiting) return;
    nativeWaiting = true;
    // If the answer never comes (the app was restarted under it), don't block the next press.
    nativeTimer = setTimeout(() => (nativeWaiting = false), 60_000);
    // The system screen has its own "listening" look; the button just waits for the answer.
    useVoice.setState({ state: "idle", message: "" });
    np().voiceSearch();
    return;
  }
  const R = WebSpeech();
  if (!R || desktopApp() || isWebOS) return done(undefined, "unavailable");
  const r = new R();
  web = r;
  r.lang = navigator.language || "en-US";
  r.interimResults = false;
  r.maxAlternatives = 1;
  let said = "";
  let failed: string | undefined;
  r.onresult = (ev: any) => (said = ev.results?.[0]?.[0]?.transcript || "");
  r.onerror = (ev: any) => (failed = ev.error);
  // Some browsers never end on their own if nothing is said.
  const cap = setTimeout(() => r.abort?.(), 15_000);
  r.onend = () => {
    clearTimeout(cap);
    web = null;
    done(said.trim() || undefined, said.trim() ? undefined : failed || "nothing");
  };
  useVoice.setState({ state: "listening", message: "" });
  try {
    r.start();
  } catch {
    web = null;
    done(undefined, "unavailable");
  }
}

/**
 * The remote's search key (where the system lets the app have it): opens Search and listens.
 * The page sees it as "BrowserSearch"; when it doesn't, the Android app passes it on as
 * `nimbus-search-key` instead of opening the system's search.
 */
export function installVoiceKey() {
  const searchKey = () => {
    if (current().name !== "search") go({ name: "search" });
    if (voiceAvailable() && useVoice.getState().state !== "listening") listen();
  };
  addEventListener("keydown", (e) => {
    if (e.key !== "BrowserSearch" || e.defaultPrevented) return;
    e.preventDefault();
    if (!e.repeat) searchKey(); // held down: once
  });
  addEventListener("keyup", (e) => {
    if (e.key === "BrowserSearch") e.preventDefault();
  });
  addEventListener("nimbus-search-key", searchKey);
}
