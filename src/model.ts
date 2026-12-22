/**
 * The media library: turns stored files into titles (movies and shows) with episodes,
 * artwork, subtitles and watch progress.
 *
 * Layout in the Telegram channel (folders are Nimbus folders, kept in each file's caption):
 *   /Movies/<Title (Year)>/<file>          /TV Series/<Show>/Season 1/<file>          /Anime/<Show>/<file>
 * Anything else (e.g. /Downloads from the downloader bot) shows under "Unsorted" until moved.
 * Artwork and trickplay sheets live in /.art and point at their video with meta "as".
 */
import { baseName } from "@core/meta";
import type { AssetInfo, CloudFile } from "@core/types";
import { isVideoName, parseName, seasonFromFolder, subtitleLanguage, titleFromFolder } from "./parse";
import type { Progress } from "./progress";
import { pickVersion, sameEpisode, sameMovie } from "./versions";

type Position = Progress;

export type Cat = "movies" | "series" | "anime" | "unsorted";

export const CATS: { key: Exclude<Cat, "unsorted">; label: string; folder: string }[] = [
  { key: "movies", label: "Movies", folder: "/Movies" },
  { key: "series", label: "TV Series", folder: "/TV Series" },
  { key: "anime", label: "Anime", folder: "/Anime" },
];

export const ART_FOLDER = "/.art";

export interface Asset {
  file: CloudFile;
  info: AssetInfo;
}

export interface Art {
  thumb?: CloudFile;
  backdrop?: CloudFile;
  trick: Asset[];
  subs: Asset[];
  /** Picture fingerprint of the start and end, for finding intros and credits (skips.ts). */
  fp?: CloudFile;
}

export interface Video {
  file: CloudFile;
  /** Stable id used by artwork: md.id, or the file key. */
  ref: string;
  season?: number;
  episode?: number;
  name: string;
  art: Art;
  /** Subtitle files stored next to the video. */
  sidecars: { file: CloudFile; lang: string; label: string }[];
  progress?: Position;
  /**
   * Other copies of this movie or episode (1080p and 4K, a re-upload); this one is the one that
   * plays here. Its progress is the newest of all of them (watching belongs to the movie, not the file).
   */
  versions?: Video[];
  /** With versions: this file's own saved position (`progress` is the newest of all copies). */
  fileProgress?: Position;
}

export interface Title {
  id: string;
  cat: Cat;
  name: string;
  year?: number;
  kind: "movie" | "show";
  videos: Video[];
  seasons: number[];
  added: number;
  /** Most recent watch activity in this title. */
  lastWatched: number;
  /** Ids from before copies of a movie were grouped (things kept under them are still found). */
  legacyIds?: string[];
  /** Grouped movies: each copy's own id from before grouping, by file key (the id it falls back to if the others go). */
  copyIds?: Record<string, string>;
}

/** This device's say in which copy plays. */
export interface LibraryOpts {
  /** Picked by hand, by versionKey. */
  chosen?: Record<string, string>;
  /** Can play HEVC (the app's own player, or a browser that can). */
  canHevc?: boolean;
  /** Downloaded to this device, and offline now (then a downloaded copy plays). */
  downloaded?: Set<string>;
  offline?: boolean;
  /** Whose progress: the first profile's is `wp`, others' are under `wpp`. */
  profile?: string;
}

/** Where this file itself was left (not the newest of its copies). */
export const ownProgress = (v: Video) => ("fileProgress" in v ? v.fileProgress : v.progress);
/** A video and its other copies. */
export const copiesOf = (v: Video): Video[] => [v, ...(v.versions || [])];
/** Every file of a title, every copy included. */
export const allVideos = (t: Title): Video[] => t.videos.flatMap(copiesOf);
/** Where a choice of copy is kept: the movie, or one episode of a show. */
export const versionKey = (t: Title, v: Video) => (t.kind === "movie" ? t.id : `${t.id}#${v.season ?? 1}:${v.episode ?? v.file.key}`);
/** The video with this file key (any copy), and the movie or episode it's a copy of. */
export function findVideo(t: Title | undefined, key: string): { video: Video; main: Video } | undefined {
  for (const main of t?.videos || []) for (const video of copiesOf(main)) if (video.file.key === key) return { video, main };
  return undefined;
}

function catOf(folder: string): Cat {
  const top = folder.split("/").filter(Boolean)[0]?.toLowerCase() || "";
  if (/^(movies?|films?)$/.test(top)) return "movies";
  if (/^(tv ?series|tv ?shows?|series|shows|tv)$/.test(top)) return "series";
  if (/^anime$/.test(top)) return "anime";
  return "unsorted";
}

/** For telling titles apart: case, accents and punctuation don't count ("Shōgun" = "Shogun"). */
export const norm = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();

/** Merge the position saved on this device with the one synced through Telegram (newest wins). */
function progressOf(file: CloudFile, localAll: Record<string, Progress>, profile = "main"): Position | undefined {
  const local = localAll[file.key];
  const meta = file.parts[0]?.meta;
  const wp = profile === "main" ? meta?.wp : meta?.wpp?.[profile];
  const remote = wp ? { t: wp[0], d: wp[1], at: wp[2] } : undefined;
  if (!local) return remote;
  if (!remote) return local;
  return (remote.at || 0) > (local.at || 0) ? remote : local;
}

export const isFinished = (p?: Position) => !!p && p.d > 0 && (p.t / p.d > 0.92 || p.d - p.t < 30);
export const isStarted = (p?: Position) => !!p && p.t > 20 && !isFinished(p);
/**
 * Something watched or started, as opposed to nothing or an "unwatched" mark. Marking unwatched saves
 * an empty position (no duration) newer than the old one, so it also wins on other devices and over Trakt.
 */
export const hasWatched = (p?: Position): p is Position => !!p?.at && p.d > 0;
/** Every movie or episode of the title finished. */
export const titleWatched = (t: Title) => t.videos.length > 0 && t.videos.every((v) => isFinished(v.progress));
/** How long a video runs (s), when known. Watched marks for never-played files store 1 s, which isn't a runtime. */
export const runtimeOf = (v: Video) => {
  const d = v.progress?.d || 0;
  return d > 1 ? d : v.file.media?.dur || 0;
};

export function buildLibrary(files: CloudFile[], localProgress: Record<string, Progress> = {}, opts: LibraryOpts = {}): Title[] {
  const live = files.filter((f) => !f.trashed);

  // Artwork and subtitle assets, by the video they belong to.
  const assets = new Map<string, Asset[]>();
  for (const f of live) {
    const as = f.parts[0]?.meta?.as;
    if (!as) continue;
    if (!assets.has(as.of)) assets.set(as.of, []);
    assets.get(as.of)!.push({ file: f, info: as });
  }

  // Loose subtitle files, by folder.
  const subsByFolder = new Map<string, CloudFile[]>();
  for (const f of live) {
    if (f.parts[0]?.meta?.as || !/\.(srt|vtt)$/i.test(f.name)) continue;
    if (!subsByFolder.has(f.folder)) subsByFolder.set(f.folder, []);
    subsByFolder.get(f.folder)!.push(f);
  }

  const titles = new Map<string, Title>();
  for (const f of live) {
    if (f.parts[0]?.meta?.as) continue;
    if (f.folder.startsWith("/.")) continue;
    if (!(f.category === "video" || isVideoName(f.name))) continue;
    if (f.missing.length && f.partCount > 1 && f.missing.length === f.partCount) continue;

    const cat = catOf(f.folder);
    const md = f.parts[0]?.meta?.md || {};
    const parsed = parseName(f.name);
    const segs = f.folder.split("/").filter(Boolean);
    // Folder right under the category names the title ("/TV Series/Dark/Season 1" → "Dark").
    const titleFolder = cat !== "unsorted" ? segs[1] : undefined;
    const fromFolder = titleFolder ? titleFromFolder(titleFolder) : undefined;
    const seasonFolder = segs.length > 2 ? seasonFromFolder(segs[segs.length - 1]) : undefined;

    const season = md.s ?? parsed.season ?? seasonFolder;
    const episode = md.e ?? parsed.episode;
    const isEpisode = episode !== undefined && (cat !== "movies");
    const kind: Title["kind"] = cat === "series" || cat === "anime" || isEpisode ? "show" : "movie";
    const name = md.t || (kind === "show" ? fromFolder?.title || parsed.title : fromFolder?.title || parsed.title) || f.name;
    const year = md.y ?? (kind === "movie" ? fromFolder?.year ?? parsed.year : fromFolder?.year);

    const id = kind === "movie" ? `${cat}:m:${norm(name)}:${year || ""}:${md.id || f.key}` : `${cat}:s:${norm(name)}`;
    let t = titles.get(id);
    if (!t) {
      t = { id, cat, name, year, kind, videos: [], seasons: [], added: f.date, lastWatched: 0 };
      titles.set(id, t);
    }
    t.added = Math.max(t.added, f.date);
    if (!t.year && year) t.year = year;

    const ref = md.id || f.key;
    const list = [...(assets.get(ref) || []), ...(md.id ? assets.get(f.key) || [] : [])];
    const art: Art = { trick: [], subs: [] };
    for (const a of list) {
      if (a.info.k === "thumb") art.thumb = a.file;
      else if (a.info.k === "backdrop") art.backdrop = a.file;
      else if (a.info.k === "trick") art.trick.push(a);
      else if (a.info.k === "sub") art.subs.push(a);
      else if (a.info.k === "fp") art.fp = a.file;
    }
    art.trick.sort((a, b) => (a.info.i || 0) - (b.info.i || 0));

    const base = f.name.replace(/\.[^.]+$/, "").toLowerCase();
    const sidecars = (subsByFolder.get(f.folder) || [])
      .filter((s) => {
        const sb = s.name.toLowerCase();
        // Same base name, or the only video in its folder.
        return sb.startsWith(base) || live.filter((x) => x.folder === f.folder && (x.category === "video" || isVideoName(x.name))).length === 1;
      })
      .map((s) => ({ file: s, ...subtitleLanguage(s.name) }));

    const progress = progressOf(f, localProgress, opts.profile);
    if (hasWatched(progress)) t.lastWatched = Math.max(t.lastWatched, progress.at);
    t.videos.push({
      file: f, ref, season: kind === "show" ? season ?? 1 : undefined, episode: kind === "show" ? episode : undefined,
      name: md.en || parsed.episodeName || (kind === "show" ? (episode !== undefined ? `Episode ${episode}` : baseName(f.name)) : name),
      art, sidecars, progress,
    });
  }

  const out = groupVersions([...titles.values()], opts);
  for (const t of out) {
    t.videos.sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 1e9) - (b.episode ?? 1e9) || a.file.name.localeCompare(b.file.name));
    t.seasons = [...new Set(t.videos.map((v) => v.season).filter((s): s is number => s !== undefined))].sort((a, b) => a - b);
  }
  return out.sort((a, b) => b.added - a.added);
}

const oldest = (vs: Video[]) => vs.reduce((a, b) => (b.file.date < a.file.date || (b.file.date === a.file.date && b.file.key < a.file.key) ? b : a));

/**
 * Copies of one movie become one title, copies of one episode one entry (Unsorted stays as it is:
 * sorting works file by file). A grouped movie keeps the id its oldest copy always had, so a film
 * stored once keeps the same id it had before versions existed, and adding a copy changes nothing.
 */
function groupVersions(list: Title[], o: LibraryOpts): Title[] {
  const out: Title[] = [];
  const byBase = new Map<string, Title[][]>();
  for (const t of list) {
    if (t.kind !== "movie" || t.cat === "unsorted") {
      out.push(t);
      continue;
    }
    const base = `${t.cat}:m:${norm(t.name)}:${t.year || ""}`;
    const clusters = byBase.get(base) || [];
    const same = clusters.find((c) => c.every((x) => x.videos.every((a) => t.videos.every((b) => sameMovie(a.file, b.file)))));
    if (same) same.push(t);
    else clusters.push([t]);
    byBase.set(base, clusters);
  }
  for (const [base, clusters] of byBase) {
    const first = (c: Title[]) => oldest(c.flatMap((t) => t.videos));
    clusters.sort((a, b) => first(a).file.date - first(b).file.date || first(a).file.key.localeCompare(first(b).file.key));
    for (const c of clusters) {
      if (c.length === 1) {
        out.push(c[0]);
        continue;
      }
      const lead = c.find((t) => t.videos.includes(first(c)))!;
      const t: Title = {
        ...lead,
        videos: c.flatMap((x) => x.videos),
        added: Math.max(...c.map((x) => x.added)),
        lastWatched: Math.max(...c.map((x) => x.lastWatched)),
        year: lead.year ?? c.find((x) => x.year)?.year,
        legacyIds: c.filter((x) => x !== lead).map((x) => x.id),
        copyIds: Object.fromEntries(c.flatMap((x) => x.videos.map((v) => [v.file.key, x.id]))),
      };
      out.push(t);
    }
  }
  for (const t of out) {
    if (t.cat === "unsorted" || t.videos.length < 2) continue;
    // Movies: every file is a copy (grouped above). Shows: files of the same episode number.
    const slots: Video[][] = [];
    if (t.kind === "movie") slots.push(t.videos);
    else {
      const byEp = new Map<string, Video[][]>();
      for (const v of t.videos) {
        if (v.episode === undefined) {
          slots.push([v]);
          continue;
        }
        const k = `${v.season ?? 1}:${v.episode}`;
        const groups = byEp.get(k) || [];
        const g = groups.find((x) => x.every((y) => sameEpisode(y.file, v.file)));
        if (g) g.push(v);
        else groups.push([v]);
        byEp.set(k, groups);
      }
      for (const groups of byEp.values()) slots.push(...groups);
    }
    t.videos = slots.map((slot) => {
      if (slot.length === 1) return slot[0];
      const main = pickVersion(slot, { chosen: o.chosen?.[versionKey(t, slot[0])], canHevc: !!o.canHevc, downloaded: o.downloaded, offline: o.offline });
      const newest = slot.filter((v) => v.progress?.at).sort((a, b) => (b.progress!.at || 0) - (a.progress!.at || 0))[0];
      return { ...main, progress: newest?.progress ?? main.progress, fileProgress: main.progress, versions: slot.filter((v) => v !== main) };
    });
  }
  return out;
}

export interface Up {
  video: Video;
  /** resume: continue this video · next: the episode after the last one finished · start: from the top · done: all watched */
  how: "resume" | "next" | "start" | "done";
}

/** Where to pick up a title. */
export function nextUp(t: Title): Up {
  const watched = t.videos.filter((v) => hasWatched(v.progress)).sort((a, b) => (b.progress!.at || 0) - (a.progress!.at || 0));
  const last = watched[0];
  if (!last) return { video: t.videos[0], how: "start" };
  if (isStarted(last.progress)) return { video: last, how: "resume" };
  if (isFinished(last.progress)) {
    const i = t.videos.indexOf(last);
    for (let j = i + 1; j < t.videos.length; j++) if (!isFinished(t.videos[j].progress)) return { video: t.videos[j], how: "next" };
    return { video: t.videos[0], how: "done" };
  }
  return { video: last, how: "start" };
}

/** The "Continue watching" row: unfinished videos and next episodes, most recent first. */
export function continueWatching(titles: Title[], hidden: (t: Title) => boolean = () => false) {
  const out: { title: Title; up: Up }[] = [];
  for (const t of titles) {
    if (!t.lastWatched || hidden(t)) continue;
    const up = nextUp(t);
    if (up.how === "resume" || up.how === "next") out.push({ title: t, up });
  }
  return out.sort((a, b) => b.title.lastWatched - a.title.lastWatched);
}

export function episodeLabel(v: Video) {
  if (v.episode === undefined) return "";
  return `S${v.season ?? 1}:E${v.episode}`;
}

export function fmtDuration(sec: number) {
  if (!sec || !isFinite(sec)) return "";
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function fmtTime(sec: number) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(s).padStart(2, "0")}`;
}
