/** Understand video file and folder names: "Show.Name.S01E02.1080p.mkv", "Movie (2019).mp4", "[Grp] Anime - 05.mkv". */

export interface Parsed {
  title: string;
  year?: number;
  season?: number;
  /** The season is in the name ("S02E05", "Title S2 - 05"), not assumed. */
  seasonSaid?: boolean;
  episode?: number;
  /** Words after the episode marker that look like an episode name. */
  episodeName?: string;
}

const QUALITY =
  /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10\+?|hdr|dv|dolby ?vision|x26[45]|h\.?26[45]|hevc|avc|av1|xvid|divx|10bit|8bit|web[- .]?dl|web[- .]?rip|webrip|web|bluray|blu[- .]?ray|bdrip|brrip|dvdrip|dvd|hdtv|hdrip|remux|proper|repack|extended|unrated|imax|remastered|aac(?:2\.0)?|ac3|eac3|dd[p+]?5\.1|ddp|dts(?:-hd)?|truehd|atmos|flac|opus|5\.1|7\.1|2\.0|multi|dual[- .]?audio|subbed|dubbed|esub|nf|amzn|dsnp|hmax|atvp)\b/i;

const VIDEO_EXT = /\.(mkv|mp4|m4v|webm|mov|avi|wmv|flv|ts|m2ts|mpg|mpeg|3gp)$/i;

export const isVideoName = (n: string) => VIDEO_EXT.test(n);
/** Picture tokens a phone, camera or screen recorder can put in a name too ("Trip 2023 1080p", "4K", "HDR"). */
const PICTURE_ONLY = /^(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10\+?|hdr|dv|dolby ?vision|10bit|8bit)$/i;
/** Release sites and groups that put their name in brackets at the end: "Film (2014) [1080p] [YTS.MX]". */
const KNOWN_SOURCE = /\b(yts|yify|rarbg|eztv|ettv|tgx|galaxyrg|galaxytv|psa|pahe|qxr|tigole|megusta)\b/i;
/**
 * The name came from a release: a source, codec or audio tag (WEB-DL, BluRay, x265, DDP5.1…), a
 * leading [Group] or a known release site. A resolution alone ("1080p", "4K") doesn't count.
 */
export const hasReleaseTags = (n: string) => {
  const s = n.replace(/[._]+/g, " ");
  if (/^\s*\[[^\]]+\]/.test(n) || KNOWN_SOURCE.test(s)) return true;
  for (const m of s.matchAll(new RegExp(QUALITY.source, "gi"))) if (!PICTURE_ONLY.test(m[0])) return true;
  return false;
};
/** A season-and-episode marker: S01E02, 1x02, "Season 1 Episode 2". */
export const hasSeasonEpisode = (n: string) => /\bS\d{1,2}\s?E\d{1,3}\b|\b\d{1,2}x\d{2,3}\b|\bSeason\s?\d{1,2}\s?Episode\s?\d{1,3}\b/i.test(n.replace(/[._]+/g, " "));

function clean(s: string) {
  return s
    .replace(/\[[^\]]*\]|\{[^}]*\}/g, " ") // [group] {tags}
    .replace(/[._]+/g, " ")
    .replace(/\s+-\s*$/, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/^[-–\s]+|[-–\s]+$/g, "");
}

function titleCase(s: string) {
  // Leave names that already have capitals alone ("iCarly", "WALL-E").
  if (/[A-Z]/.test(s)) return s;
  return s.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

/** Cut a name at the first quality/release tag. */
function beforeTags(s: string) {
  const m = QUALITY.exec(s);
  return m ? s.slice(0, m.index) : s;
}

/**
 * Anime-style numbering: "Title - 05", "Title - 05v2", "Title Episode 5", "Title E05", "Title Ep 5",
 * "Title - Session 05", and a zero-padded number at the end: "Title 01", "Title 001 [1080p]".
 * Returns [where it starts, the number]. (No regex lookbehind: older TV browsers can't parse it.)
 */
function animeNumber(spaced: string): { index: number; 1: string } | null {
  const m = /\s-\s(\d{1,4})(?:v\d)?(?=\s|$|\s*[([])/.exec(spaced) || /\b(?:Episode|Ep\.?|E)\s?(\d{1,4})\b/i.exec(spaced);
  if (m) return { index: m.index, 1: m[1] };
  // "Cowboy Bebop - Session 05", not the film "Session 9".
  const se = /\bSession\s?(0\d|\d{2,3})\b/i.exec(spaced);
  if (se && se.index > 0) return { index: se.index, 1: se[1] };
  // Not a date's "…2024 03 04": the number must not follow another number.
  const z = /(^|\D)\s(0\d{1,3})(?:v\d)?(?=\s*$|\s*[([])/.exec(beforeTags(spaced));
  if (z) return { index: z.index + z[1].length, 1: z[2] };
  return null;
}

export function parseName(fileName: string): Parsed {
  let base = fileName.replace(VIDEO_EXT, "").replace(/\.(srt|vtt|ass|ssa)$/i, "");
  // Remove the leading [Group] tag common in anime releases, keep the rest.
  base = base.replace(/^\s*\[[^\]]*\]\s*/, "");
  // A site name in front: "www.Site.xyz - Title (2023)…", "Site.com - Title…".
  const TLD = "(?:com|org|net|xyz|to|in|me|io|cc|tv|mx|lt|se|nl|ws|pw|co|info|site|one|lol|vip|zone|biz|club|link|live|pics)";
  base = base.replace(new RegExp(`^\\s*(?:www\\.[\\w-]+\\.${TLD}\\s*-?\\s+|[\\w-]+\\.${TLD}\\s+-\\s+)`, "i"), "");
  const spaced = base.replace(/[._]+/g, " ");

  const ep =
    /\bS(\d{1,2})\s?E(\d{1,3})(?:\s?-?\s?E?\d{1,3})?\b/i.exec(spaced) ||
    /\b(\d{1,2})x(\d{2,3})\b/.exec(spaced) ||
    /\bSeason\s?(\d{1,2})\s?Episode\s?(\d{1,3})\b/i.exec(spaced);
  if (ep) {
    const before = clean(beforeTags(spaced.slice(0, ep.index)));
    const after = clean(beforeTags(spaced.slice(ep.index + ep[0].length)));
    const y = /\((\d{4})\)|\b(19\d\d|20\d\d)\b\s*$/.exec(before);
    const title = clean(y ? before.slice(0, y.index) : before);
    return {
      title: titleCase(title),
      year: y ? Number(y[1] || y[2]) : undefined,
      season: Number(ep[1]),
      seasonSaid: true,
      episode: Number(ep[2]),
      episodeName: after && !/^\d+$/.test(after) ? after : undefined,
    };
  }

  const anime = animeNumber(spaced);
  if (anime && !/\b(19|20)\d\d\b/.test(anime[1])) {
    let before = clean(beforeTags(spaced.slice(0, anime.index)));
    const s = /\bS(?:eason)?\s?(\d{1,2})\s*$/i.exec(before);
    if (s) before = clean(before.slice(0, s.index));
    // "Hunter x Hunter (2011) - 148": the year tells remakes apart.
    const y = /\((19\d\d|20\d\d)\)\s*$/.exec(before);
    if (y) before = clean(before.slice(0, y.index));
    return {
      title: titleCase(before),
      year: y ? Number(y[1]) : undefined,
      season: s ? Number(s[1]) : 1,
      seasonSaid: s ? true : undefined,
      episode: Number(anime[1]),
    };
  }

  // Movie: "Title (2019)" or "Title 2019 1080p"
  const tagless = beforeTags(spaced);
  // (Not a year from the future: "Blade Runner 2049".)
  const years = [...tagless.matchAll(/\(?\b(19[2-9]\d|20[0-4]\d)\b\)?/g)].filter((m) => Number(m[1]) <= new Date().getFullYear() + 1);
  // The last year-looking number is the release year ("2001 A Space Odyssey 1968").
  const y = years.length ? years[years.length - 1] : null;
  if (y && y.index! > 0) {
    return { title: titleCase(clean(tagless.slice(0, y.index))), year: Number(y[1]) };
  }
  return { title: titleCase(clean(tagless)) || clean(base) };
}

/** A folder like "Season 2", "S02", "Staffel 2" → 2. */
export function seasonFromFolder(name: string): number | undefined {
  const m = /^(?:season|series|staffel|saison|temporada|s)\s?(\d{1,2})$/i.exec(name.trim());
  return m ? Number(m[1]) : undefined;
}

/** A folder like "Inception (2010)" → title + year. */
export function titleFromFolder(name: string): { title: string; year?: number } {
  const p = parseName(name + ".mkv");
  return { title: p.title, year: p.year };
}

/** Subtitle language from "Movie.en.srt", "Movie.English.srt", "Movie.pt-BR.forced.srt". */
export function subtitleLanguage(fileName: string): { lang: string; label: string; forced: boolean } {
  const parts = fileName.replace(/\.(srt|vtt|ass|ssa)$/i, "").split(".");
  const forced = parts.some((p) => /^forced$/i.test(p));
  const NAMES: Record<string, string> = {
    en: "English", eng: "English", english: "English", es: "Spanish", spa: "Spanish", spanish: "Spanish",
    fr: "French", fre: "French", fra: "French", french: "French", de: "German", ger: "German", deu: "German", german: "German",
    it: "Italian", ita: "Italian", italian: "Italian", pt: "Portuguese", por: "Portuguese", "pt-br": "Portuguese (Brazil)",
    ja: "Japanese", jpn: "Japanese", japanese: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", chi: "Chinese", zho: "Chinese",
    ar: "Arabic", ara: "Arabic", hi: "Hindi", hin: "Hindi", bn: "Bengali", ben: "Bengali", bangla: "Bengali", ru: "Russian", rus: "Russian",
    tr: "Turkish", tur: "Turkish", id: "Indonesian", ind: "Indonesian", nl: "Dutch", dut: "Dutch", pl: "Polish", pol: "Polish",
  };
  for (let i = parts.length - 1; i > 0; i--) {
    const k = parts[i].toLowerCase();
    if (NAMES[k]) return { lang: k.length === 3 ? k : k.slice(0, 2), label: NAMES[k] + (forced ? " (forced)" : ""), forced };
  }
  return { lang: "und", label: forced ? "Subtitles (forced)" : "Subtitles", forced };
}
