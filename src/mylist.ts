/**
 * My List: titles each profile keeps to watch later, on every device. Each profile's list is a small
 * message in your Telegram storage (like the profiles list). A title is kept as a short hash of
 * something that stays the same when it's renamed or filed elsewhere (a movie's file, a show's
 * name), so up to 300 titles fit in one message.
 */
import { META_TAG } from "@config";
import { replaceItems, requireOnline, useLibrary } from "@core/library";
import type { FileMeta, RawItem } from "@core/types";
import { useMemo } from "react";
import { allVideos, norm, type Title } from "./model";
import { activeId, useProfiles } from "./profiles";

export const MAX_MYLIST = 300;

/** 8 base-36 characters (cyrb53, cut to ~41 bits): plenty to tell a library's titles apart. */
export function listHash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).padStart(11, "0").slice(-8);
}

/** Everything a title may be known by in a list: every copy's file (movies), the name (shows). */
export function keysOf(t: Title): string[] {
  if (t.kind === "show") return [`s:${norm(t.name)}`];
  return [...new Set(allVideos(t).flatMap((v) => [`r:${v.ref}`, `r:${v.file.key}`]))];
}

/** The key a title is added under: its oldest copy, which every device agrees on. */
export function keyOf(t: Title): string {
  if (t.kind === "show") return `s:${norm(t.name)}`;
  const old = allVideos(t).reduce((a, b) => (b.file.date < a.file.date || (b.file.date === a.file.date && b.file.key < a.file.key) ? b : a));
  return `r:${old.ref}`;
}

/** A profile's newest list (an older one left behind by an interrupted change is ignored). */
function stored(items: RawItem[], profile: string) {
  const all = items.filter((i) => i.folderMarker && i.src === "main" && i.meta?.k === "mylist" && i.meta.pi === profile && Array.isArray(i.meta.ml));
  all.sort((a, b) => (b.meta!.at || 0) - (a.meta!.at || 0) || b.id - a.id);
  return { current: all[0] as RawItem | undefined, all };
}

/** The watching profile's list, as hashes, newest first. */
export function useMyListHashes(): string[] {
  const items = useLibrary((s) => s.items);
  const profile = useProfiles((s) => s.active);
  return useMemo(() => [...(stored(items, profile).current?.meta?.ml || [])].reverse(), [items, profile]);
}

/** Titles on the watching profile's list, the last added first (from the titles given, so a kids profile's filter applies). */
export function useMyList(titles: Title[]): Title[] {
  const hashes = useMyListHashes();
  return useMemo(() => {
    if (!hashes.length) return [];
    const order = new Map(hashes.map((h, i) => [h, i]));
    const at = (t: Title) => Math.min(...keysOf(t).map((k) => order.get(listHash(k)) ?? Infinity));
    return titles.map((t) => [t, at(t)] as const).filter(([, i]) => i < Infinity).sort((a, b) => a[1] - b[1]).map(([t]) => t);
  }, [hashes, titles]);
}

export function useOnMyList(t: Title | undefined): boolean {
  const hashes = useMyListHashes();
  return useMemo(() => {
    if (!t || !hashes.length) return false;
    const set = new Set(hashes);
    return keysOf(t).some((k) => set.has(listHash(k)));
  }, [hashes, t]);
}

/** One change at a time, each starting from the list the last one saved. */
let chain: Promise<unknown> = Promise.resolve();

/** Put a title on the watching profile's list, or take it off. */
export function setOnMyList(t: Title, on: boolean): Promise<void> {
  const profile = activeId();
  const run = () => save(t, on, profile);
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

async function save(t: Title, on: boolean, profile: string) {
  requireOnline();
  const { backend, items } = useLibrary.getState();
  if (!backend) throw new Error("Sign in first.");
  const { current, all } = stored(items, profile);
  const drop = new Set(keysOf(t).map(listHash));
  const list = (current?.meta?.ml || []).filter((h) => !drop.has(h));
  if (on) list.push(listHash(keyOf(t)));
  if (list.length > MAX_MYLIST) throw new Error(`My List keeps up to ${MAX_MYLIST} titles. Take a few off first.`);
  if (!list.length) {
    // Nothing left: no message to keep.
    if (all.length) await backend.remove(all);
    replaceItems([], all);
    return;
  }
  const meta: FileMeta = { v: 1, k: "mylist", p: "/", pi: profile, ml: list, at: Date.now() };
  if (META_TAG.length + JSON.stringify(meta).length > 3900) throw new Error("My List is full. Take a few titles off first.");
  const item = await backend.addMarker(meta);
  // An old list that fails to delete is harmless: the newest one wins.
  if (all.length) await backend.remove(all).catch(() => {});
  replaceItems([item], all);
}

/** A deleted profile's list goes too (it would never be read again). */
export async function dropMyList(profile: string) {
  const { backend, items } = useLibrary.getState();
  const { all } = stored(items, profile);
  if (!backend || !all.length) return;
  await backend.remove(all).catch(() => {});
  replaceItems([], all);
}
