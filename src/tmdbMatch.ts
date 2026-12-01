/**
 * Picking the right TMDB entry for a title from search results. Pure (no network) so it can be
 * tested against recorded and live searches. Auto-matches only when confident; otherwise the title
 * stays unmatched and the user picks from the candidates ("Find info").
 */

export interface SearchResult {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  genre_ids?: number[];
  original_language?: string;
  origin_country?: string[];
  popularity?: number;
  vote_count?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string;
}

export const ANIMATION = 16;

/** Lower case, accents and punctuation removed, "&" → "and", leading article dropped. */
export function norm(s: string) {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(the|a|an) /, "");
}

/** What to search for: the parsed title without leftovers like "Season 2" or "Part 1". */
export function cleanQuery(name: string) {
  return name
    .replace(/\b(season|series|s)\s*\d+\b.*$/i, "")
    .replace(/\((19|20)\d{2}\)/g, "")
    .replace(/\s+/g, " ")
    .trim() || name;
}

function similarity(a: string, b: string) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.startsWith(y + " ") || y.startsWith(x + " ")) return 0.85;
  const A = new Set(x.split(" ")), B = new Set(y.split(" "));
  const inter = [...A].filter((w) => B.has(w)).length;
  return inter / Math.max(A.size, B.size);
}

const yearOf = (r: SearchResult) => Number((r.release_date || r.first_air_date || "").slice(0, 4)) || undefined;
const names = (r: SearchResult) => [r.title, r.name, r.original_title, r.original_name].filter(Boolean) as string[];

export interface Pick {
  result: SearchResult;
  score: number;
  confident: boolean;
}

/** Best result and whether it's safe to use without asking. */
export function pickMatch(results: SearchResult[], want: { name: string; year?: number; anime?: boolean }): Pick | null {
  if (!results.length) return null;
  const scored = results.slice(0, 12).map((r, rank) => {
    const sim = Math.max(...names(r).map((n) => similarity(n, want.name)));
    const y = yearOf(r);
    let score = sim;
    if (want.year && y) score += y === want.year ? 0.3 : Math.abs(y - want.year) === 1 ? 0.15 : -0.25;
    if (want.anime) score += (r.genre_ids || []).includes(ANIMATION) || r.original_language === "ja" ? 0.15 : -0.1;
    score += Math.max(0, 0.08 - rank * 0.02); // TMDB's own order means something
    score += Math.min(0.05, Math.log10((r.vote_count || 0) + 1) / 80);
    return { result: r, score, sim, y };
  });
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  const yearOk = !want.year || !best.y || Math.abs(best.y - want.year) <= 1;
  const clear = !second || best.score - second.score > 0.12 || norm(names(second.result)[0] || "") !== norm(names(best.result)[0] || "");
  const confident = best.sim >= 0.85 && yearOk && (clear || !!want.year);
  return { result: best.result, score: best.score, confident };
}
