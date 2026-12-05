/**
 * Kids profiles see movies and shows rated for children, by TMDB's age ratings: the US rating when
 * there is one (G, PG; TV-Y … TV-PG), else the UK's (U, PG), else other countries' ages (10 and
 * under). Titles without a rating (home videos, unmatched files) stay hidden unless allowed by hand
 * from another profile; any title can also be hidden by hand.
 */
import { useMemo } from "react";
import type { Title } from "./model";
import { useProfiles } from "./profiles";
import { useTmdb } from "./tmdb";

const US_OK = new Set(["G", "PG", "TV-Y", "TV-Y7", "TV-Y7-FV", "TV-G", "TV-PG"]);
const US_KNOWN = new Set([...US_OK, "PG-13", "R", "NC-17", "TV-14", "TV-MA"]);
const GB_OK = new Set(["U", "PG"]);
const GB_KNOWN = new Set([...GB_OK, "12", "12A", "15", "18", "R18"]);

/** Rated for children? `undefined`: no rating to go by. */
export function certOk(certs: Record<string, string> | undefined): boolean | undefined {
  if (!certs) return undefined;
  const us = certs.US?.toUpperCase();
  if (us && US_KNOWN.has(us)) return US_OK.has(us);
  const gb = certs.GB?.toUpperCase();
  if (gb && GB_KNOWN.has(gb)) return GB_OK.has(gb);
  // Elsewhere: ratings that are an age ("6", "12", "16+", "M18"); all of them 10 or under.
  const ages = Object.values(certs).map((c) => c.match(/^\D{0,3}(\d{1,2})\+?$/)?.[1]).filter(Boolean).map(Number);
  if (ages.length) return Math.max(...ages) <= 10;
  return undefined;
}

export interface KidsRules {
  allow: Set<string>;
  block: Set<string>;
  matches: ReturnType<typeof useTmdb.getState>["matches"];
  info: ReturnType<typeof useTmdb.getState>["info"];
}

const ids = (t: Title) => [t.id, ...(t.legacyIds || [])];

/** May a kids profile see this title? */
export function kidsMay(t: Title, r: KidsRules): boolean {
  if (ids(t).some((id) => r.block.has(id))) return false;
  if (ids(t).some((id) => r.allow.has(id))) return true;
  const m = r.matches[t.id];
  const info = m ? r.info[`${m.type}:${m.id}`] : undefined;
  return certOk(info?.certs) === true;
}

/** How a title shows to kids, and why (the title page's "For kids" button). */
export function kidsStatus(t: Title, r: KidsRules): { on: boolean; why: "allowed" | "hidden" | "rated" | "rating" | "unrated" } {
  if (ids(t).some((id) => r.block.has(id))) return { on: false, why: "hidden" };
  if (ids(t).some((id) => r.allow.has(id))) return { on: true, why: "allowed" };
  const m = r.matches[t.id];
  const ok = certOk(m ? r.info[`${m.type}:${m.id}`]?.certs : undefined);
  return ok === undefined ? { on: false, why: "unrated" } : { on: ok, why: ok ? "rated" : "rating" };
}

/** The watching profile is a kids profile. */
export const useKid = () => useProfiles((s) => !!s.list.find((p) => p.id === s.active)?.kid);
export const kidNow = () => {
  const s = useProfiles.getState();
  return !!s.list.find((p) => p.id === s.active)?.kid;
};

export function useKidsRules(): KidsRules {
  const allowList = useProfiles((s) => s.kidsAllow);
  const blockList = useProfiles((s) => s.kidsBlock);
  const matches = useTmdb((s) => s.matches);
  const info = useTmdb((s) => s.info);
  return useMemo(() => ({ allow: new Set(allowList), block: new Set(blockList), matches, info }), [allowList, blockList, matches, info]);
}

export function kidsRulesNow(): KidsRules {
  const p = useProfiles.getState();
  const t = useTmdb.getState();
  return { allow: new Set(p.kidsAllow), block: new Set(p.kidsBlock), matches: t.matches, info: t.info };
}
