/**
 * Sort downloads in bulk: waiting videos grouped by show, what a selection files, and a batch that
 * can be stopped, waits when Telegram asks, and keeps going past a file that can't be filed.
 * No app state here (the filing itself is passed in), so it can be tested.
 */
import { norm, type Video } from "./model";
import { parseName } from "./parse";
import type { Guess } from "./sortGuess";

export interface Group {
  key: string;
  videos: Video[];
  /** The group's guess (a show's: the first episode's). undefined: still working it out; null: no idea. */
  guess: Guess | null | undefined;
}

/**
 * One group per show and season ("Pokémon · DP: Galactic Battles", 53 episodes), so fixing the
 * show or season once fixes them all. Episodes whose season is in question group by what the name
 * said ("Orange Islands"). Films and videos without a guess stand alone. In list order.
 */
export function groupWaiting(list: Video[], guesses: Record<string, Guess | null | undefined>): Group[] {
  const out: Group[] = [];
  const at = new Map<string, Group>();
  for (const v of list) {
    const g = guesses[v.file.key];
    const key =
      g?.kind === "show"
        ? `show:${g.tm ?? norm(g.title)}:${g.cat}:${g.seasonAsk ? `?${norm(g.part || "")}` : g.season ?? 1}`
        : `v:${v.file.key}`;
    const had = at.get(key);
    if (had) had.videos.push(v);
    else {
      const grp = { key, videos: [v], guess: g };
      at.set(key, grp);
      out.push(grp);
    }
  }
  return out;
}

/** The episode as the name has it ("- 100"), not as counted into a suggested season. */
const ownEpisode = (v: Video, g: Guess | null | undefined) => {
  const p = parseName(v.file.name);
  return { episode: p.episode ?? g?.episode, episodeName: p.episodeName ?? g?.episodeName };
};

/**
 * What one video of a group gets when the group is filed as `base`: the group's show, category and
 * season, its own episode. `season` set means the season was chosen here (so the episode is the
 * name's own number, not one counted from the start of the show).
 */
export function memberGuess(base: Guess, v: Video, own: Guess | null | undefined, season?: number): Guess {
  if (base.kind !== "show") return { ...base, sure: true };
  const sameShow = own?.kind === "show" && own.season === base.season && !season;
  const ep = sameShow ? { episode: own!.episode, episodeName: own!.episodeName } : ownEpisode(v, own);
  return { ...base, ...ep, season: season ?? base.season, seasonAsk: undefined, sure: true };
}

export interface Plan {
  items: { v: Video; g: Guess }[];
  /** No guess at all. */
  noGuess: number;
  /** A show whose season couldn't be worked out. */
  needSeason: number;
  /** Still being worked out. */
  pending: number;
}

/** "File as suggested" for these videos: every one with a guess, except a season in question. */
export function planSuggested(videos: Video[], guesses: Record<string, Guess | null | undefined>): Plan {
  const plan: Plan = { items: [], noGuess: 0, needSeason: 0, pending: 0 };
  for (const v of videos) {
    const g = guesses[v.file.key];
    if (g === undefined) plan.pending++;
    else if (g === null) plan.noGuess++;
    else if (g.seasonAsk) plan.needSeason++;
    else plan.items.push({ v, g: { ...g, sure: true } });
  }
  return plan;
}

/** "3 had no guess and 2 need a season, so they're still here." */
export function skippedText(p: Pick<Plan, "noGuess" | "needSeason">) {
  const parts: string[] = [];
  if (p.noGuess) parts.push(`${p.noGuess} had no guess`);
  if (p.needSeason) parts.push(`${p.needSeason} need${p.needSeason === 1 ? "s" : ""} a season`);
  if (!parts.length) return "";
  return `${parts.join(" and ")}, so ${p.noGuess + p.needSeason === 1 ? "it's" : "they're"} still here.`;
}

/** Errors about this one file: the rest can still be filed. */
export const fileProblem = (m: string) => /caption|too much text|vault|MESSAGE_(ID_INVALID|EDIT_TIME_EXPIRED|AUTHOR_REQUIRED)|MEDIA_CAPTION_TOO_LONG|shared with you|can't be/i.test(m);

export interface BatchState {
  total: number;
  done: number;
  /** Couldn't be filed: stays in the list with its reason. */
  failed: { key: string; name: string; why: string }[];
  /** Telegram asked to wait (seconds), else 0. */
  waiting: number;
  /** Why the whole batch stopped early (offline…), if it did. */
  stopped?: string;
}

export interface BatchDeps<U> {
  /** File one video; returns what Undo needs. */
  file: (v: Video, g: Guess) => Promise<U>;
  sleep: (ms: number) => Promise<void>;
  stop: () => boolean;
  progress: (s: BatchState) => void;
  message?: (e: any) => string;
}

/**
 * File these one by one. Telegram asking to slow down: wait as long as it says, then the same file
 * again. A file that can't be filed (caption too long…): noted, the rest continue. Anything else
 * (offline, signed out): stop there. Stop is checked between files. Returns what was filed.
 */
export async function runBatch<U>(items: { v: Video; g: Guess }[], d: BatchDeps<U>): Promise<{ filed: U[]; state: BatchState }> {
  const s: BatchState = { total: items.length, done: 0, failed: [], waiting: 0 };
  const filed: U[] = [];
  const msg = d.message || ((e: any) => String(e?.errorMessage || e?.message || e));
  // A fresh copy each time (a screen watching for changes sees the new failures).
  const tell = () => d.progress({ ...s, failed: [...s.failed] });
  tell();
  for (let i = 0; i < items.length; i++) {
    if (d.stop()) break;
    const { v, g } = items[i];
    try {
      filed.push(await d.file(v, g));
      s.done++;
    } catch (e: any) {
      const secs = Number(e?.seconds);
      if (secs > 0) {
        // Count down so the screen can say how long; Stop still works while waiting.
        for (let left = secs; left > 0 && !d.stop(); left--) {
          s.waiting = left;
          tell();
          await d.sleep(1000);
        }
        s.waiting = 0;
        if (!d.stop()) i--;
      } else {
        const m = msg(e);
        if (fileProblem(m)) {
          s.failed.push({ key: v.file.key, name: v.file.name, why: m });
          s.done++;
        } else {
          s.stopped = m;
          tell();
          break;
        }
      }
    }
    tell();
  }
  return { filed, state: { ...s, failed: [...s.failed] } };
}
