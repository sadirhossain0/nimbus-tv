/**
 * Bring videos over from Nimbus without uploading them again: Telegram copies (forwards) the
 * messages from your Nimbus storage into the Nimbus TV channel, then they're filed into Movies,
 * TV Series or Anime. Nothing is removed from Nimbus.
 *
 * Not copied: vault files (encrypted), files in Nimbus's trash, earlier versions, and split files
 * (over 2 GB, stored in parts: a copy can't carry how the parts join).
 */
import { plainText } from "@core/plainError";
import { addItem, moveFiles, sync, uploadSmall, useLibrary } from "@core/library";
import { assemble, parseCaption } from "@core/meta";
import { TelegramBackend } from "@core/telegramBackend";
import { copyHint, registerCopyPlacer, resumeCopies } from "@core/chatCopy";
import type { ChatTopic, CloudFile, FileMeta, MediaDetails, RawItem } from "@core/types";
import { folderFor } from "./adder";
import type { Cat } from "./model";
import { isVideoName, parseName } from "./parse";

export interface Source {
  id: string;
  label: string;
  /** "nimbus": Nimbus's own storage; "chat": any Telegram group, channel or chat. */
  group: "nimbus" | "chat";
  /** For chats: Group, Channel, Chat or Bot. */
  kind?: string;
}

export interface ImportVideo {
  key: string;
  /** The name in Nimbus (it may have been renamed there). */
  name: string;
  /** The file's own name in Telegram: what a copy arrives as. */
  orig: string;
  size: number;
  folder: string;
  date: number;
  parts: RawItem[];
  /** Already in Nimbus TV (same name and size). */
  have: boolean;
}

const isTelegram = (b: unknown): b is TelegramBackend => (b as any)?.kind === "telegram";
const rid = () => Math.random().toString(36).slice(2, 10);

/** Where Nimbus keeps its files: its channel and Saved Messages. In demo mode, the Nimbus demo on this device. */
export async function findSources(): Promise<Source[]> {
  const b = useLibrary.getState().backend;
  const out: Source[] = [];
  const nimbusIds = new Set<string>();
  if (!isTelegram(b)) {
    out.push({ id: "demo", label: "Nimbus demo on this device", group: "nimbus" });
  } else {
    const own = b.channelId();
    const dialogs: any[] = await (b.client as any).getDialogs({ limit: 300 });
    for (const d of dialogs) {
      const e = d.entity;
      if (!e || e.className !== "Channel" || !e.creator || !e.broadcast || e.left) continue;
      if (own && own === `-100${e.id}`) continue; // the Nimbus TV channel itself
      if (!/nimbus/i.test(e.title || "")) continue;
      out.push({ id: `ch:${e.id}:${e.accessHash}:${e.title}`, label: e.title, group: "nimbus" });
      nimbusIds.add(`-100${e.id}`);
    }
    // Nimbus can keep files in Saved Messages instead (unless Nimbus TV already uses it).
    if (own) out.push({ id: "saved", label: "Saved Messages", group: "nimbus" });
  }
  // Any group, channel or chat with videos: movie groups, channels, bots.
  const chats = (await b?.browseChats?.().catch(() => [])) || [];
  const KIND: Record<string, string> = { group: "Group", channel: "Channel", user: "Chat", bot: "Bot" };
  for (const c of chats) {
    if (nimbusIds.has(c.id) || c.kind === "saved") continue;
    out.push({ id: `chat:${c.id}`, label: c.title, group: "chat", kind: KIND[c.kind] || "Chat" });
  }
  return out;
}

// Chats are read a page at a time (videos, and files that are videos, e.g. MKVs sent as files).
const cursors = new Map<string, { video?: number; file?: number; seen: Map<string, ImportVideo> }>();

/** A group's topics (General first), or none. */
export async function sourceTopics(sourceId: string): Promise<ChatTopic[]> {
  const b = useLibrary.getState().backend;
  if (!sourceId.startsWith("chat:") || !b?.chatTopics) return [];
  return b.chatTopics(sourceId.slice(5)).catch(() => []);
}

function sourceBackend(sourceId: string) {
  const b = useLibrary.getState().backend as TelegramBackend;
  if (sourceId === "saved") return new TelegramBackend(b.client, "saved");
  const [, id, hash, ...title] = sourceId.split(":");
  return new TelegramBackend(b.client, "channel", { id, hash, title: title.join(":") });
}

const isVideo = (f: CloudFile) => f.category === "video" || isVideoName(f.name);
const usable = (f: CloudFile) => {
  const m = f.parts[0]?.meta as (FileMeta & { vo?: number }) | null | undefined; // vo: an earlier version (Nimbus 1.4+)
  return !f.trashed && !f.vault && !m?.vk && !m?.vo && !m?.as && f.partCount === 1 && !f.missing.length && !f.folder.startsWith("/.");
};

/** Videos in a source, and how many can't be copied (split into parts). */
export async function listVideos(sourceId: string, more = false, topic?: number): Promise<{ videos: ImportVideo[]; split: number; more?: boolean }> {
  if (sourceId.startsWith("chat:")) return listChatVideos(sourceId.slice(5), more, topic);
  const items = sourceId === "demo" ? await demoItems() : await sourceBackend(sourceId).list();
  const vids = assemble(items).files.filter(isVideo);
  const mine = useLibrary.getState().files;
  const have = (name: string, orig: string, size: number) => mine.some((f) => f.size === size && (f.name === name || f.name === orig || f.parts[0]?.name === orig));
  const videos = vids.filter(usable).map((f) => ({
    key: f.key, name: f.name, orig: f.parts[0].name, size: f.size, folder: f.folder, date: f.date, parts: f.parts,
    have: have(f.name, f.parts[0].name, f.size),
  }));
  videos.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { videos, split: vids.filter((f) => !f.trashed && !f.vault && !(f.parts[0]?.meta as any)?.vo && f.partCount > 1).length };
}

export interface Placement {
  cat: Exclude<Cat, "unsorted">;
  /** Show name for every episode (empty: read each file's name). */
  show: string;
}

/** Straight into the inbox, unfiled: the downloads sorter works out what each video is. */
export const INBOX = "inbox" as const;
type Where = Placement | typeof INBOX;

/** Where a video will be filed, and its details. */
export function placeOf(v: Pick<ImportVideo, "name">, { cat, show }: Placement): { folder: string; md: MediaDetails } {
  const p = parseName(v.name);
  const title = (cat !== "movies" && show.trim()) || p.title;
  const season = cat === "movies" ? undefined : p.season ?? 1;
  const md: MediaDetails = { id: rid() + rid(), t: title };
  if (p.year) md.y = p.year;
  if (cat !== "movies") {
    md.s = season;
    if (p.episode !== undefined) md.e = p.episode;
    if (p.episodeName) md.en = p.episodeName;
  }
  return { folder: folderFor({ file: null as unknown as File, subs: [], cat, title, year: p.year, season, episode: p.episode }), md };
}

async function syncNow() {
  // A sync already running may have started before the copies arrived: wait for it, then sync again.
  for (let i = 0; i < 300 && useLibrary.getState().syncing; i++) await new Promise((r) => setTimeout(r, 200));
  await sync();
}

async function listChatVideos(chatId: string, more: boolean, topic?: number) {
  const b = useLibrary.getState().backend;
  if (!b?.chatMedia) return { videos: [], split: 0 };
  const ck = `${chatId}:${topic || 0}`;
  let c = cursors.get(ck);
  if (!c || !more) cursors.set(ck, (c = { seen: new Map() }));
  const mine = useLibrary.getState().files;
  const pages = await Promise.all((["video", "file"] as const).map(async (kind) => {
    if (more && c![kind] === undefined) return [];
    const page = await b.chatMedia!(chatId, { kind, before: more ? c![kind] : undefined, topic });
    c![kind] = page.next;
    return page.items;
  }));
  for (const it of pages.flat()) {
    const isVid = it.mime.startsWith("video/") || isVideoName(it.name);
    const key = `m:${it.src}:${it.id}`;
    if (!isVid || c.seen.has(key)) continue;
    c.seen.set(key, {
      key, name: it.name, orig: it.name, size: it.size, folder: "", date: it.date, parts: [it],
      have: mine.some((f) => f.size === it.size && (f.name === it.name || f.parts[0]?.name === it.name)),
    });
  }
  const videos = [...c.seen.values()].sort((a, b) => b.date - a.date);
  return { videos, split: 0, more: c.video !== undefined || c.file !== undefined };
}

/** Copy from a Telegram chat: forwarded into Nimbus TV's storage and filed in the same step. */
async function importFromChat(videos: ImportVideo[], place: Where, onStep: Step): Promise<number> {
  const b = useLibrary.getState().backend;
  if (!b?.copyFromChat) throw new Error("Copying from chats isn't available here.");
  const n = videos.length;
  onStep(`Copying ${n} video${n === 1 ? "" : "s"}…`);
  const copies = await b.copyFromChat(videos.map((v) => v.parts[0]));
  let done = 0;
  let fileError: unknown;
  for (const [i, raw] of copies.entries()) {
    if (!raw) continue;
    const v = videos[i];
    if (place === INBOX) {
      addItem(raw); // arrives in the top folder: the inbox
      done++;
      continue;
    }
    const { folder, md } = placeOf(v, place);
    onStep(`Filing ${done + 1} of ${n}…`, done, n);
    const meta: FileMeta = { v: 1, p: folder, md };
    if (raw.name !== v.name) meta.n = v.name;
    try {
      await b.updateMeta(raw, meta, v.name);
      addItem({ ...raw, meta });
      done++;
    } catch (e) {
      fileError ??= e;
      addItem(raw); // copied, just not filed: it shows under Unsorted
    }
  }
  if (fileError) throw new Error(`${n - done} copied video${n - done === 1 ? "" : "s"} couldn't be filed (${String((fileError as any)?.message || fileError)}): find ${n - done === 1 ? "it" : "them"} under Unsorted.`);
  return done;
}

/** Pair each video with its copy (by its Telegram name and size). */
function pairUp(videos: ImportVideo[], before: Set<string>) {
  const fresh = useLibrary.getState().files.filter((f) => !before.has(f.key) && !f.parts[0]?.meta?.md);
  const pairs: [ImportVideo, CloudFile][] = [];
  for (const v of videos) {
    const i = fresh.findIndex((f) => f.size === v.size && (f.parts[0]?.name === v.orig || f.name === v.orig || f.name === v.name));
    if (i >= 0) pairs.push([v, fresh.splice(i, 1)[0]]);
  }
  return pairs;
}

/**
 * Copy videos into Nimbus TV and file them. Returns how many were filed. If the copy stops part
 * way (connection lost, Telegram asking to slow down), what arrived is still filed, so trying
 * again offers only the rest.
 */
/** Progress: a line to show, and how far along when it's known. */
export type Step = (text: string, done?: number, total?: number) => void;

export async function importVideos(sourceId: string, videos: ImportVideo[], place: Where, onStep: Step): Promise<number> {
  if (sourceId.startsWith("chat:")) return importFromChat(videos, place, onStep);
  const before = new Set(useLibrary.getState().files.map((f) => f.key));
  const n = videos.length;
  let copyError: unknown;
  onStep(`Copying ${n} video${n === 1 ? "" : "s"}…`);
  try {
    if (sourceId === "demo") {
      await demoCopy(videos);
    } else {
      const src = sourceBackend(sourceId);
      const target = useLibrary.getState().backend as TelegramBackend;
      let chatId: string;
      // The copy goes to Nimbus TV's own storage. Point the source at it directly: the chat list
      // only covers recent chats, and a quiet Nimbus TV channel may not be among them.
      const t = target as any, s = src as any;
      if (typeof t.peer === "function" && s.chats instanceof Map) {
        chatId = "nimbus-tv-storage";
        s.chats.set(chatId, t.peer("main"));
      } else {
        const own = target.channelId();
        const chat = (await src.listChats()).find((c) => (own ? c.id === own : c.kind === "saved"));
        if (!chat) throw new Error("Couldn't find your Nimbus TV channel in Telegram to copy into.");
        chatId = chat.id;
      }
      for (let i = 0; i < n; i += 20) {
        await src.sendToChat(videos.slice(i, i + 20).flatMap((v) => v.parts), chatId);
        onStep(`Copying… ${Math.min(n, i + 20)} of ${n}`, Math.min(n, i + 20), n);
      }
    }
  } catch (e) {
    copyError = e;
  }

  onStep("Looking for the copies…");
  let pairs: [ImportVideo, CloudFile][] = [];
  for (let tries = 0; tries < (copyError ? 1 : 3); tries++) {
    if (sourceId !== "demo" || tries > 0) await syncNow().catch(() => {});
    pairs = pairUp(videos, before);
    if (pairs.length >= n) break;
    await new Promise((r) => setTimeout(r, 1500));
  }

  // File each copy with its details, in one caption edit.
  let done = 0;
  let fileError: unknown;
  for (const [v, f] of pairs) {
    if (place === INBOX) {
      done++; // the copy is already in the inbox
      continue;
    }
    const { folder, md } = placeOf(v, place);
    onStep(`Filing ${done + 1} of ${pairs.length}…`, done, pairs.length);
    const meta: FileMeta = { ...(f.parts[0].meta || { v: 1, p: "/" }), md };
    if (v.name !== f.parts[0].name) meta.n = v.name;
    try {
      await moveFiles([{ ...f, parts: [{ ...f.parts[0], meta }] }], folder);
      done++;
    } catch (e) {
      fileError ??= e;
    }
  }
  const why = (e: any) => plainText(e).replace(/\.$/, "");
  if (copyError) throw new Error(`The copy stopped: ${why(copyError)}. ${done} of ${n} arrived and ${done === 1 ? "was" : "were"} filed; try again for the rest.`);
  if (fileError) throw new Error(`${pairs.length - done} copied video${pairs.length - done === 1 ? "" : "s"} couldn't be filed (${why(fileError)}): find ${pairs.length - done === 1 ? "it" : "them"} under Unsorted.`);
  return done;
}

// ---- demo: the Nimbus demo library lives in this browser too ----------------------------------

function demoDb(): Promise<IDBDatabase | null> {
  return new Promise((res) => {
    const r = indexedDB.open("nimbus-demo");
    r.onupgradeneeded = () => r.result.createObjectStore("data"); // none yet: an empty one, like idb-keyval makes
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
  });
}
function demoGet(db: IDBDatabase, key: string): Promise<any> {
  return new Promise((res) => {
    try {
      const q = db.transaction("data").objectStore("data").get(key);
      q.onsuccess = () => res(q.result);
      q.onerror = () => res(undefined);
    } catch {
      res(undefined);
    }
  });
}
async function demoItems(): Promise<RawItem[]> {
  const db = await demoDb();
  const recs: any[] = (db && (await demoGet(db, "records"))) || [];
  db?.close();
  return recs.filter((r) => !r.folderMarker).map((r) => ({ src: r.src, id: r.id, date: r.date, name: r.name, size: r.size, mime: r.mime, meta: parseCaption(r.caption), hasThumb: r.hasThumb }));
}
async function demoCopy(videos: ImportVideo[]) {
  const db = await demoDb();
  if (!db) throw new Error("The Nimbus demo library isn't on this device.");
  for (const v of videos) {
    const p = v.parts[0];
    const blob: Blob | undefined = await demoGet(db, `blob:${p.src}:${p.id}`);
    // Like a Telegram copy: the file arrives under its own name without Nimbus's caption, unsorted.
    if (blob) await uploadSmall(blob, p.name, p.mime, { v: 1, p: "/" });
  }
  db.close();
}

// "Import all" from a chat runs as a copy job (core/chatCopy): it keeps going after a restart. Each
// video is filed like a picked one; with no show name, a group's topic names the show.
registerCopyPlacer((job, f) => {
  const place = (job.extra || {}) as Partial<Placement>;
  const cat = place.cat || "movies";
  const topicShow = job.perTopic && f.topic && f.topic !== 1 ? job.topics[f.topic] || "" : "";
  const show = place.show || topicShow;
  // A name that says nothing ("N-4294968973.mp4"), or no episode number for a show (even in a
  // topic: which episode would it be?): to the inbox with where it came from, where the library
  // scan works out what it is, rather than a made-up show or a guessed episode.
  const p = parseName(f.name);
  const nameless = !/[a-z]{3}/i.test(p.title.replace(/^[a-z]-/i, ""));
  if ((!show && nameless) || (cat !== "movies" && p.episode === undefined)) return { p: "/Downloads", hn: copyHint(job, f) };
  const { folder, md } = placeOf({ name: f.name }, { cat, show });
  return { p: folder, md };
});
export { resumeCopies };
