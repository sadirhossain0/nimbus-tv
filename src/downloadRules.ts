/**
 * Download manager rules: whether a download may start (storage limit, space left on the device),
 * and which downloads go to keep a show within its limit. Pure, tested in tests/downloadRules.test.ts.
 */

export const GB = 1e9;
/** Keep this much free on the device for everything else. */
export const RESERVE = 1 * GB;

export interface Room {
  /** Bytes downloaded now. */
  used: number;
  /** Bytes this download still needs. */
  need: number;
  /** The limit set in Downloads (0: none). */
  limit: number;
  /** Space the device says is left for the app (undefined: not known). */
  free?: number;
}

/** Undefined when it can start; otherwise why it waits, in plain words. */
export function whyWait(r: Room): string | undefined {
  if (r.limit && r.used + r.need > r.limit) return `Over your ${fmtGB(r.limit)} download limit`;
  if (r.free !== undefined && r.need + RESERVE > r.free) return "This device is almost full";
  return undefined;
}

export function fmtGB(n: number) {
  if (n < GB) return `${Math.round(n / 1e6)} MB`;
  const g = n / GB;
  return `${g >= 10 || Number.isInteger(g) ? g.toFixed(0) : g.toFixed(1)} GB`;
}

export interface Ep {
  key: string;
  /** Order in the show (season, episode). */
  order: number;
  watched: boolean;
}

/**
 * A show over its limit: the watched episodes to remove, earliest first, until it fits. Unwatched
 * ones are never removed: they're what you downloaded it for.
 */
export function overShow(downloaded: Ep[], limit: number): string[] {
  if (!limit || downloaded.length <= limit) return [];
  const extra = downloaded.length - limit;
  return downloaded.filter((e) => e.watched).sort((a, b) => a.order - b.order).slice(0, extra).map((e) => e.key);
}

/** How many more episodes of a show may download (Infinity: no limit). */
export function showRoom(downloadedCount: number, limit: number) {
  return limit ? Math.max(0, limit - downloadedCount) : Infinity;
}
