/**
 * The library scan: what a video is when its name doesn't say ("N-4294968973.mp4"), worked out from
 * the file itself, like Plex does. In order, cheapest first:
 *
 *  1. The titles written inside the file: MKV Info/Tags, MP4 show/season/episode atoms. A release
 *     group's file usually carries "[Group] Show - 05" even when Telegram's name is a number.
 *  2. Where it came from: the chat, the topic and the message it was posted with (kept on the copy
 *     when it was imported from a chat).
 *  3. Its fingerprint: the OpenSubtitles hash of the file, when the app has an OpenSubtitles key.
 *
 * Each answer goes through the same checks as a name (TMDB must find exactly that title). Runs by
 * itself in the background with sorting (organize.ts); each video is scanned once.
 */
import type { CloudFile } from "@core/types";
import { NS } from "@config";
import { type ByteSource, readFileTitles } from "./mkv";
import { type HashMatch, identifyByHash } from "./opensubs";
import { cloudBytes } from "./skips";
import { type Guess, identify, type Search } from "./sortGuess";

const pad = (n: number) => String(n).padStart(2, "0");

/** The episode number in a message: "Episode 5", "Ep. 05", "E05", "#5", "- 05". */
export function episodeIn(text: string): number | undefined {
  const m = /\b(?:episode|ep\.?|e)\s*(\d{1,4})\b|#\s?(\d{1,4})\b|\s-\s(\d{1,4})(?:\s|$|v\d)/i.exec(text);
  const n = m ? Number(m[1] || m[2] || m[3]) : NaN;
  return Number.isFinite(n) && n > 0 && n < 2000 ? n : undefined;
}

/** "Chat · Topic · first line" (see core chatCopy) back into its parts. */
export function readHint(hn?: string): { chat?: string; topic?: string; line?: string } {
  if (!hn) return {};
  const parts = hn.split(" · ");
  if (parts.length >= 3) return { chat: parts[0], topic: parts[1], line: parts.slice(2).join(" · ") };
  if (parts.length === 2) return { chat: parts[0], line: parts[1] };
  return { chat: parts[0] };
}

/** A message's wording as a name: hashtags, @names and links out; one line. */
export function cleanLine(line: string) {
  return line
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[@#][\w.]+/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

const better = (a: Guess | null, b: Guess | null) => (!a ? b : !b ? a : b.sure && !a.sure ? b : a);

/** What this video is, from inside it. Null when nothing inside says. */
export async function scanFile(
  file: CloudFile,
  search?: Search,
  use: { src?: ByteSource; byHash?: (f: CloudFile) => Promise<HashMatch | null> } = {},
): Promise<Guess | null> {
  let best: Guess | null = null;
  // 1. Its own titles.
  const t = await readFileTitles(use.src || cloudBytes(file), file.name).catch(() => ({}) as Awaited<ReturnType<typeof readFileTitles>>);
  if (t.show && t.episode !== undefined) {
    const g = await identify(`${t.show} S${pad(t.season ?? 1)}E${pad(t.episode)}${t.episodeName ? ` ${t.episodeName}` : ""}`, search, { trusted: true });
    if (g) best = better(best, { ...g, via: "the file's own show and episode tags" });
  }
  if (!best?.sure && t.title) {
    const g = await identify(t.title, search, { trusted: true });
    if (g) best = better(best, { ...g, via: `the title inside the file (“${t.title.slice(0, 60)}”)` });
  }
  if (best?.sure) return best;

  // 2. The message and topic it came with.
  const hint = readHint((file.parts[0]?.meta as any)?.hn);
  const line = cleanLine(hint.line || "");
  const ep = episodeIn(line);
  const tries: string[] = [];
  // The topic names the show when there is one ("Episode 5" alone could be any show's).
  if (hint.topic && ep !== undefined) tries.push(`${hint.topic} - ${pad(ep)}`);
  if (line) tries.push(line);
  for (const name of tries) {
    const g = await identify(name, search, { trusted: true, needTmdb: true });
    if (g) best = better(best, { ...g, via: `the message it came with (${hint.chat || "a chat"}${hint.topic ? ` · ${hint.topic}` : ""})` });
    if (best?.sure) return best;
  }

  // 3. Its fingerprint.
  const h = await (use.byHash || identifyByHash)(file).catch(() => null);
  if (h) {
    const name = h.kind === "show" ? `${h.title} S${pad(h.season ?? 1)}E${pad(h.episode ?? 1)}` : `${h.title}${h.year ? ` (${h.year})` : ""}`;
    let g = await identify(name, search, { trusted: true });
    // The hash names the very TMDB entry: sure when TMDB's pick is that entry (or TMDB is off).
    if (g) g = { ...g, tm: g.tm ?? h.tm, episodeName: g.episodeName ?? h.episodeName, sure: g.sure || (!!h.tm && (!g.tm || g.tm === h.tm)), via: "its fingerprint (OpenSubtitles)" };
    best = better(best, g);
  }
  return best;
}

// ---- which videos were scanned (once each, on this device) ------------------------------------

const KEY = `${NS}-scanned`;
let scanned: Set<string> | null = null;
const load = () => {
  if (!scanned) {
    try {
      scanned = new Set(JSON.parse(localStorage.getItem(KEY) || "[]"));
    } catch {
      scanned = new Set();
    }
  }
  return scanned;
};
export const wasScanned = (key: string) => load().has(key);
export function markScanned(key: string) {
  const s = load();
  s.add(key);
  try {
    localStorage.setItem(KEY, JSON.stringify([...s].slice(-5000)));
  } catch {
    // Full storage: it's scanned again next time, no harm.
  }
}
