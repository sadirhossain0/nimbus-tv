/**
 * Recent searches: the last few searches someone opened a result from, newest first. Each profile
 * keeps its own list, on this device; kids profiles keep none.
 */
import { NS } from "@config";
import { create } from "zustand";

export const MAX_RECENT = 8;
const keyFor = (profile: string) => `${NS}-recent-searches-${profile}`;

function read(profile: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(profile)) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function write(profile: string, list: string[]) {
  try {
    if (list.length) localStorage.setItem(keyFor(profile), JSON.stringify(list));
    else localStorage.removeItem(keyFor(profile));
  } catch {
    /* storage full or blocked: the list just isn't kept */
  }
  useRecent.setState({ rev: useRecent.getState().rev + 1 });
}

/** Bumped on every change, so screens showing the list update. */
export const useRecent = create<{ rev: number }>(() => ({ rev: 0 }));

export const recentSearches = (profile: string) => read(profile);

/** Puts `query` first (once, whatever its capitals), keeping the newest {@link MAX_RECENT}. */
export function addRecent(list: string[], query: string): string[] {
  const q = query.trim().replace(/\s+/g, " ");
  if (q.length < 2) return list;
  return [q, ...list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX_RECENT);
}

export const rememberSearch = (profile: string, query: string) => {
  const list = read(profile);
  const next = addRecent(list, query);
  if (next !== list) write(profile, next);
};
export const forgetSearch = (profile: string, query: string) => write(profile, read(profile).filter((x) => x !== query));
export const clearSearches = (profile: string) => write(profile, []);
