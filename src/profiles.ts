/**
 * Profiles: everyone who watches gets their own Continue watching, watched marks and next up, on
 * every device. The list is a small message in your Telegram storage (like the upload links list),
 * so a profile made on the TV is on your phone too. Which profile is watching is chosen on each
 * device: with two or more, the app asks when it opens ("Who's watching?").
 *
 * The first profile ("main") is what there was before profiles: its progress stays where it was.
 * A PIN is a gate for the people in your home (the list is in your own Telegram), not a secret.
 */
import { META_TAG, NS } from "@config";
import { replaceItems, requireOnline, useLibrary } from "@core/library";
import type { FileMeta, Profile as CoreProfile, RawItem } from "@core/types";
import { create } from "zustand";

/** A kids profile's age: titles rated up to 6 or 13 (not set: 10, which older versions use for all). */
export type Profile = CoreProfile & { age?: 6 | 13 };
export const MAIN = "main";
export const MAX_PROFILES = 6;
const ACTIVE_KEY = `${NS}-profile`;

/** Profile pictures: a colour and a pattern; the name's first letter goes on top. */
export const AVATARS: { bg: string; fg: string }[] = [
  { bg: "linear-gradient(135deg,#7c5cff,#3d2bd1)", fg: "#fff" },
  { bg: "linear-gradient(135deg,#ff6b8b,#c3245a)", fg: "#fff" },
  { bg: "linear-gradient(135deg,#35d0a5,#0f8a6c)", fg: "#05261d" },
  { bg: "linear-gradient(135deg,#ffc44d,#e08a00)", fg: "#2b1800" },
  { bg: "linear-gradient(135deg,#4db8ff,#1866c9)", fg: "#fff" },
  { bg: "linear-gradient(135deg,#ff8a4d,#d0461b)", fg: "#fff" },
  { bg: "linear-gradient(135deg,#b4e05a,#5e9b1a)", fg: "#16260a" },
  { bg: "linear-gradient(135deg,#d77cff,#8a2cc4)", fg: "#fff" },
];

const firstName = (name?: string) => (name || "").trim().split(/\s+/)[0]?.slice(0, 20) || "";

/** The newest stored list (an older one left behind by an interrupted change is ignored). */
function stored(items: RawItem[]) {
  const all = items.filter((i) => i.folderMarker && i.src === "main" && i.meta?.k === "profiles" && Array.isArray(i.meta.pr));
  all.sort((a, b) => (b.meta!.at || 0) - (a.meta!.at || 0) || b.id - a.id);
  return { current: all[0] as RawItem | undefined, all };
}

/** The profiles; with none saved yet, just the first one, named after the account. */
function listFrom(items: RawItem[]): Profile[] {
  const pr = (stored(items).current?.meta?.pr || []) as Profile[];
  const main = pr.find((p) => p.id === MAIN) || { id: MAIN, n: firstName(useLibrary.getState().account?.name) || "Me", a: 0 };
  return [main, ...pr.filter((p) => p.id !== MAIN)];
}

const readActive = () => {
  try {
    return localStorage.getItem(ACTIVE_KEY) || MAIN;
  } catch {
    return MAIN;
  }
};

export const useProfiles = create<{
  list: Profile[];
  /** Who's watching on this device. */
  active: string;
  /** Nothing to ask this session: chosen already, or there was one profile when the app opened. */
  chosen: boolean;
  /** The list is known (from the copy saved on the device, or the first sync). */
  settled: boolean;
  /** Titles allowed for kids whatever their rating (unrated home videos), and titles hidden from them. */
  kidsAllow: string[];
  kidsBlock: string[];
}>(() => ({ list: [{ id: MAIN, n: "Me", a: 0 }], active: readActive(), chosen: false, settled: false, kidsAllow: [], kidsBlock: [] }));

export const activeId = () => useProfiles.getState().active;
export const activeProfile = () => {
  const { list, active } = useProfiles.getState();
  return list.find((p) => p.id === active) || list[0];
};
export const isMain = () => activeId() === MAIN;
/** Whether "Who's watching?" should show now. */
export const needsPick = (s = useProfiles.getState()) => s.settled && s.list.length > 1 && !s.chosen;

export function chooseProfile(id: string) {
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    /* this visit only */
  }
  useProfiles.setState({ active: id, chosen: true });
}

/** Back to "Who's watching?". */
export const switchProfile = () => useProfiles.setState({ chosen: false });

// The list follows the library: a profile added or removed on another device shows after a sync.
useLibrary.subscribe((s, prev) => {
  if (s.items === prev.items && s.account === prev.account && s.lastSync === prev.lastSync && s.backend === prev.backend) return;
  if (!s.backend) {
    // signed out: the next account starts with its own first profile
    if (prev.backend) useProfiles.setState({ list: [{ id: MAIN, n: "Me", a: 0 }], active: MAIN, chosen: false, settled: false, kidsAllow: [], kidsBlock: [] });
    return;
  }
  const list = listFrom(s.items);
  const cur = stored(s.items).current?.meta;
  const kids = { kidsAllow: cur?.ka || [], kidsBlock: cur?.kb || [] };
  const st = useProfiles.getState();
  const known = !!list.find((p) => p.id === st.active);
  if (!st.settled) {
    if (!s.items.length && !s.lastSync) return useProfiles.setState({ list, ...kids });
    // When the app opens: ask only if there are two or more (a profile added elsewhere later asks next time).
    return useProfiles.setState({ list, ...kids, settled: true, active: known ? st.active : MAIN, chosen: list.length < 2 });
  }
  // This device's profile deleted elsewhere: ask again (with only one left, that's who it is).
  useProfiles.setState({ list, ...kids, ...(known ? {} : { active: MAIN, chosen: list.length < 2 }) });
});

// ---- changing the list ---------------------------------------------------------------------

/** Everything kept in the list's message; what isn't given stays as it is. */
async function save(list: Profile[], kids: { ka?: string[]; kb?: string[] } = {}) {
  requireOnline();
  const { backend } = useLibrary.getState();
  if (!backend) throw new Error("Sign in first.");
  const st = useProfiles.getState();
  const ka = kids.ka ?? st.kidsAllow;
  const kb = kids.kb ?? st.kidsBlock;
  const meta: FileMeta = { v: 1, k: "profiles", p: "/", pr: list, at: Date.now() };
  if (ka.length) meta.ka = ka;
  if (kb.length) meta.kb = kb;
  if (META_TAG.length + JSON.stringify(meta).length > 3900) throw new Error("That's more than the profiles list can keep. Take a few titles off the kids lists.");
  const { all } = stored(useLibrary.getState().items);
  const item = await backend.addMarker(meta);
  // An old list that fails to delete is harmless: the newest one wins.
  if (all.length) await backend.remove(all).catch(() => {});
  replaceItems([item], all);
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 8);
const clean = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, 20);

export async function pinHash(id: string, pin: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${NS}:${id}:${pin}`));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
export const pinOk = async (p: Profile, pin: string) => !p.pin || (await pinHash(p.id, pin)) === p.pin;

const setAge = (p: Profile, age: number | undefined) => {
  if (p.kid && (age === 6 || age === 13)) p.age = age;
  else delete p.age;
};

export async function addProfile(input: { name: string; avatar: number; kid?: boolean; age?: number; pin?: string }): Promise<Profile> {
  const list = useProfiles.getState().list;
  if (list.length >= MAX_PROFILES) throw new Error(`Up to ${MAX_PROFILES} profiles.`);
  const n = clean(input.name);
  if (!n) throw new Error("Give the profile a name.");
  if (list.some((p) => p.n.toLowerCase() === n.toLowerCase())) throw new Error(`There's already a profile called ${n}.`);
  const p: Profile = { id: newId(), n, a: input.avatar };
  if (input.kid) p.kid = 1;
  setAge(p, input.age);
  if (input.pin) p.pin = await pinHash(p.id, input.pin);
  await save([...list, p]);
  return p;
}

/** Change a profile; `pin: ""` removes its PIN. */
export async function updateProfile(id: string, patch: { name?: string; avatar?: number; kid?: boolean; age?: number; pin?: string }) {
  const list = useProfiles.getState().list;
  const cur = list.find((p) => p.id === id);
  if (!cur) throw new Error("That profile is gone. It may have been deleted on another device.");
  const next: Profile = { ...cur };
  if (patch.name !== undefined) {
    const n = clean(patch.name);
    if (!n) throw new Error("Give the profile a name.");
    if (list.some((p) => p.id !== id && p.n.toLowerCase() === n.toLowerCase())) throw new Error(`There's already a profile called ${n}.`);
    next.n = n;
  }
  if (patch.avatar !== undefined) next.a = patch.avatar;
  if (patch.kid !== undefined) {
    if (patch.kid && id === MAIN) throw new Error("The first profile can't be a kids profile.");
    if (patch.kid) next.kid = 1;
    else delete next.kid;
  }
  if (patch.age !== undefined || !next.kid) setAge(next, patch.age ?? next.age);
  if (patch.pin !== undefined) {
    if (patch.pin) next.pin = await pinHash(id, patch.pin);
    else delete next.pin;
  }
  await save(list.map((p) => (p.id === id ? next : p)));
}

/** Delete a profile (not the first). Its progress isn't wiped from every video; it's just never read again. */
export async function deleteProfile(id: string) {
  if (id === MAIN) throw new Error("The first profile can't be deleted.");
  const list = useProfiles.getState().list;
  await save(list.filter((p) => p.id !== id));
  try {
    localStorage.removeItem(`${NS}-watch.${id}`);
    localStorage.removeItem(`${NS}-time-${id}`);
    localStorage.removeItem(`${NS}-channels-${id}`);
    localStorage.removeItem(`${NS}-doze-${id}`);
  } catch {
    /* nothing kept here */
  }
}

/**
 * For kids profiles: "allow" shows a title whatever its rating (home videos have none), "hide" keeps
 * it out, `null` goes back to its rating.
 */
export async function setForKids(titleId: string, how: "allow" | "hide" | null) {
  const { list, kidsAllow, kidsBlock } = useProfiles.getState();
  const ka = kidsAllow.filter((x) => x !== titleId);
  const kb = kidsBlock.filter((x) => x !== titleId);
  if (how === "allow") ka.push(titleId);
  if (how === "hide") kb.push(titleId);
  await save(list, { ka, kb });
}
