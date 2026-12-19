/**
 * What a title page says about a title at a glance: quality badges from its files ("4K", "HDR",
 * "5.1"), the facts row (year, length, age rating, genres) and who made it. Pure.
 */
import type { Info, Person } from "./tmdb";
import type { Title, Video } from "./model";
import { versionInfo } from "./versions";

/** Badges for the copies of a video: the best picture and sound any of them has. Only what we know. */
export function qualityBadges(videos: Video[]): string[] {
  const files = videos.flatMap((v) => [v.file, ...(v.versions || []).map((c) => c.file)]);
  if (!files.length) return [];
  const infos = files.map((f) => versionInfo(f));
  const res = Math.max(0, ...infos.map((i) => i.res || 0));
  const names = files.map((f) => f.name.replace(/[._]/g, " "));
  const out: string[] = [];
  if (res >= 2160) out.push("4K");
  else if (res >= 1080) out.push("HD");
  if (names.some((n) => /\b(dv|dovi|dolby ?vision)\b/i.test(n))) out.push("Dolby Vision");
  else if (infos.some((i) => i.hdr)) out.push("HDR");
  // "DDP5.1", "AAC 5.1", "TrueHD.7.1" ("." already a space): the channels, not a year or a number.
  const ch = (c: string) => names.some((n) => new RegExp(`(?:^|\\D)${c} 1(?:$|\\D)`).test(n));
  if (ch("7")) out.push("7.1");
  else if (ch("5")) out.push("5.1");
  if (names.some((n) => /\batmos\b/i.test(n))) out.push("Atmos");
  return out;
}

/** An age rating to show: the US one, else the UK one, else any. */
export function ageRating(info?: Info) {
  const c = info?.certs;
  if (!c) return undefined;
  return c.US || c.GB || Object.values(c).find(Boolean) || undefined;
}

/** "2010", "2h 28m" or "3 seasons", "PG-13", "Action, Science Fiction". */
export function factBits(t: Title, info: Info | undefined, runtime: (v: Video) => number, fmt: (s: number) => string): string[] {
  const bits: string[] = [];
  const y = t.year || info?.year;
  if (y) bits.push(String(y));
  if (t.kind === "show") bits.push(t.seasons.length > 1 ? `${t.seasons.length} seasons` : `${t.videos.length} episode${t.videos.length === 1 ? "" : "s"}`);
  else {
    const d = info?.runtime ? info.runtime * 60 : t.videos[0] ? runtime(t.videos[0]) : 0;
    if (d) bits.push(fmt(d));
  }
  const age = ageRating(info);
  if (age) bits.push(age);
  if (info?.genres.length) bits.push(info.genres.slice(0, 3).join(", "));
  else bits.push({ movies: "Movie", series: "TV series", anime: "Anime", unsorted: "Unsorted" }[t.cat]);
  return bits;
}

/** Who made it, grouped: [["Director", [..]], ["Writers", [..]]]. Shows: creators. */
export function crewGroups(info?: Info): [string, Person[]][] {
  const crew = info?.crew || [];
  const groups: [string, Person[]][] = [];
  const add = (label: string, plural: string, test: (job: string) => boolean) => {
    const ps = crew.filter((p) => (p.job || "").split(", ").some(test));
    if (ps.length) groups.push([ps.length > 1 ? plural : label, ps]);
  };
  add("Director", "Directors", (j) => j === "Director");
  add("Creator", "Creators", (j) => j === "Creator");
  add("Writer", "Writers", (j) => j === "Writer" || j === "Novel" || j === "Author");
  return groups;
}
