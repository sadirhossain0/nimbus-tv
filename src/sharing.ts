/**
 * Shared libraries, your side. A share is a private Telegram channel of its own holding copies of the
 * titles you picked (whole sections, or single titles). Copies are forwarded, so nothing is uploaded
 * again, and their captions are written from a short list of fields (shareMeta.ts): no watch history,
 * profiles, My List, notes or tags. Friends join the channel with its invite link.
 *
 * Each share is a small message in your storage (like My List), so every device of yours knows it.
 * While Nimbus TV is open on one of them, each channel is kept in step: titles added to a shared
 * section are copied in, ones removed from your library or from the share are deleted there.
 */
import { META_TAG } from "@config";
import { replaceItems, requireOnline, useLibrary } from "@core/library";
import { SHARE_SUFFIX } from "@core/meta";
import type { CloudFile, FileMeta, RawItem, ShareDef, ShareRef } from "@core/types";
import { ShareGoneError } from "@core/types";
import { useMemo } from "react";
import { create } from "zustand";
import { allVideos, buildLibrary, type Title } from "./model";
import { keysOf, listHash } from "./mylist";
import { copyMeta, planShare, type Wanted } from "./shareMeta";

/** Single titles one share can list (they're kept as short hashes in one message). */
export const MAX_SHARE_TITLES = 250;
const MAX_SHARES = 10;
/** Copies per request batch, and how often a share is checked when nothing changed here. */
const BATCH = 50;
const RECHECK = 30 * 60 * 1000;

export const refOf = (d: ShareDef): ShareRef => ({ id: d.ch, hash: d.ah });

/** Your shares (the newest message of each; an older one left by an interrupted change is ignored). */
export function sharesOf(items: RawItem[]): { def: ShareDef; all: RawItem[] }[] {
  const by = new Map<string, RawItem[]>();
  for (const i of items) {
    if (!i.folderMarker || i.src !== "main" || i.meta?.k !== "share" || !i.meta.sd?.id || !i.meta.sd.ch) continue;
    by.set(i.meta.sd.id, [...(by.get(i.meta.sd.id) || []), i]);
  }
  return [...by.values()]
    .map((all) => {
      all.sort((a, b) => (b.meta!.at || 0) - (a.meta!.at || 0) || b.id - a.id);
      return { def: all[0].meta!.sd!, all };
    })
    .sort((a, b) => a.def.t - b.def.t);
}

export function useShares(): ShareDef[] {
  const items = useLibrary((s) => s.items);
  return useMemo(() => sharesOf(items).map((s) => s.def), [items]);
}

/** The titles a share holds, from your own library. */
export function sharedTitles(def: Pick<ShareDef, "cs" | "ti">, titles: Title[]): Title[] {
  const cs = new Set(def.cs || []);
  const ti = new Set(def.ti || []);
  return titles.filter((t) => cs.has(t.cat) || (ti.size > 0 && keysOf(t).some((k) => ti.has(listHash(k)))));
}

/** What a share's channel should hold: every copy of each title, its artwork and subtitles, by original message. */
export function wantedFor(def: ShareDef, files: CloudFile[]): { wanted: Map<string, Wanted>; titles: number } {
  const titles = sharedTitles(def, buildLibrary(files.filter((f) => !f.vault && (f.src === "main" || f.src === "saved"))));
  const wanted = new Map<string, Wanted>();
  const add = (file: CloudFile | undefined, ref?: string) => {
    if (!file || file.vault) return;
    for (const part of file.parts) {
      if (part.src !== "main" && part.src !== "saved") continue;
      const m = copyMeta(part, file, ref);
      wanted.set(m.meta.so!, { item: part, ...m });
    }
  };
  for (const t of titles) {
    for (const v of allVideos(t)) {
      add(v.file, v.ref);
      add(v.art.thumb, v.ref);
      add(v.art.backdrop, v.ref);
      v.art.subs.forEach((a) => add(a.file, v.ref));
      v.sidecars.forEach((s) => add(s.file));
      v.art.trick.forEach((a) => add(a.file, v.ref));
    }
  }
  return { wanted, titles: titles.length };
}

// ---- status ---------------------------------------------------------------------------------

export interface ShareStatus {
  state: "checking" | "copying" | "ok" | "waiting" | "error" | "gone";
  titles?: number;
  done?: number;
  total?: number;
  msg?: string;
  at?: number;
}

export const useShareStatus = create<Record<string, ShareStatus>>(() => ({}));
const status = (id: string, s: ShareStatus) => useShareStatus.setState({ [id]: { ...useShareStatus.getState()[id], ...s } });

// ---- create, change, stop --------------------------------------------------------------------

const firstName = (name?: string) => (name || "").trim().split(/\s+/)[0]?.slice(0, 40) || "";

function backendOrThrow() {
  requireOnline();
  const b = useLibrary.getState().backend;
  if (!b?.createShare) throw new Error("Sign in with Telegram to share.");
  return b;
}

async function saveDef(def: ShareDef, old: RawItem[]) {
  const b = backendOrThrow();
  const meta: FileMeta = { v: 1, k: "share", p: "/", sd: def, at: Date.now() };
  if (META_TAG.length + JSON.stringify(meta).length > 3900) throw new Error("Too many single titles for one share. Share a whole section instead, or take a few off.");
  const item = await b.addMarker(meta);
  // An old message that fails to delete is harmless: the newest one wins.
  if (old.length) await b.remove(old).catch(() => {});
  replaceItems([item], old);
}

/** Make a share: its channel, about message and invite link. */
export async function createShare(name: string, what: { cs: string[]; ti: string[] }): Promise<ShareDef> {
  const b = backendOrThrow();
  name = name.trim().replace(/\s+/g, " ").slice(0, 60);
  if (!name) throw new Error("Give the share a name.");
  if (!what.cs.length && !what.ti.length) throw new Error("Pick a section or at least one title.");
  if (what.ti.length > MAX_SHARE_TITLES) throw new Error(`A share lists up to ${MAX_SHARE_TITLES} single titles. Share a whole section instead.`);
  const { items, account } = useLibrary.getState();
  if (sharesOf(items).length >= MAX_SHARES) throw new Error(`You can have up to ${MAX_SHARES} shares. Stop one first.`);
  const about: FileMeta = { v: 1, k: "about", p: "/", o: firstName(account?.name) || undefined, n: name, at: Date.now() };
  const ch = await b.createShare!(`${name}${SHARE_SUFFIX}`, about);
  const def: ShareDef = { id: Math.random().toString(36).slice(2, 12), n: name, ch: ch.id, ah: ch.hash, lk: ch.link, cs: what.cs.length ? what.cs : undefined, ti: what.ti.length ? what.ti : undefined, t: Date.now() };
  try {
    await saveDef(def, []);
  } catch (e) {
    await b.deleteShare?.(ch).catch(() => {});
    throw e;
  }
  checkShares(def.id);
  return def;
}

/** Change what a share holds. */
export async function updateShare(def: ShareDef, what: { cs: string[]; ti: string[] }) {
  if (!what.cs.length && !what.ti.length) throw new Error("Pick a section or at least one title, or stop sharing instead.");
  if (what.ti.length > MAX_SHARE_TITLES) throw new Error(`A share lists up to ${MAX_SHARE_TITLES} single titles. Share a whole section instead.`);
  const cur = sharesOf(useLibrary.getState().items).find((s) => s.def.id === def.id);
  if (!cur) throw new Error("This share was stopped on another device.");
  await saveDef({ ...cur.def, cs: what.cs.length ? what.cs : undefined, ti: what.ti.length ? what.ti : undefined }, cur.all);
  checkShares(def.id);
}

/** Stop sharing: the channel is deleted, so everyone in it loses it. */
export async function stopShare(def: ShareDef) {
  const b = backendOrThrow();
  await b.deleteShare!(refOf(def));
  const cur = sharesOf(useLibrary.getState().items).find((s) => s.def.id === def.id);
  if (cur) {
    await b.remove(cur.all).catch(() => {});
    replaceItems([], cur.all);
  }
  const { [def.id]: _, ...rest } = useShareStatus.getState();
  useShareStatus.setState(rest, true);
}

// ---- keeping channels in step ------------------------------------------------------------------

const lastSig = new Map<string, string>();
const lastCheck = new Map<string, number>();
let chain: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;

const signature = (wanted: Map<string, Wanted>) =>
  listHash([...wanted.entries()].map(([so, w]) => so + JSON.stringify(w.meta)).sort().join("\n"));

/** Order of copying: the videos first, then pictures and subtitles, the seek-bar previews last. */
const rank = (w: Wanted) => (!w.meta.as ? 0 : w.meta.as.k === "thumb" || w.meta.as.k === "backdrop" ? 1 : w.meta.as.k === "sub" ? 2 : 3);

async function reconcile(def: ShareDef) {
  const { backend, offline, files } = useLibrary.getState();
  if (!backend?.shareItems || offline) return;
  const { wanted, titles } = wantedFor(def, files);
  const sig = signature(wanted);
  const ch = refOf(def);
  status(def.id, { state: "checking", titles, msg: undefined });
  let present: RawItem[];
  try {
    present = await backend.shareItems(ch);
  } catch (e) {
    if (e instanceof ShareGoneError) status(def.id, { state: "gone", msg: "Its channel was deleted in Telegram. Stop sharing to remove it here." });
    else status(def.id, { state: "error", msg: errMsg(e) });
    return;
  }
  const plan = planShare(wanted, present);
  plan.add.sort((a, b) => rank(a) - rank(b));
  const total = plan.add.length + plan.edit.length + plan.remove.length;
  let done = 0;
  let missed = 0;
  try {
    if (plan.remove.length) {
      await backend.removeFromShare!(ch, plan.remove);
      done += plan.remove.length;
    }
    for (let i = 0; i < plan.add.length; i += BATCH) {
      status(def.id, { state: "copying", done, total });
      const batch = plan.add.slice(i, i + BATCH);
      const res = await backend.copyToShare!(ch, batch.map((w) => w.item), batch.map((w) => ({ meta: w.meta, name: w.name })));
      missed += res.filter((r) => !r).length;
      done += batch.length;
    }
    for (const e of plan.edit) {
      if (done % 10 === 0) status(def.id, { state: "copying", done, total });
      await backend.editInShare!(ch, e.item, e.want.meta, e.want.name);
      done++;
    }
  } catch (e: any) {
    const wait = Number(e?.seconds) || 0;
    if (wait) {
      // Telegram limits how fast messages are sent: carry on when it says.
      status(def.id, { state: "waiting", done, total, msg: `Telegram asked to wait ${wait < 120 ? `${wait} s` : `${Math.ceil(wait / 60)} min`}; copying carries on then.` });
      setTimeout(() => checkShares(def.id), (wait + 2) * 1000);
    } else {
      status(def.id, { state: "error", done, total, msg: errMsg(e) });
    }
    return;
  }
  status(def.id, { state: "ok", titles, done: undefined, total: undefined, msg: undefined, at: Date.now() });
  lastCheck.set(def.id, Date.now());
  // Copies that didn't arrive are tried again next time.
  if (!missed) lastSig.set(def.id, sig);
  else lastSig.delete(def.id);
}

const errMsg = (e: unknown) => String((e as any)?.errorMessage || (e as any)?.message || e);

/**
 * Check shares now (one by id, or all whose titles changed or weren't checked lately). One check at a
 * time, so two of them never copy the same thing.
 */
export function checkShares(only?: string): Promise<void> {
  const run = async () => {
    const { items, files, offline, backend } = useLibrary.getState();
    if (offline || !backend?.shareItems) return;
    for (const { def } of sharesOf(items)) {
      if (only && def.id !== only) continue;
      if (!only) {
        const fresh = Date.now() - (lastCheck.get(def.id) || 0) < RECHECK;
        if (fresh && lastSig.get(def.id) === signature(wantedFor(def, files).wanted)) continue;
      }
      await reconcile(def);
    }
  };
  chain = chain.then(run, run).catch(() => {});
  return chain;
}

/** Your library changed (a sync, an upload, a move): check the shares a little later. */
export function watchShares() {
  return useLibrary.subscribe((s, prev) => {
    if (!s.backend || s.offline) return;
    if (s.items === prev.items && s.lastSync === prev.lastSync) return;
    if (!sharesOf(s.items).length) return;
    clearTimeout(timer);
    timer = setTimeout(() => checkShares(), 15000);
  });
}
