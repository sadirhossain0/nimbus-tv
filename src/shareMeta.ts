/**
 * Shared libraries: what a copy in a share's channel says about itself, and what has to change in the
 * channel. Pure functions (no Telegram, no React), used on both sides:
 *  - the owner builds each copy's caption from a short list of fields (where it's filed, its name,
 *    split parts, media details, artwork links) plus the message it was copied from. Watch progress,
 *    favorites, tags, notes, upload-link senders, and anything added to captions later stay behind;
 *  - the friend reads captions through the same list, so nothing else is taken from that channel.
 */
import type { AssetInfo, CloudFile, FileMeta, MediaDetails, RawItem, SkipInfo } from "@core/types";

const MD_KEYS: (keyof MediaDetails)[] = ["id", "t", "y", "s", "e", "en", "tm", "ii", "oc", "sk"];
const AS_KEYS: (keyof AssetInfo)[] = ["of", "k", "i", "iv", "tw", "th", "cols", "rows", "n", "lang", "label"];
/** Artwork kinds a friend needs (fingerprints are only for finding intros, which the copy already has). */
const AS_KINDS = new Set(["thumb", "backdrop", "trick", "sub"]);

function pick<T extends object>(o: T, keys: (keyof T)[]): T {
  const out = {} as T;
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) out[k] = o[k];
  return out;
}

const str = (v: unknown, max = 300) => (typeof v === "string" && v.length <= max ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : undefined);

const pair = (v: unknown): [number, number] | undefined => (Array.isArray(v) && v.length === 2 && v.every((x) => num(x) !== undefined) ? (v as [number, number]) : undefined);

function cleanSk(sk: unknown): SkipInfo | undefined {
  if (!sk || typeof sk !== "object") return undefined;
  const s = sk as any;
  const out = pick({ v: num(s.v) ?? 0, i: pair(s.i), ib: str(s.ib, 8), c: pair(s.c), cb: str(s.cb, 8), n: num(s.n) } as SkipInfo, ["v", "i", "ib", "c", "cb", "n"]);
  return out.i || out.c ? out : undefined;
}

/** Only the allowed fields, each of the expected type (a caption is someone else's text). */
function cleanMd(md: unknown): MediaDetails | undefined {
  if (!md || typeof md !== "object") return undefined;
  const m = md as any;
  const out = pick(
    {
      id: str(m.id, 120), t: str(m.t), y: num(m.y), s: num(m.s), e: num(m.e), en: str(m.en), tm: num(m.tm),
      ii: pair(m.ii),
      oc: num(m.oc),
      sk: cleanSk(m.sk),
    } as MediaDetails,
    MD_KEYS,
  );
  return Object.keys(out).length ? out : undefined;
}

function cleanAs(as: unknown): AssetInfo | undefined {
  if (!as || typeof as !== "object") return undefined;
  const a = as as any;
  if (!str(a.of, 120) || !AS_KINDS.has(a.k)) return undefined;
  return pick(
    {
      of: a.of, k: a.k, i: num(a.i), iv: num(a.iv), tw: num(a.tw), th: num(a.th), cols: num(a.cols), rows: num(a.rows), n: num(a.n),
      lang: str(a.lang, 20), label: str(a.label, 80),
    } as AssetInfo,
    AS_KEYS,
  );
}

/**
 * A copy's details, field by field, in one order (so two captions compare as text). `null` when it
 * isn't a copy (no origin) or isn't readable.
 */
export function cleanShareMeta(meta: FileMeta | null | undefined): FileMeta | null {
  if (!meta || meta.v !== 1) return null;
  if (meta.k === "about") {
    return pick({ v: 1, k: "about", p: "/", o: str(meta.o, 80), n: str(meta.n, 120), at: num(meta.at) } as FileMeta, ["v", "k", "p", "o", "n", "at"]);
  }
  if (meta.k || !str(meta.so, 40) || typeof meta.p !== "string") return null;
  const out: FileMeta = { v: 1, p: meta.p.slice(0, 300) };
  const n = str(meta.n);
  if (n) out.n = n;
  if (str(meta.g, 40) && num(meta.i) !== undefined && num(meta.c) !== undefined) {
    out.g = meta.g;
    out.i = meta.i;
    out.c = meta.c;
    if (num(meta.t) !== undefined) out.t = meta.t;
  }
  const h = str(meta.h, 64);
  if (h) out.h = h;
  const md = cleanMd(meta.md);
  if (md) out.md = md;
  const as = cleanAs(meta.as);
  if (as) out.as = as;
  out.so = meta.so;
  return out;
}

/** The about message of a share's channel: whose it is and what it's called. */
export function aboutOf(items: RawItem[]): { owner?: string; name?: string } | null {
  const about = items.filter((i) => i.meta?.k === "about").sort((a, b) => a.id - b.id)[0];
  if (!about) return null;
  const m = cleanShareMeta(about.meta);
  return { owner: m?.o, name: m?.n };
}

/** A friend's view of a share's channel: the copies only, read through the list, one per original. */
export function readShare(items: RawItem[]): RawItem[] {
  const seen = new Set<string>();
  const out: RawItem[] = [];
  for (const it of [...items].sort((a, b) => a.id - b.id)) {
    if (it.folderMarker) continue;
    const meta = cleanShareMeta(it.meta);
    if (!meta || meta.k || seen.has(meta.so!)) continue;
    seen.add(meta.so!);
    out.push({ ...it, meta, raw: undefined, text: undefined });
  }
  return out;
}

/**
 * The caption of a copy of `part` (a stored message of `file`). `ref` is the id of the video it is or
 * belongs to: a video's copy keeps it as its media id, artwork and subtitles point at it, so they stay
 * linked though every copy has a new message id.
 */
export function copyMeta(part: RawItem, file: CloudFile, ref?: string): { meta: FileMeta; name: string } {
  const base = (part.meta || { v: 1, p: file.folder }) as FileMeta;
  const out: FileMeta = { v: 1, p: base.p || file.folder };
  const n = base.n || (file.partCount === 1 && file.name !== part.name ? file.name : undefined);
  if (n) out.n = n;
  if (base.g && (base.c || 1) > 1) {
    out.g = base.g;
    out.i = base.i || 0;
    out.c = base.c;
    if (base.t) out.t = base.t;
  }
  if (base.h) out.h = base.h;
  const first = part === file.parts[0];
  if (base.as) {
    const as = cleanAs({ ...base.as, of: ref || base.as.of });
    if (as) out.as = as;
  } else if (first && ref) {
    out.md = cleanMd({ ...base.md, id: ref });
  } else if (first && base.md) {
    const md = cleanMd(base.md);
    if (md) out.md = md;
  }
  out.so = `${part.src}:${part.id}`;
  return { meta: cleanShareMeta(out)!, name: n || part.name };
}

export interface Wanted {
  item: RawItem;
  meta: FileMeta;
  name: string;
}

export interface SharePlan {
  add: Wanted[];
  edit: { item: RawItem; want: Wanted }[];
  remove: RawItem[];
}

/**
 * What to change in a share's channel so it holds exactly the wanted copies: missing ones added,
 * changed captions rewritten, and the rest removed (no longer shared, copied twice by two devices at
 * once, or left without a caption by an interrupted copy). The about message stays.
 */
export function planShare(wanted: Map<string, Wanted>, present: RawItem[]): SharePlan {
  const plan: SharePlan = { add: [], edit: [], remove: [] };
  const have = new Map<string, RawItem>();
  for (const it of [...present].sort((a, b) => a.id - b.id)) {
    if (it.meta?.k === "about") continue;
    const meta = cleanShareMeta(it.meta);
    const so = meta?.so;
    if (!meta || !so || !wanted.has(so) || have.has(so)) {
      plan.remove.push(it);
      continue;
    }
    have.set(so, { ...it, meta });
  }
  for (const [so, w] of wanted) {
    const it = have.get(so);
    if (!it) plan.add.push(w);
    else if (JSON.stringify(it.meta) !== JSON.stringify(w.meta)) plan.edit.push({ item: it, want: w });
  }
  return plan;
}
