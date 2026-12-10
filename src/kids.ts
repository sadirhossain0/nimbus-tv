/**
 * Kids profiles see movies and shows rated for their age (up to 6, 10 or 13), by TMDB's age ratings:
 * the US rating when there is one, else the UK's, else other countries' ages. Titles without a rating (home videos, unmatched files) stay hidden unless allowed by hand
 * from another profile; any title can also be hidden by hand.
 */
import { useMemo } from "react";
import type { Title } from "./model";
import { useProfiles } from "./profiles";
import { useTmdb } from "./tmdb";

/** How old the kids are: each kids profile sees titles rated up to this age (10 when not set). */
export type KidsAge = 6 | 10 | 13;
export const KIDS_AGES: { age: KidsAge; label: string; rated: string }[] = [
  { age: 6, label: "Up to 6", rated: "US G, TV-Y, TV-G; UK U" },
  { age: 10, label: "Up to 10", rated: "US G, PG, TV-Y to TV-PG; UK U, PG" },
  { age: 13, label: "Up to 13", rated: "US up to PG-13 (not TV-14); UK up to 12A" },
];
export const ageOf = (p: { kid?: 1; age?: number } | undefined): KidsAge => (p?.age === 6 || p?.age === 13 ? p.age : 10);
export const ageLabel = (age: KidsAge) => KIDS_AGES.find((a) => a.age === age)!.label;

/** The youngest age each rating is meant for. */
const US: Record<string, number> = { G: 0, "TV-Y": 0, "TV-G": 0, "TV-Y7": 7, "TV-Y7-FV": 7, PG: 8, "TV-PG": 8, "PG-13": 13, "TV-14": 14, R: 17, "TV-MA": 17, "NC-17": 18 };
const GB: Record<string, number> = { U: 0, PG: 8, "12": 12, "12A": 12, "15": 15, "18": 18, R18: 18 };

/** Rated for children of this age? `undefined`: no rating to go by. */
export function certOk(certs: Record<string, string> | undefined, age: KidsAge = 10): boolean | undefined {
  if (!certs) return undefined;
  const us = certs.US?.toUpperCase();
  if (us && us in US) return US[us] <= age;
  const gb = certs.GB?.toUpperCase();
  if (gb && gb in GB) return GB[gb] <= age;
  // Elsewhere: ratings that are an age ("6", "12", "16+", "M18").
  const ages = Object.values(certs).map((c) => c.match(/^\D{0,3}(\d{1,2})\+?$/)?.[1]).filter(Boolean).map(Number);
  if (ages.length) return Math.max(...ages) <= age;
  return undefined;
}

export interface KidsRules {
  allow: Set<string>;
  block: Set<string>;
  matches: ReturnType<typeof useTmdb.getState>["matches"];
  info: ReturnType<typeof useTmdb.getState>["info"];
  /** The watching kids profile's age (10 when the watching profile isn't a kids one). */
  age: KidsAge;
}

const ids = (t: Title) => [t.id, ...(t.legacyIds || [])];

/** May a kids profile see this title? */
export function kidsMay(t: Title, r: KidsRules): boolean {
  if (ids(t).some((id) => r.block.has(id))) return false;
  if (ids(t).some((id) => r.allow.has(id))) return true;
  const m = r.matches[t.id];
  const info = m ? r.info[`${m.type}:${m.id}`] : undefined;
  return certOk(info?.certs, r.age) === true;
}

/** How a title shows to kids, and why (the title page's "For kids" button). */
export function kidsStatus(t: Title, r: KidsRules): { on: boolean; why: "allowed" | "hidden" | "rated" | "rating" | "unrated" } {
  if (ids(t).some((id) => r.block.has(id))) return { on: false, why: "hidden" };
  if (ids(t).some((id) => r.allow.has(id))) return { on: true, why: "allowed" };
  const m = r.matches[t.id];
  const ok = certOk(m ? r.info[`${m.type}:${m.id}`]?.certs : undefined, r.age);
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
  const age = useProfiles((s) => ageOf(s.list.find((p) => p.id === s.active)));
  return useMemo(() => ({ allow: new Set(allowList), block: new Set(blockList), matches, info, age }), [allowList, blockList, matches, info, age]);
}

export function kidsRulesNow(): KidsRules {
  const p = useProfiles.getState();
  const t = useTmdb.getState();
  return { allow: new Set(p.kidsAllow), block: new Set(p.kidsBlock), matches: t.matches, info: t.info, age: ageOf(p.list.find((x) => x.id === p.active)) };
}
