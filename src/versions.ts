/**
 * Versions: the same movie or episode stored more than once (1080p and 4K, a re-upload). Which
 * files count as the same, what each one is ("4K · HDR · Blu-ray · HEVC"), and which one plays.
 * Pure: the library passes in this device's choices and what it can play.
 */
import type { CloudFile } from "@core/types";
import { parseName } from "./parse";

export interface VersionInfo {
  /** Picture height class: 2160, 1080, 720, 576, 480. */
  res?: number;
  codec?: "HEVC" | "H.264" | "AV1";
  hdr?: boolean;
  source?: string;
  /** 10-bit H.264 ("Hi10P"): few devices decode it. */
  tenBit?: boolean;
  /** "4K · HDR · Blu-ray · HEVC" */
  label: string;
}

const heightClass = (h: number) => (h >= 1500 ? 2160 : h >= 900 ? 1080 : h >= 650 ? 720 : h >= 520 ? 576 : 480);

export function versionInfo(f: Pick<CloudFile, "name" | "media">): VersionInfo {
  const n = f.name.replace(/[._]/g, " ");
  // Wide films (1920×800) are still 1080p: the width says so.
  const h = f.media?.h && f.media?.w ? Math.max(f.media.h, Math.round((f.media.w * 9) / 16)) : f.media?.h;
  const res = h ? heightClass(h)
    : /\b(2160p|4k|uhd)\b/i.test(n) ? 2160 : /\b1080[pi]\b/i.test(n) ? 1080 : /\b720p\b/i.test(n) ? 720 : /\b576p\b/i.test(n) ? 576 : /\b480p\b/i.test(n) ? 480 : undefined;
  const codec = /\b(x265|h ?265|hevc)\b/i.test(n) ? "HEVC" : /\bav1\b/i.test(n) ? "AV1" : /\b(x264|h ?264|avc)\b/i.test(n) ? "H.264" : undefined;
  const hdr = /\b(hdr10\+?|hdr|dv|dovi|dolby ?vision)\b/i.test(n);
  const source = /\bremux\b/i.test(n) ? "REMUX" : /\b(blu ?ray|bdrip|brrip|bd ?rip)\b/i.test(n) ? "Blu-ray" : /\b(web ?dl|web ?rip|web)\b/i.test(n) ? "WEB" : /\bhdtv\b/i.test(n) ? "TV" : /\bdvd(rip)?\b/i.test(n) ? "DVD" : undefined;
  const tenBit = /\b(10 ?bit|hi10p?)\b/i.test(n) && codec !== "HEVC" && codec !== "AV1";
  const label = [res === 2160 ? "4K" : res ? `${res}p` : "", hdr ? "HDR" : "", source || "", codec || "", tenBit ? "10-bit" : ""].filter(Boolean).join(" · ");
  return { res, codec, hdr, source, tenBit, label };
}

/**
 * How good a copy is here: sharper first, but never one this device probably can't decode (HEVC
 * in most browsers, 10-bit H.264 almost anywhere) over one it can.
 */
export function versionScore(f: Pick<CloudFile, "name" | "media" | "size">, canHevc: boolean): number {
  const i = versionInfo(f);
  let s = (i.res || 900) * 10 + (i.hdr ? 50 : 0) + (i.source === "REMUX" ? 30 : i.source === "Blu-ray" ? 20 : i.source === "WEB" ? 10 : 0);
  if (i.codec === "HEVC" && !canHevc) s -= 100000;
  if (i.tenBit) s -= 100000;
  return s + Math.min(f.size / 1e9, 99) / 100; // bigger file (more detail) breaks ties
}

/** Parts, samples and extras are never versions of anything ("CD1", "Part 2", "Sample", "Trailer"). */
export function isExtra(name: string) {
  const n = name.replace(/[._]/g, " ");
  return /\b(cd|disc|disk|part|pt)\s?-?\s?\d{1,2}\b/i.test(n) || /\b(sample|trailer|teaser|extras?|featurettes?|behind the scenes|deleted scenes|bonus|making of|interview|recap|ova|oad|ncop|nced)\b/i.test(n);
}

/** Lengths agree (both known): within 2 minutes or 3%. */
export function sameLength(a?: number, b?: number) {
  if (!a || !b) return undefined;
  return Math.abs(a - b) <= Math.max(120, 0.03 * Math.max(a, b));
}

const normTitle = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const manualId = (f: CloudFile) => f.parts[0]?.meta?.md?.tm;

/**
 * Two movie files (already found under the same name and year) are copies of one movie: neither
 * is a part or extra, they don't carry different TMDB matches set by hand, and their lengths
 * agree; when a length isn't known, the titles in the file names must agree too (a folder's name
 * covers everything in it).
 */
export function sameMovie(a: CloudFile, b: CloudFile) {
  if (isExtra(a.name) || isExtra(b.name)) return false;
  const ta = manualId(a), tb = manualId(b);
  if (ta && tb && ta !== tb) return false;
  const len = sameLength(a.media?.dur, b.media?.dur);
  if (len !== undefined) return len;
  const na = normTitle(parseName(a.name).title || ""), nb = normTitle(parseName(b.name).title || "");
  return !!na && na === nb;
}

/** Two files of one episode number are copies: neither is an extra, and their lengths agree when known. */
export function sameEpisode(a: CloudFile, b: CloudFile) {
  if (isExtra(a.name) || isExtra(b.name)) return false;
  return sameLength(a.media?.dur, b.media?.dur) !== false;
}

/**
 * Byte-for-byte the same file (safe to remove one without asking which): the same checksum; with
 * no checksum on one of them, the same name and size. Both complete (no missing parts).
 */
export function sameBytes(a: CloudFile, b: CloudFile) {
  if (a.missing.length || b.missing.length) return false;
  if (a.hash && b.hash) return a.hash === b.hash;
  return a.name.toLowerCase() === b.name.toLowerCase() && a.size === b.size;
}

export interface PickOpts {
  /** Picked on this device for this movie or episode (a file key). */
  chosen?: string;
  canHevc: boolean;
  /** Downloaded to this device, and whether the device is offline now. */
  downloaded?: Set<string>;
  offline?: boolean;
}

/** Which copy plays: a complete one (no missing parts); offline, a downloaded one; then the one picked here; then the best for this device. */
export function pickVersion<T extends { file: CloudFile }>(copies: T[], o: PickOpts): T {
  const whole = copies.filter((c) => !c.file.missing.length);
  if (whole.length) copies = whole;
  if (o.offline && o.downloaded) {
    const d = copies.filter((c) => o.downloaded!.has(c.file.key));
    if (d.length) copies = d;
  }
  const chosen = o.chosen && copies.find((c) => c.file.key === o.chosen);
  if (chosen) return chosen;
  return [...copies].sort((a, b) => versionScore(b.file, o.canHevc) - versionScore(a.file, o.canHevc) || a.file.date - b.file.date || a.file.key.localeCompare(b.file.key))[0];
}
