/**
 * Channels: a few shows that play non-stop, one random episode after another. Each profile makes
 * its own, on this device. What a channel plays isn't saved as watched and doesn't move your place
 * in a show, so Continue watching stays as you left it.
 */
import { NS } from "@config";
import { create } from "zustand";
import type { Title, Video } from "./model";
import { keyOf, listHash } from "./mylist";

export interface Channel {
  id: string;
  name: string;
  /** Its shows (showKey). */
  shows: string[];
  /** Episodes it has played (epKey), the latest last, so it doesn't repeat itself. */
  seen: string[];
}

const MAX_SEEN = 1000;
const keyFor = (profile: string) => `${NS}-channels-${profile}`;
export const showKey = (t: Title) => listHash(keyOf(t));
const epKey = (v: Video) => listHash(v.ref);

/** Bumped on every change, so screens listing channels update. */
export const useChannelsRev = create<{ rev: number }>(() => ({ rev: 0 }));

export function channelsOf(profile: string): Channel[] {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(profile)) || "[]");
    return Array.isArray(v) ? v.filter((c) => c && typeof c.id === "string" && Array.isArray(c.shows) && Array.isArray(c.seen)) : [];
  } catch {
    return [];
  }
}

function write(profile: string, list: Channel[]) {
  try {
    if (list.length) localStorage.setItem(keyFor(profile), JSON.stringify(list));
    else localStorage.removeItem(keyFor(profile));
  } catch {
    /* storage full or blocked: it just isn't kept */
  }
  useChannelsRev.setState((s) => ({ rev: s.rev + 1 }));
}

/** Adds a channel, or changes the one with this id. */
export function saveChannel(profile: string, c: { id?: string; name: string; shows: string[] }) {
  const list = channelsOf(profile);
  const old = list.find((x) => x.id === c.id);
  if (old) Object.assign(old, { name: c.name, shows: c.shows });
  else list.push({ id: Date.now().toString(36), name: c.name, shows: c.shows, seen: [] });
  write(profile, list);
}
export const removeChannel = (profile: string, id: string) => write(profile, channelsOf(profile).filter((c) => c.id !== id));

/** The channel is playing this episode. */
export function notePlayed(profile: string, id: string, v: Video) {
  const list = channelsOf(profile);
  const c = list.find((x) => x.id === id);
  if (!c) return;
  const k = epKey(v);
  c.seen = [...c.seen.filter((x) => x !== k), k].slice(-MAX_SEEN);
  write(profile, list);
}

/** A channel's shows that are in the library, A–Z. */
export function showsOf(c: Channel, titles: Title[]): Title[] {
  const want = new Set(c.shows);
  return titles.filter((t) => t.kind === "show" && want.has(showKey(t))).sort((a, b) => a.name.localeCompare(b.name));
}

export interface Pick { t: Title; v: Video }

/**
 * What a channel plays next: a random show (another one than last time, when it can), then a random
 * episode of it that hasn't been on. Picking the show first keeps a long show from taking over.
 * A show that has been on from start to end goes round again, longest ago first.
 */
export function pickNext(c: Channel, titles: Title[], now?: { t: Title; v: Video }, canPlay: (v: Video) => boolean = () => true, rnd = Math.random): Pick | undefined {
  const any = <T>(xs: T[]) => xs[Math.min(xs.length - 1, Math.floor(rnd() * xs.length))];
  const pools = showsOf(c, titles)
    .map((t) => ({ t, eps: t.videos.filter((v) => v.ref !== now?.v.ref && !v.file.missing.length && canPlay(v)) }))
    .filter((p) => p.eps.length);
  if (!pools.length) return undefined;
  const others = pools.filter((p) => p.t.id !== now?.t.id);
  const { t, eps } = any(others.length ? others : pools);
  const at = new Map(c.seen.map((k, i) => [k, i]));
  const fresh = eps.filter((v) => !at.has(epKey(v)));
  if (fresh.length) return { t, v: any(fresh) };
  const oldest = [...eps].sort((a, b) => at.get(epKey(a))! - at.get(epKey(b))!);
  return { t, v: any(oldest.slice(0, Math.ceil(oldest.length / 2))) };
}

/** "Harbor Lights, Low Tide & 2 more" */
export function autoName(shows: Title[]): string {
  const names = shows.map((t) => t.name);
  return names.length < 3 ? names.join(" & ") : `${names[0]}, ${names[1]} & ${names.length - 2} more`;
}
