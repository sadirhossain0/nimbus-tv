// Sort downloads in bulk: groups, what "File as suggested" files, and the batch itself.
import type { Video } from "../src/model";
import { groupWaiting, memberGuess, planSuggested, runBatch, skippedText, type BatchState } from "../src/sortBatch";
import type { Guess } from "../src/sortGuess";
import { file } from "./fixtures";
import { done, eq, ok } from "./t";

const vid = (name: string): Video => {
  const f = file(name);
  return { file: f, ref: f.key, name, art: {} as never, sidecars: [] } as Video;
};
const show = (title: string, season: number, episode: number, o: Partial<Guess> = {}): Guess => ({ kind: "show", cat: "anime", title, tm: 60572, season, episode, sure: true, ...o });

(async () => {
  // 250 videos: 233 Galactic Battles episodes, 10 of another season, 4 films, 2 unknown, 1 still working.
  const list: Video[] = [];
  const guesses: Record<string, Guess | null | undefined> = {};
  for (let e = 1; e <= 233; e++) { const v = vid(`[G] Pokemon DP Galactic Battles - ${String(e).padStart(3, "0")}.mkv`); list.push(v); guesses[v.file.key] = show("Pokémon", 12, e); }
  for (let e = 1; e <= 10; e++) { const v = vid(`[G] Pokemon Orange Islands - ${String(e).padStart(2, "0")}.mkv`); list.push(v); guesses[v.file.key] = show("Pokémon", 1, e, { seasonAsk: true, part: "Orange Islands", sure: false }); }
  for (let i = 1; i <= 4; i++) { const v = vid(`Film ${i} (2020).mkv`); list.push(v); guesses[v.file.key] = { kind: "movie", cat: "movies", title: `Film ${i}`, year: 2020, sure: true }; }
  for (let i = 1; i <= 2; i++) { const v = vid(`VID_00${i}.mp4`); list.push(v); guesses[v.file.key] = null; }
  const late = vid("Later.S01E01.mkv"); list.push(late);
  eq(list.length, 250, "250 videos");

  const groups = groupWaiting(list, guesses);
  eq(groups.length, 1 + 1 + 4 + 2 + 1, "one group per show and season; films and unknowns alone");
  eq([groups[0].videos.length, groups[1].videos.length, groups[1].guess?.seasonAsk], [233, 10, true], "233 Galactic Battles episodes in one group; the season-in-question ones in another");
  ok(groups[8].guess === undefined && groups[8].videos[0] === late, "still being worked out: its own group, last as listed");

  const plan = planSuggested(list, guesses);
  eq([plan.items.length, plan.noGuess, plan.needSeason, plan.pending], [237, 2, 10, 1], "Select all, File as suggested: files 237, skips 2 without a guess and 10 needing a season");
  eq(skippedText(plan), "2 had no guess and 10 need a season, so they're still here.", "says how many it skipped");
  eq(skippedText({ noGuess: 1, needSeason: 0 }), "1 had no guess, so it's still here.", "one skipped");
  eq(skippedText({ noGuess: 0, needSeason: 0 }), "", "none skipped: nothing to say");

  // Choosing the season once for the group: each episode keeps its own number.
  const orange = groups[1];
  const picked = orange.videos.map((v) => memberGuess({ ...orange.guess!, season: 2 }, v, guesses[v.file.key], 2));
  eq(picked.map((g) => `${g.season}x${g.episode}`).slice(0, 3), ["2x1", "2x2", "2x3"], "season chosen for the group, episodes from each name");
  ok(picked.every((g) => g.sure && !g.seasonAsk), "…and filed without asking again");
  const op = memberGuess(show("One Piece", 2, 39, { seasonAsk: true }), vid("[G] One Piece - 100.mkv"), show("One Piece", 2, 39, { seasonAsk: true }), 5);
  eq([op.season, op.episode], [5, 100], "a chosen season uses the name's own episode number, not the counted one");
  const film = memberGuess({ kind: "movie", cat: "movies", title: "X", sure: false }, vid("X.mkv"), null);
  ok(film.sure && film.kind === "movie", "a film filed as chosen");

  // The batch.
  const sleep = async () => {};
  let states: BatchState[] = [];
  const items = plan.items.slice(0, 20);
  let calls = 0;
  const r1 = await runBatch(items, {
    file: async (v) => {
      calls++;
      if (calls === 3) throw Object.assign(new Error("FLOOD_WAIT_5"), { seconds: 5 });
      if (v === items[7].v) throw new Error("Too much text for Telegram's caption.");
      return v.file.key;
    },
    sleep, stop: () => false, progress: (s) => states.push(s),
  });
  eq([r1.filed.length, r1.state.done, r1.state.failed.length], [19, 20, 1], "one file can't be filed: noted, the other 19 filed");
  ok(r1.filed.includes(items[2].v.file.key), "after Telegram's wait, the same file again");
  ok(states.some((s) => s.waiting === 5) && states.some((s) => s.waiting === 1), "counts Telegram's wait down");
  eq(r1.state.failed[0].why, "Too much text for Telegram's caption.", "keeps the reason");

  let stopAt = 0;
  const r2 = await runBatch(items, { file: async (v) => { stopAt++; return v.file.key; }, sleep, stop: () => stopAt >= 5, progress: () => {} });
  eq(r2.filed.length, 5, "Stop: finishes the file in hand, files no more");

  const r3 = await runBatch(items, { file: async (v) => { if (v === items[4].v) throw new Error("You're offline"); return v.file.key; }, sleep, stop: () => false, progress: () => {} });
  eq([r3.filed.length, r3.state.stopped], [4, "You're offline"], "offline: stops there, says why");

  let waits = 0;
  const r4 = await runBatch(items.slice(0, 2), { file: async () => { throw Object.assign(new Error("FLOOD"), { seconds: 30 }); }, sleep: async () => { waits++; }, stop: () => waits >= 3, progress: () => {} });
  eq([r4.filed.length, waits], [0, 3], "Stop works during Telegram's wait");
  done();
})();
