/**
 * Android TV home screen: the "Play next" row (Watch Next) shows what you're in the middle of and
 * the next episode of shows you're watching, with the poster and how far you got. Choosing one opens
 * Nimbus TV and plays it. The app side is WatchNext.java; this keeps its list in step with
 * Continue watching (for whoever is watching now).
 */
import { hiddenNow, isHidden, useContinueHidden } from "./continueHidden";
import { useEffect } from "react";
import { go } from "./nav";
import { searchFor } from "./voice";
import { continueWatching, nextUp, type Title } from "./model";
import { img, useTmdb } from "./tmdb";

interface NativeWatchNext {
  watchNext?(json: string): void;
}
const nat = (): NativeWatchNext | undefined => (window as any).NimbusPlayer;

export interface Entry {
  /** The title's id; opening it plays where you left off. */
  id: string;
  type: "movie" | "episode";
  /** continue: in the middle of it · next: the next episode. */
  next: boolean;
  title: string;
  episodeTitle?: string;
  season?: number;
  episode?: number;
  poster?: string;
  /** Wide picture for an episode (the show's backdrop). */
  wide?: boolean;
  position: number;
  duration: number;
  engaged: number;
}

const MAX = 12;

export function entries(titles: Title[], info: (t: Title) => { poster?: string; backdrop?: string } | undefined): Entry[] {
  const h = hiddenNow();
  return continueWatching(titles, (t) => isHidden(h, t)).slice(0, MAX).map(({ title: t, up }) => {
    const i = info(t);
    const show = t.kind === "show";
    const p = up.how === "resume" ? up.video.progress : undefined;
    const backdrop = show ? img(i?.backdrop, "w780") : undefined;
    return {
      id: t.id,
      type: show ? "episode" : "movie",
      next: up.how === "next",
      title: t.name,
      episodeTitle: show ? up.video.name : undefined,
      season: show ? up.video.season ?? 1 : undefined,
      episode: show ? up.video.episode : undefined,
      poster: backdrop || img(i?.poster, "w500"),
      wide: !!backdrop,
      position: p ? Math.round(p.t * 1000) : 0,
      duration: p ? Math.round(p.d * 1000) : 0,
      engaged: t.lastWatched,
    };
  });
}

let sent = "";
/** Keep the TV's Play next row in step (Android TV app only; a no-op elsewhere). */
export function useWatchNext(titles: Title[]) {
  const version = useTmdb((s) => s.version);
  const hiddenRev = useContinueHidden((s) => s.rev);
  useEffect(() => {
    const n = nat();
    if (!n?.watchNext) return;
    const st = useTmdb.getState();
    const json = JSON.stringify(entries(titles, (t) => {
      const m = st.matches[t.id];
      return m ? st.info[`${m.type}:${m.id}`] : undefined;
    }));
    if (json === sent) return;
    sent = json;
    // Off the main path: the TV's content provider can take a moment.
    setTimeout(() => n.watchNext!(json), 0);
  }, [titles, version, hiddenRev]);
}

let pending = "";
/**
 * Opened from the Play next row: play that title where it was left. The library may still be
 * loading, so it's tried again as titles arrive.
 */
export function openFromHome(titles: Title[]) {
  const taken: string = (window as any).NimbusAndroid?.takeOpen?.() || "";
  if (taken) pending = taken;
  // "Search for … on Nimbus TV" from the Assistant or another app (see SearchEntry).
  if (pending.startsWith("search:")) {
    const q = pending.slice(7);
    pending = "";
    if (q) searchFor(q);
    else go({ name: "search" });
    return;
  }
  if (!pending.startsWith("play:")) return;
  const id = pending.slice(5);
  const t = titles.find((x) => x.id === id || x.legacyIds?.includes(id));
  if (!t) return;
  pending = "";
  const up = nextUp(t);
  go({ name: "player", titleId: t.id, key: up.video.file.key, fromStart: up.how === "done" });
}
