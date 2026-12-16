/** The first-run finds' plain parts (no Telegram here, so they're easy to test): see firstFinds.ts. */
import type { ImportVideo, Source } from "./importer";

/** How many chats are looked at, newest first. */
export const CHATS_LOOKED_AT = 6;

export interface Find {
  source: Source;
  videos: ImportVideo[];
  /** The chat has older videos than these. */
  more: boolean;
}

/** The sources worth a look: Nimbus's own storage and Saved Messages first, then recent chats. */
export function pickSources(all: Source[], chats = CHATS_LOOKED_AT): Source[] {
  const own = all.filter((s) => s.group === "nimbus");
  const recent = all.filter((s) => s.group === "chat").slice(0, chats);
  return [...own, ...recent];
}

/** Videos not in the library yet, newest first. */
export const newOnes = (videos: ImportVideo[]) => videos.filter((v) => !v.have);

export const countOf = (finds: Find[]) => finds.reduce((n, f) => n + f.videos.length, 0);

/** "23 videos in Saved Messages and 41 in 3 chats". */
export function foundLine(finds: Find[]): string {
  const n = (k: number) => `${k} video${k === 1 ? "" : "s"}`;
  const own = finds.filter((f) => f.source.group === "nimbus");
  const chats = finds.filter((f) => f.source.group === "chat");
  const parts: string[] = [];
  if (own.length === 1) parts.push(`${n(own[0].videos.length)} in ${own[0].source.label}`);
  else if (own.length > 1) parts.push(`${n(countOf(own))} in Nimbus and Saved Messages`);
  if (chats.length === 1) parts.push(`${parts.length ? countOf(chats) : n(countOf(chats))} in ${chats[0].source.label}`);
  else if (chats.length > 1) parts.push(`${parts.length ? countOf(chats) : n(countOf(chats))} in ${chats.length} of your chats`);
  return parts.join(" and ");
}

