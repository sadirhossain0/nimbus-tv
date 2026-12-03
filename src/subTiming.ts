/**
 * Subtitles out of sync: move every line earlier or later (VTT text in, VTT text out, so it works
 * for both the browser's player and the lines drawn over Android's). The choice is remembered per
 * subtitle file on this device. Pure apart from the storage helpers.
 */
import { NS } from "@config";

const STAMP = /(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{3})/g;

const fmt = (sec: number) => {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}.${p(ms % 1000, 3)}`;
};

/** Every cue `sec` seconds later (negative: earlier). Lines pushed before 0:00 start at 0:00. */
export function shiftVtt(vtt: string, sec: number): string {
  if (!sec) return vtt;
  return vtt
    .split("\n")
    .map((line) =>
      line.includes("-->")
        ? line.replace(STAMP, (_m, h, mm, ss, ms) => fmt(Number(h || 0) * 3600 + Number(mm) * 60 + Number(ss) + Number(ms) / 1000 + sec))
        : line,
    )
    .join("\n");
}

/** "In sync", "0.5 s later", "1.25 s earlier". */
export function offsetLabel(sec: number): string {
  if (!sec) return "In sync";
  const n = Math.abs(sec).toFixed(2).replace(/\.?0+$/, "");
  return `${n} s ${sec > 0 ? "later" : "earlier"}`;
}

/** One press of Earlier / Later. */
export const OFFSET_STEP = 0.25;
const MAX = 120;
export const clampOffset = (sec: number) => Math.round(Math.max(-MAX, Math.min(MAX, sec)) * 100) / 100;

// ---- remembered per subtitle file ----------------------------------------------------------

const KEY = `${NS}-sub-offsets`;
const KEEP = 500;

function readAll(): Record<string, [number, number]> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export function subOffset(fileKey: string): number {
  const v = readAll()[fileKey];
  return Array.isArray(v) && typeof v[0] === "number" ? v[0] : 0;
}

export function saveSubOffset(fileKey: string, sec: number) {
  const all = readAll();
  if (sec) all[fileKey] = [sec, Date.now()];
  else delete all[fileKey];
  const keys = Object.keys(all);
  if (keys.length > KEEP) keys.sort((a, b) => all[a][1] - all[b][1]).slice(0, keys.length - KEEP).forEach((k) => delete all[k]);
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage blocked: this visit only */
  }
}
