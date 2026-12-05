/**
 * Watch together. A party is a small Telegram group (one per party, made by whoever starts it); each
 * device in it writes a line when someone plays, pauses or jumps, and everyone's player follows.
 *
 * Lines are read every few seconds (1.5 s while the player is open), and at once when Telegram says
 * something new arrived: the reading is what counts, the live notice only makes it sooner. Lines are
 * taken in Telegram's order, so two people acting at once settle on the later one.
 *
 * Only what people do is sent (play/pause, a jump, another video), never what a player does by itself
 * (loading, the sleep timer, "Are you still watching?"). Whoever started the party also sends where
 * it's playing every 15 s, so a player that drifted catches up.
 */
import { APP_NAME, NS } from "@config";
import { useLibrary } from "@core/library";
import { PARTY_SUFFIX } from "@core/meta";
import type { PartyRef } from "@core/types";
import { PartyEndedError } from "@core/types";
import { create } from "zustand";
import { titlesNow } from "./data";
import { kidNow, kidsMay, kidsRulesNow } from "./kids";
import type { Title, Video } from "./model";
import { current, go, replace } from "./nav";
import { activeProfile, MAIN } from "./profiles";
import { findWhat, follow, sameWhat, sentAt, type Found, type Local, partyText, readParty, type PartyEvent, type Received, type Target, targetAt, type What, whatOf } from "./partyMeta";
import { sharesOf } from "./sharing";
import { useTmdb } from "./tmdb";

export interface PartyInfo extends PartyRef {
  title: string;
  link?: string;
  /** You started it (you end it; your app sends the heartbeat). */
  host: boolean;
  since: number;
}

export interface PartyInvite extends PartyRef {
  title: string;
  date: number;
}

interface PartyState {
  party: PartyInfo | null;
  /** Joined, and waiting to hear what's on. */
  waiting: boolean;
  /** The party's video, and where it is. */
  what: What | null;
  target: Target | null;
  /** Who's in it (by device), from what they sent. */
  people: Record<string, { n: string; seen: number }>;
  /** What someone just did ("Alex paused"), shown for a few seconds. */
  note: { text: string; at: number } | null;
  /** Someone plays a video that isn't in your library. */
  missing: string | null;
  error: string;
  /** Parties you're in but not here (joined in Telegram). */
  invites: PartyInvite[];
}

export const useParty = create<PartyState>(() => ({ party: null, waiting: false, what: null, target: null, people: {}, note: null, missing: null, error: "", invites: [] }));
const S = useParty.getState;
const set = useParty.setState;

const SAVED = `${NS}-party`;
const DEVICE = `${NS}-device`;
/** Parties you started are ended after this long (a forgotten one doesn't stay forever). */
const STALE = 12 * 3600 * 1000;
const HEARTBEAT = 15000;

export function deviceId(): string {
  try {
    let d = localStorage.getItem(DEVICE);
    if (!d) {
      d = Math.random().toString(36).slice(2, 12);
      localStorage.setItem(DEVICE, d);
    }
    return d;
  } catch {
    return "device";
  }
}

/** The name the others see: the watching profile's, or your Telegram first name. */
export function myName(): string {
  const p = activeProfile();
  const acct = useLibrary.getState().account?.name?.split(" ")[0];
  if (p && !(p.id === MAIN && p.n === "Me")) return p.n.slice(0, 40);
  return (acct || "Someone").slice(0, 40);
}

const backend = () => useLibrary.getState().backend;
export const partiesAvailable = () => !!backend()?.createParty;

const myShares = () => sharesOf(useLibrary.getState().items).map((s) => s.def.ch);
const tmOf = (t: Title) => useTmdb.getState().matches[t.id]?.id;

/** Titles the watching profile may see (a kids profile isn't moved to anything else). */
function titles(): Title[] {
  const all = titlesNow();
  if (!kidNow()) return all;
  const rules = kidsRulesNow();
  return all.filter((t) => kidsMay(t, rules));
}

/** Your Telegram account (not in the demo: every demo is "demo", and each is someone else). */
const myAccount = () => {
  const s = useLibrary.getState();
  return s.backend?.kind === "demo" ? undefined : s.account?.id;
};
export const findInLibrary = (w: What): Found | null => findWhat(w, titles(), myShares(), tmOf, myAccount());

export function describe(t: Title, v: Video): What {
  const m = useTmdb.getState().matches[t.id];
  return whatOf(t, v, myShares(), m ? { id: m.id, type: m.type } : undefined, myAccount());
}

// ---- the player ------------------------------------------------------------------------------

export interface PartyPlayer {
  key: string;
  t: Title;
  v: Video;
  local(): Local;
  /** Loaded far enough to be moved (has a duration). */
  ready(): boolean;
  seek(s: number): void;
  play(): void;
  pause(): void;
}

let player: PartyPlayer | null = null;
/**
 * This player shows the party's video (not, say, still the old one when someone put on something
 * you don't have): only then does what you do here go to the party.
 */
function onPartyVideo(p = player): p is PartyPlayer {
  return !!p && (!S().what || partyKey() === p.key);
}
/** The party's video here: your own key when you put it on, else what the others' line points to. */
let ownKey: { w: What; local: string; found: Found } | null = null;
function partyKey(): string | undefined {
  const { what } = S();
  if (!what) return undefined;
  if (ownKey?.w === what) return ownKey.local;
  return findInLibrary(what)?.v.file.key;
}
function partyFound(): Found | null {
  const { what } = S();
  if (!what) return null;
  return ownKey?.w === what ? ownKey.found : findInLibrary(what);
}
/** The party watches this (you put it on): remember it, then describe it for the others. */
function putOn(t: Title, v: Video) {
  const w = describe(t, v);
  // (By the description itself: someone else's line with the same key is another account's file.)
  ownKey = { w, local: v.file.key, found: { t, v } };
  return w;
}
/**
 * Your own state line, sent but not read back from the group yet. Someone else's line read before
 * it came earlier in the group, so yours wins for everyone: it isn't followed (or the two of you
 * would swap places).
 */
let mineSince = 0;
const minePending = () => mineSince > 0 && Date.now() - mineSince < 15000;

/** The party is playing (you pressed play while it plays: you go to where it is). */
export function partyPlaying() {
  const { party, target } = S();
  return !!party && !!target?.pl && onPartyVideo();
}
/** The video the party is opening (so opening it isn't taken for someone picking another video). */
let opening: string | null = null;
let lastFix = 0;

/** Where the player should start when the party opens a video: the party's place. */
export function partyStart(key: string): { at: number; pl: boolean } | undefined {
  const { party, target } = S();
  if (!party || opening !== key || !target) return undefined;
  return { at: targetAt(target, Date.now()), pl: target.pl };
}

/** The player is open (returns: it closed). Opening a video yourself during a party plays it for everyone. */
export function attachPlayer(p: PartyPlayer): () => void {
  player = p;
  if (S().party) {
    const byParty = opening === p.key;
    const same = !!S().what && partyKey() === p.key;
    opening = null;
    whenReady(p, () => {
      if (player !== p) return;
      // Opened by the party, or back to the party's video while it's on: go to where it is.
      // (Nothing played yet: this is where it starts.)
      if ((byParty || same) && S().target) applyTarget(false);
      else {
        // Started (the first play), picked by hand, or the next episode came on: the party watches this now.
        set({ what: putOn(p.t, p.v), missing: null });
        sendState();
      }
    });
    schedule(300);
  }
  return () => {
    if (player === p) player = null;
  };
}

function whenReady(p: PartyPlayer, fn: () => void, tries = 0) {
  if (player !== p) return;
  if (p.ready() || tries > 60) return fn();
  setTimeout(() => whenReady(p, fn, tries + 1), 250);
}

let pendingPl: boolean | undefined;
let pendTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * You played, paused or jumped (in the player). `pl`: playing now, when known before the player says
 * so (a play takes a moment). Sent a quarter of a second later, so a jump and a play go as one.
 */
export function partyLocal(pl?: boolean) {
  if (!S().party || !onPartyVideo()) return;
  if (pl !== undefined) pendingPl = pl;
  clearTimeout(pendTimer);
  pendTimer = setTimeout(() => {
    const p = player;
    if (!p) return;
    const l = p.local();
    const playing = pendingPl ?? !l.paused;
    pendingPl = undefined;
    set({ target: { pl: playing, at: l.time, rx: Date.now(), kind: "st" } });
    send({ ev: "st", pl: playing, at: round(l.time), w: S().what || putOn(p.t, p.v), to: undefined });
  }, 250);
}

const round = (s: number) => Math.round(s * 10) / 10;

function sendState(to?: string) {
  const p = player;
  if (!p || !onPartyVideo(p)) return;
  const l = p.local();
  send({ ev: "st", pl: !l.paused, at: round(l.time), w: S().what || putOn(p.t, p.v), to });
}

/** Move this device to where the party is. `open`: open the party's video if it isn't on. */
function applyTarget(open: boolean, target = S().target) {
  const { what, party } = S();
  if (!party || !what || !target) return;
  const p = player;
  const key = partyKey();
  if (p && key === p.key) {
    if (S().waiting || S().missing) set({ waiting: false, missing: null });
    if (!p.ready()) return;
    const now = Date.now();
    const steps = follow(p.local(), target, now, lastFix);
    if (steps.seek !== undefined) {
      p.seek(steps.seek);
      if (target.kind === "hb") lastFix = now;
    }
    if (steps.play) p.play();
    if (steps.pause) p.pause();
    return;
  }
  if (!open) return;
  const found = partyFound();
  if (!found) {
    set({ missing: what.n });
    return;
  }
  set({ missing: null, waiting: false });
  backToParty(found);
}

/** Open the party's video (from the party bar, or when it changes). */
export function backToParty(found = partyFound()) {
  if (!found) {
    if (S().what) set({ missing: S().what!.n });
    return;
  }
  opening = found.v.file.key;
  const route = { name: "player" as const, titleId: found.t.id, key: found.v.file.key };
  if (current()?.name === "player") replace(route);
  else go(route);
}

/**
 * This player went its own way without telling the others (the sleep timer or "Are you still
 * watching?" paused it): back to where the party is, playing or paused like the party.
 */
export function partyCatchUp() {
  const t = S().target;
  if (S().party && t && player) whenReady(player, () => applyTarget(false, { ...t, kind: "st" }));
}

// ---- reading the group ---------------------------------------------------------------------------

let lastId = 0;
/** The newest state line seen: heartbeats before it are old news. */
let lastSt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let beat: ReturnType<typeof setInterval> | undefined;
let unlisten: (() => void) | null = null;
let reading: Promise<void> | null = null;
let failingSince = 0;
let floodUntil = 0;
/** A hi from someone, answered by anyone if whoever started the party doesn't. */
const unanswered = new Map<string, ReturnType<typeof setTimeout>>();

function schedule(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void read(), ms);
}

async function read() {
  const { party } = S();
  const b = backend();
  if (!party || !b?.partyMessages) return;
  if (reading) return reading;
  reading = (async () => {
    try {
      const first = lastId === 0;
      const msgs = await b.partyMessages!(party, lastId);
      if (S().party?.id !== party.id) return;
      failingSince = 0;
      if (S().error) set({ error: "" });
      for (const m of msgs) {
        if (m.id <= lastId) continue;
        lastId = m.id;
        const e = readParty(m);
        if (e) hear(e, first);
      }
    } catch (e) {
      if (e instanceof PartyEndedError) return void stop("The watch party ended.");
      if (!failingSince) failingSince = Date.now();
      else if (Date.now() - failingSince > 30000) set({ error: "Can't reach Telegram right now. Still trying…" });
    } finally {
      reading = null;
    }
  })();
  await reading;
  if (S().party?.id === party.id) schedule(player ? 1500 : 3000);
}

function note(text: string) {
  set({ note: { text, at: Date.now() } });
}

/** One line from the group. `old`: read on (re)joining, from before you were here: nothing is done about it. */
function hear(e: Received, old: boolean) {
  const me = deviceId();
  if (e.ev === "st") lastSt = Math.max(lastSt, e.id);
  if (e.d === me) {
    if (e.ev === "st" && !nextState) mineSince = 0;
    return;
  }
  const people = { ...S().people };
  if (e.ev === "bye" || e.ev === "end") delete people[e.d];
  else people[e.d] = { n: e.n, seen: Date.now() };
  set({ people });
  switch (e.ev) {
    case "about":
      if (!S().what && e.w) set({ what: e.w });
      return;
    case "hi":
      if (old) return;
      note(`${e.n} joined`);
      if (S().party?.host) sendState(e.d);
      else if (player) {
        // Whoever started it may be away from the player: then someone else answers.
        unanswered.set(e.d, setTimeout(() => {
          unanswered.delete(e.d);
          sendState(e.d);
        }, 4000));
      }
      return;
    case "bye":
      if (!old) note(`${e.n} left`);
      return;
    case "end": {
      // Over, even if read from before (a party picked up after a restart, or offered from Telegram).
      const p = S().party;
      stop(old ? "That watch party has ended." : `${e.n} ended the watch party.`);
      if (p && !p.host) void backend()?.leaveParty?.(p).catch(() => {});
      return;
    }
    case "hb": {
      if (e.id < lastSt || (!old && minePending())) return;
      const t = S().target;
      // A heartbeat doesn't start or stop anyone: it only says where the video is.
      set({ target: { pl: true, at: e.at!, rx: old ? e.date : sentAt(e.date, Date.now()), kind: "hb" } });
      if (!old && t) applyTarget(false);
      return;
    }
    case "st": {
      if (!old && minePending()) return;
      if (e.to && unanswered.size) {
        clearTimeout(unanswered.get(e.to));
        unanswered.delete(e.to);
      }
      const prev = S().target;
      const before = S().what;
      const target: Target = { pl: !!e.pl, at: e.at!, rx: old ? e.date : sentAt(e.date, Date.now()), kind: "st" };
      const changed = !!e.w && (!before || !sameWhat(before, e.w));
      const waiting = S().waiting;
      set({ target, what: e.w || before });
      if (old) return;
      if (changed) note(`${e.n} put on ${e.w!.n}`);
      else if (e.to) {
        /* an answer to someone joining: nothing to say */
      } else if (prev && prev.pl === target.pl) note(`${e.n} jumped to ${clockOf(target.at)}`);
      else note(target.pl ? `${e.n} pressed play` : `${e.n} paused`);
      // A new video, or the first word after joining: open it here too.
      applyTarget(changed || waiting);
      if (changed && S().missing) note(`${e.n} put on ${e.w!.n}, which isn't in your library`);
      return;
    }
  }
}

const clockOf = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}` : `${m}:${String(t % 60).padStart(2, "0")}`;
};

// ---- sending ---------------------------------------------------------------------------------------

let queue: Promise<void> = Promise.resolve();
/** The next state or heartbeat to send: a newer one replaces it (only the latest matters). */
let nextState: PartyEvent | null = null;

function send(e: Omit<PartyEvent, "v" | "d" | "n">) {
  const full = { v: 1, d: deviceId(), n: myName(), ...e } as PartyEvent;
  if (full.to === undefined) delete full.to;
  if (e.ev === "st" || e.ev === "hb") {
    if (e.ev === "hb" && nextState?.ev === "st") return;
    if (e.ev === "st") mineSince = Date.now();
    const waiting = !!nextState;
    nextState = full;
    if (!waiting) queue = queue.then(flush);
  } else queue = queue.then(() => post(full));
}

async function flush() {
  const wait = floodUntil - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const e = nextState;
  nextState = null;
  if (e) await post(e);
}

async function post(e: PartyEvent) {
  const { party } = S();
  const b = backend();
  if (!party || !b?.sendParty) return;
  try {
    await b.sendParty(party, partyText(e, APP_NAME));
  } catch (err: any) {
    if (e.ev === "st" && !nextState) mineSince = 0;
    if (err instanceof PartyEndedError) return void stop("The watch party ended.");
    if (/FLOOD/.test(String(err?.errorMessage || err?.message))) {
      // Telegram says slow down: heartbeats stop for that long; a state waits and goes then.
      floodUntil = Date.now() + (Number(err?.seconds) || 10) * 1000;
      if (e.ev === "st" && !nextState) {
        nextState = e;
        queue = queue.then(flush);
      }
    }
  }
}

// ---- joining, leaving -------------------------------------------------------------------------------

function save(p: PartyInfo | null) {
  try {
    if (p) localStorage.setItem(SAVED, JSON.stringify({ ...p, acct: useLibrary.getState().account?.id }));
    else localStorage.removeItem(SAVED);
  } catch {
    /* private mode */
  }
}

function begin(p: PartyInfo, hello: boolean) {
  stopLoops();
  lastId = 0;
  lastSt = 0;
  lastFix = 0;
  set({ party: p, error: "", missing: null, invites: S().invites.filter((i) => i.id !== p.id) });
  save(p);
  const b = backend();
  unlisten = b?.onParty?.(p, () => schedule(50)) || null;
  beat = setInterval(() => {
    const pl = player;
    if (!S().party?.host || !pl || Date.now() < floodUntil || !onPartyVideo(pl)) return;
    const l = pl.local();
    if (!l.paused && !l.buffering) send({ ev: "hb", pl: true, at: round(l.time) });
  }, HEARTBEAT);
  void read().then(() => {
    if (hello && S().party?.id === p.id) send({ ev: "hi" });
  });
}

function stopLoops() {
  clearTimeout(timer);
  clearTimeout(pendTimer);
  pendingPl = undefined;
  clearInterval(beat);
  unlisten?.();
  unlisten = null;
  for (const t of unanswered.values()) clearTimeout(t);
  unanswered.clear();
  nextState = null;
  mineSince = 0;
}

/** Out of the party on this device (`why`: shown for a moment). */
function stop(why?: string) {
  stopLoops();
  ownKey = null;
  save(null);
  opening = null;
  set({ party: null, waiting: false, what: null, target: null, people: {}, missing: null, error: "", note: why ? { text: why, at: Date.now() } : null });
}

/** Start a party for a video. Returns its invite link. */
export async function startParty(t: Title, v: Video): Promise<PartyInfo> {
  const b = backend();
  if (!b?.createParty) throw new Error("Sign in with Telegram to watch together.");
  if (useLibrary.getState().offline) throw new Error("You're offline. Connect to the internet to watch together.");
  if (S().party) await leaveParty();
  const w = putOn(t, v);
  const about: PartyEvent = { v: 1, ev: "about", d: deviceId(), n: myName(), w };
  const ref = await b.createParty(`${t.name.slice(0, 80)}${PARTY_SUFFIX}`, partyText(about, APP_NAME));
  const p: PartyInfo = { id: ref.id, hash: ref.hash, title: t.name, link: ref.link, host: true, since: Date.now() };
  set({ what: w, target: null, people: {}, waiting: false });
  begin(p, false);
  return p;
}

/** Join with an invite link. */
export async function joinPartyLink(link: string): Promise<PartyInfo> {
  const b = backend();
  if (!b?.joinParty) throw new Error("Sign in with Telegram to watch together.");
  if (useLibrary.getState().offline) throw new Error("You're offline. Connect to the internet to join.");
  const ref = await b.joinParty(link);
  return joinRef(ref, link);
}

/** Join a party you're already in on Telegram (found among your chats). */
export function joinRef(ref: PartyRef & { title: string }, link?: string): PartyInfo {
  if (S().party && S().party!.id !== ref.id) void leaveParty();
  const p: PartyInfo = { id: ref.id, hash: ref.hash, title: ref.title.replace(PARTY_SUFFIX, ""), link, host: false, since: Date.now() };
  set({ what: null, target: null, people: {}, waiting: true });
  begin(p, true);
  return p;
}

/** Leave (or, if you started it, end it for everyone). */
export async function leaveParty() {
  const { party } = S();
  const b = backend();
  if (!party) return;
  const host = party.host;
  // Said in the group first, so the others hear it even before Telegram removes the group.
  await post({ v: 1, ev: host ? "end" : "bye", d: deviceId(), n: myName() }).catch(() => {});
  stop();
  try {
    // The group goes a few seconds later, so the others read "ended" first (a forgotten one goes after 12 h).
    if (host) setTimeout(() => void b?.endParty?.(party).catch(() => {}), 5000);
    else await b?.leaveParty?.(party);
  } catch {
    /* gone already */
  }
}

/** Ignore a party found in Telegram (leave it there). */
export async function declineInvite(id: string) {
  const inv = S().invites.find((i) => i.id === id);
  set({ invites: S().invites.filter((i) => i.id !== id) });
  if (inv) await backend()?.leaveParty?.(inv).catch(() => {});
}

/**
 * Parties you're in on Telegram but not here (you opened a link on your phone): offered to join. Your
 * own parties left from before (over 12 h old) are ended.
 */
export async function lookForParties() {
  const s = useLibrary.getState();
  if (!s.backend?.findParties || s.offline) return;
  try {
    const found = await s.backend.findParties();
    const now = Date.now();
    const invites: PartyInvite[] = [];
    for (const f of found) {
      if (f.id === S().party?.id) continue;
      if (f.mine) {
        if (now - f.date > STALE) await s.backend.endParty?.(f).catch(() => {});
      } else if (now - f.date < STALE) invites.push({ id: f.id, hash: f.hash, title: f.title.replace(PARTY_SUFFIX, ""), date: f.date });
    }
    if (useLibrary.getState().backend === s.backend) set({ invites });
  } catch {
    /* next time */
  }
}

/** Follow the account: pick up a party after a restart, look for invites, end your own old ones. */
export function watchParty() {
  let account = "";
  let looked = false;
  return useLibrary.subscribe((s) => {
    const acct = s.backend ? s.account?.id || "" : "";
    if (acct !== account) {
      account = acct;
      looked = false;
      if (S().party) stop();
      set({ invites: [] });
      if (!acct) return;
      try {
        const saved = JSON.parse(localStorage.getItem(SAVED) || "null");
        if (saved?.id && saved.acct === acct && Date.now() - saved.since < STALE) {
          const { acct: _, ...p } = saved;
          set({ what: null, target: null, people: {}, waiting: !p.host });
          begin(p, true);
        } else save(null);
      } catch {
        save(null);
      }
    }
    if (!s.backend?.findParties || s.offline || !s.lastSync || looked) return;
    looked = true;
    void lookForParties();
  });
}
