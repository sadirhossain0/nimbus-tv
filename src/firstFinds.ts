/**
 * Right after the first sign-in the library is empty. Instead of a blank page, look for videos the
 * person already has in Telegram (Saved Messages and Nimbus's storage, then their most recent
 * chats and channels) and offer to bring them in. Copies go to the inbox; the downloads sorter
 * files them into Movies, TV Series and Anime (and asks about the ones it isn't sure of).
 *
 * Only the newest page of each chat is looked at: a movie channel can hold thousands of videos,
 * and "import them?" should mean a known number, not "everything".
 */
import { NS } from "@config";
import { create } from "zustand";
import { trackImport } from "./imports";
import { type Source, INBOX, findSources, importVideos, listVideos } from "./importer";
import { type Find, countOf, newOnes, pickSources } from "./findWords";
export * from "./findWords";

type State = {
  phase: "idle" | "looking" | "found" | "importing" | "done";
  finds: Find[];
  /** Sources the person unticked. */
  skipped: Set<string>;
  step: string;
  imported: number;
  error: string;
};
export const useFirstFinds = create<State>(() => ({ phase: "idle", finds: [], skipped: new Set(), step: "", imported: 0, error: "" }));

const DISMISS = `${NS}-first-finds-dismissed`;
export function dismissed() {
  try {
    return localStorage.getItem(DISMISS) === "1";
  } catch {
    return false;
  }
}
export function dismiss() {
  try {
    localStorage.setItem(DISMISS, "1");
  } catch {
    /* private mode: for this visit only */
  }
  useFirstFinds.setState({ phase: "idle", finds: [] });
}

export async function lookForVideos() {
  if (useFirstFinds.getState().phase !== "idle") return;
  useFirstFinds.setState({ phase: "looking", finds: [], error: "", step: "" });
  let sources: Source[] = [];
  try {
    sources = pickSources(await findSources());
  } catch {
    sources = [];
  }
  const finds: Find[] = [];
  for (const source of sources) {
    useFirstFinds.setState({ step: source.label });
    try {
      const r = await listVideos(source.id);
      const videos = newOnes(r.videos);
      if (videos.length) {
        finds.push({ source, videos, more: !!r.more });
        useFirstFinds.setState({ finds: [...finds] });
      }
    } catch {
      /* a chat that can't be read is just left out */
    }
  }
  useFirstFinds.setState({ phase: "found", finds, step: "" });
}

export function toggleSource(id: string) {
  const skipped = new Set(useFirstFinds.getState().skipped);
  if (skipped.has(id)) skipped.delete(id);
  else skipped.add(id);
  useFirstFinds.setState({ skipped });
}

export const chosenFinds = (s: Pick<State, "finds" | "skipped">) => s.finds.filter((f) => !s.skipped.has(f.source.id));
export async function importFinds() {
  const s = useFirstFinds.getState();
  const finds = chosenFinds(s);
  const total = countOf(finds);
  if (!total) return;
  useFirstFinds.setState({ phase: "importing", imported: 0, error: "" });
  let done = 0;
  const problems: string[] = [];
  const job = trackImport(`Importing ${total} videos`, `${total} videos imported`);
  for (const f of finds) {
    try {
      const before = done;
      done += await importVideos(f.source.id, f.videos, INBOX, (step, d) => {
        useFirstFinds.setState({ step: `${f.source.label}: ${step}`, imported: done });
        if (d != null) job.step(step, before + d, total);
      });
    } catch (e: any) {
      problems.push(`${f.source.label}: ${String(e?.errorMessage || e?.message || e)}`);
    }
    useFirstFinds.setState({ imported: done });
  }
  job.end(done > 0);
  useFirstFinds.setState({ phase: "done", step: "", imported: done, error: problems.join("\n") });
  if (!problems.length) dismiss();
}
