/** Imports a screen runs (from Nimbus, from a chat, the first-run finds), for the progress pill. */
import { create } from "zustand";

export interface ImportJob { label: string; doneLabel: string; done: number; total?: number; startedAt: number }
/** Imports run by a screen (from Nimbus, from a chat, the first-run finds): they report here. */
export const useImports = create<{ jobs: Record<string, ImportJob>; ended: Record<string, boolean> }>(() => ({ jobs: {}, ended: {} }));

/** Start showing an import; feed it the importer's steps, and end it when it returns or fails. */
export function trackImport(label: string, doneLabel: string) {
  const id = Math.random().toString(36).slice(2, 10);
  const set = (j: Partial<ImportJob>) => useImports.setState((s) => ({ jobs: { ...s.jobs, [id]: { ...s.jobs[id], ...j } } }));
  set({ label, doneLabel, done: 0, startedAt: Date.now() });
  return {
    step: (_text: string, done?: number, total?: number) => done != null && set({ done, total }),
    end: (ok: boolean) =>
      useImports.setState((s) => {
        const jobs = { ...s.jobs };
        delete jobs[id];
        return { jobs, ended: { ...s.ended, [id]: ok } };
      }),
  };
}

