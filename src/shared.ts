/**
 * Shared libraries, a friend's side: libraries other people share with you. Each is a Telegram
 * channel you joined (with its invite link, in Telegram or here). Its titles show in your library,
 * read-only: they stay in that channel, your copy of the app only streams them. What's known about
 * each share (and its file list, for starting offline) is kept on this device; stopped shares (the
 * channel deleted, or you were removed) drop out at the next check.
 */
import { plainText } from "@core/plainError";
import { NS } from "@config";
import { useLibrary } from "@core/library";
import { assemble } from "@core/meta";
import { reconcileOffline } from "@core/offline";
import { setFileResolver } from "@core/stream";
import type { CloudFile, IncomingShare, RawItem } from "@core/types";
import { ShareGoneError } from "@core/types";
import { createStore, get, set } from "idb-keyval";
import { create } from "zustand";
import { aboutOf, readShare } from "./shareMeta";

export interface Incoming extends IncomingShare {
  /** Who shares it (their first name) and its name. */
  owner?: string;
  name?: string;
  items: RawItem[];
  files: CloudFile[];
  /** Last read from Telegram (ms). */
  at: number;
}

interface SharedState {
  account: string;
  list: Incoming[];
  checking: boolean;
  error: string;
}

export const useShared = create<SharedState>(() => ({ account: "", list: [], checking: false, error: "" }));

const store = createStore(`${NS}-shared`, "shares");
/** Shares are read again after this long (or sooner when asked). */
const REFRESH = 15 * 60 * 1000;

const filesOf = (items: RawItem[]) => assemble(items).files.filter((f) => !f.trashed);

/** "Alex's movies" → how a share is called on screen. */
export const shareLabel = (s: Pick<Incoming, "owner" | "name" | "title">) => (s.owner ? `From ${s.owner}` : s.name || s.title);

function setList(list: Incoming[]) {
  const { account } = useShared.getState();
  useShared.setState({ list });
  if (account) set(account, list.map(({ files: _, ...s }) => s), store).catch(() => {});
  // Downloads of shared titles that went (left, stopped, taken off the share) go from this device too.
  reconcileOffline(list.flatMap((s) => s.items), "shared").catch(() => {});
}

/** Your shares from this device (so their titles show and play before Telegram answers). */
async function load(account: string) {
  useShared.setState({ account, list: [], error: "" });
  if (!account) return;
  const saved: Omit<Incoming, "files">[] | undefined = await get(account, store).catch(() => undefined);
  if (useShared.getState().account !== account || !saved?.length) return;
  const backend = useLibrary.getState().backend;
  for (const s of saved) backend?.openShare?.(s);
  useShared.setState({ list: saved.map((s) => ({ ...s, files: filesOf(s.items) })) });
}

let running: Promise<void> | null = null;
let lastRefresh = 0;

/** Read your shares again; with `discover`, also look for new ones among your Telegram chats. */
export function refreshShared(discover = false): Promise<void> {
  if (running) return running;
  running = (async () => {
    const { backend, offline, account } = useLibrary.getState();
    if (!backend?.shareItems || offline || !account) return;
    const acct = account.id;
    useShared.setState({ checking: true, error: "" });
    try {
      let known = useShared.getState().list.map((s) => ({ ...s }) as Partial<Incoming> & IncomingShare);
      if (discover && backend.findShares) {
        const found = await backend.findShares();
        for (const f of found) if (!known.some((k) => k.id === f.id)) known.push(f);
      }
      const out: Incoming[] = [];
      for (const s of known) {
        try {
          const items = await backend.shareItems(s);
          const about = aboutOf(items);
          if (!about) continue; // a channel named like a share, but not one
          const copies = readShare(items);
          out.push({ id: s.id, hash: s.hash, title: s.title, owner: about.owner, name: about.name, items: copies, files: filesOf(copies), at: Date.now() });
        } catch (e) {
          if (e instanceof ShareGoneError) continue; // stopped by its owner, or you were removed
          if (s.items) out.push(s as Incoming); // not now (network): keep what was known
          else throw e;
        }
      }
      if (useShared.getState().account !== acct) return;
      setList(out);
      lastRefresh = Date.now();
    } catch (e: any) {
      useShared.setState({ error: plainText(e) });
    } finally {
      useShared.setState({ checking: false });
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Join a shared library with its invite link. */
export async function joinShared(link: string): Promise<Incoming> {
  const { backend, offline } = useLibrary.getState();
  if (offline) throw new Error("You're offline. Connect to the internet to join.");
  if (!backend?.joinShare) throw new Error("Sign in with Telegram to join a shared library.");
  const ch = await backend.joinShare(link);
  if (!useShared.getState().list.some((s) => s.id === ch.id)) {
    useShared.setState({ list: [...useShared.getState().list, { ...ch, items: [], files: [], at: 0 }] });
  }
  await running;
  await refreshShared();
  const got = useShared.getState().list.find((s) => s.id === ch.id);
  if (!got) {
    // Joined, but it isn't a shared library after all (or it was just stopped): don't stay in it.
    await backend.leaveShare?.(ch).catch(() => {});
    throw new Error(useShared.getState().error || "That link isn't for a shared library, or it was stopped.");
  }
  return got;
}

/** Leave a shared library (its titles go from your library). */
export async function leaveShared(id: string) {
  const { backend, offline } = useLibrary.getState();
  if (offline) throw new Error("You're offline. Connect to the internet to leave.");
  const s = useShared.getState().list.find((x) => x.id === id);
  if (!s || !backend?.leaveShare) return;
  await backend.leaveShare(s);
  setList(useShared.getState().list.filter((x) => x.id !== id));
}

/** Every shared file, for the library. */
export const sharedFilesNow = () => useShared.getState().list.flatMap((s) => s.files);

/** Which share a file comes from. */
export function shareOfKey(key: string): Incoming | undefined {
  const m = key.match(/^[mg]:share:([^:]+):/);
  return m ? useShared.getState().list.find((s) => s.id === m[1]) : undefined;
}

/** Follow the account: load its shares, and read them after the library's syncs. */
export function watchShared() {
  // Streams (the player, downloads) ask for files by key: shared ones are found here.
  setFileResolver((key) => (key.includes(":share:") ? sharedFilesNow().find((f) => f.key === key) : undefined));
  return useLibrary.subscribe((s, prev) => {
    const acct = s.backend ? s.account?.id || "" : "";
    if (acct !== useShared.getState().account) {
      lastRefresh = 0;
      load(acct);
    }
    if (!s.backend || s.offline || !s.lastSync || s.lastSync === prev.lastSync) return;
    // The first sync of a session also looks for new shares; later ones re-read every so often.
    if (!lastRefresh) refreshShared(true);
    else if (Date.now() - lastRefresh > REFRESH) refreshShared(false);
  });
}
