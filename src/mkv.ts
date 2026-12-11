/**
 * Reads the text subtitle tracks inside an MKV file (SRT/UTF-8, ASS/SSA, WebVTT) and returns
 * them as WebVTT, because browsers don't show subtitles embedded in MKV. Image subtitles
 * (PGS/VobSub) are skipped. Reads the file in large windows, skipping video and audio data.
 */

export interface MkvTrack {
  number: number;
  type: number; // 1 video, 2 audio, 17 subtitle
  codec: string;
  lang: string;
  name?: string;
  forced?: boolean;
}

export interface MkvSubtitle {
  lang: string;
  label: string;
  vtt: string;
  cues: number;
}

const ID = {
  Segment: 0x18538067, Info: 0x1549a966, TimecodeScale: 0x2ad7b1, Tracks: 0x1654ae6b, TrackEntry: 0xae,
  TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86, Language: 0x22b59c, LanguageIETF: 0x22b59d, Name: 0x536e,
  FlagForced: 0x55aa, Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b,
};
const MASTER = new Set([ID.Segment, ID.Info, ID.Tracks, ID.TrackEntry, ID.Cluster, ID.BlockGroup]);
const WINDOW = 4 * 1024 * 1024;

/** A file on this device (Blob), or any source that reads byte ranges (a video in Telegram). */
export interface ByteSource {
  size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

class Reader {
  buf = new Uint8Array(0);
  start = 0; // file offset of buf[0]
  constructor(private blob: ByteSource, private window = WINDOW) {}
  get size() {
    return this.blob.size;
  }
  async ensure(pos: number, n: number) {
    if (pos >= this.start && pos + n <= this.start + this.buf.length) return true;
    if (pos >= this.blob.size) return false;
    const end = Math.min(this.blob.size, pos + Math.max(this.window, n));
    this.buf = new Uint8Array(await this.blob.slice(pos, end).arrayBuffer());
    this.start = pos;
    return pos + n <= end;
  }
  byte(pos: number) {
    return this.buf[pos - this.start];
  }
  bytes(pos: number, n: number) {
    return this.buf.subarray(pos - this.start, pos - this.start + n);
  }
}

/** Element id (marker bits kept) or size (marker removed). */
async function vint(r: Reader, pos: number, keepMarker: boolean): Promise<{ value: number; len: number; unknown: boolean } | null> {
  if (!(await r.ensure(pos, 1))) return null;
  const first = r.byte(pos);
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || !(await r.ensure(pos, len))) return null;
  let value = keepMarker ? first : first & (0xff >> len);
  let allOnes = value === (0xff >> len);
  for (let i = 1; i < len; i++) {
    const b = r.byte(pos + i);
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }
  return { value, len, unknown: !keepMarker && allOnes };
}

const uint = (b: Uint8Array) => b.reduce((v, x) => v * 256 + x, 0);
const str = (b: Uint8Array) => new TextDecoder().decode(b).replace(/\0+$/, "");

function vttTime(ms: number) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const x = Math.floor(ms % 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(x).padStart(3, "0")}`;
}

function cleanText(codec: string, text: string) {
  let t = text;
  if (/ASS|SSA/.test(codec)) {
    // "ReadOrder,Layer,Style,Name,MarginL,MarginR,MarginV,Effect,Text"
    const parts = t.split(",");
    t = parts.length > 8 ? parts.slice(8).join(",") : t;
    t = t.replace(/\{[^}]*\}/g, "").replace(/\\N/gi, "\n").replace(/\\h/g, " ");
  }
  return t.replace(/-->/g, "→").trim();
}

const LANG: Record<string, string> = {
  eng: "English", en: "English", spa: "Spanish", es: "Spanish", fre: "French", fra: "French", fr: "French", ger: "German", deu: "German", de: "German",
  ita: "Italian", it: "Italian", por: "Portuguese", pt: "Portuguese", jpn: "Japanese", ja: "Japanese", kor: "Korean", ko: "Korean",
  chi: "Chinese", zho: "Chinese", zh: "Chinese", ara: "Arabic", ar: "Arabic", hin: "Hindi", hi: "Hindi", ben: "Bengali", bn: "Bengali",
  rus: "Russian", ru: "Russian", tur: "Turkish", tr: "Turkish", ind: "Indonesian", id: "Indonesian", und: "Subtitles",
};

export async function readMkvSubtitles(blob: Blob, onProgress?: (p: number) => void): Promise<{ tracks: MkvTrack[]; subtitles: MkvSubtitle[] }> {
  const r = new Reader(blob);
  const tracks: MkvTrack[] = [];
  let scale = 1_000_000; // ns per timecode unit
  const subs = new Map<number, { start: number; end?: number; text: string }[]>();
  let clusterTime = 0;
  let wanted = new Set<number>();
  let tracksSeen = false;

  // Walk elements; masters are entered, everything else skipped (except what we need).
  const ends: number[] = [];
  let pos = 0;
  let cur: Partial<MkvTrack> | null = null;
  // Absolute start is fixed when the block is read: a later cluster changes clusterTime.
  let group: { track: number; start: number; data: Uint8Array; dur?: number } | null = null;
  let lastReport = 0;

  const finishGroup = () => {
    if (group && wanted.has(group.track)) {
      const list = subs.get(group.track)!;
      const start = group.start;
      list.push({ start, end: group.dur !== undefined ? start + (group.dur * scale) / 1e6 : undefined, text: str(group.data) });
    }
    group = null;
  };

  while (pos < r.size) {
    while (ends.length && pos >= ends[ends.length - 1]) {
      const closed = ends.pop();
      if (cur && ends.length < 3) {
        // leaving a TrackEntry
      }
      void closed;
    }
    const id = await vint(r, pos, true);
    if (!id) break;
    const sz = await vint(r, pos + id.len, false);
    if (!sz) break;
    const dataPos = pos + id.len + sz.len;
    const size = sz.unknown ? r.size - dataPos : sz.value;
    const end = dataPos + size;

    if (id.value === ID.TrackEntry) {
      if (cur?.number) tracks.push(cur as MkvTrack);
      cur = { lang: "eng", codec: "" };
    }
    if (id.value === ID.Cluster) {
      if (cur?.number) {
        tracks.push(cur as MkvTrack);
        cur = null;
      }
      if (!tracksSeen) {
        tracksSeen = true;
        wanted = new Set(tracks.filter((t) => t.type === 17 && /^S_TEXT\/(UTF8|ASS|SSA|WEBVTT)/.test(t.codec)).map((t) => t.number));
        if (!wanted.size) break; // no text subtitles: no need to read the rest
        for (const n of wanted) subs.set(n, []);
      }
    }
    if (id.value === ID.BlockGroup) finishGroup();

    if (MASTER.has(id.value)) {
      ends.push(end);
      pos = dataPos;
      continue;
    }

    const small = size <= 64;
    if (small && (await r.ensure(dataPos, size))) {
      const b = r.bytes(dataPos, size);
      switch (id.value) {
        case ID.TimecodeScale: scale = uint(b); break;
        case ID.TrackNumber: if (cur) cur.number = uint(b); break;
        case ID.TrackType: if (cur) cur.type = uint(b); break;
        case ID.CodecID: if (cur) cur.codec = str(b); break;
        case ID.Language: if (cur) cur.lang = str(b); break;
        case ID.LanguageIETF: if (cur) cur.lang = str(b); break;
        case ID.Name: if (cur) cur.name = str(b); break;
        case ID.FlagForced: if (cur) cur.forced = uint(b) === 1; break;
        case ID.Timecode: clusterTime = uint(b); break;
        case ID.BlockDuration: if (group) group.dur = uint(b); break;
      }
    } else if (id.value === ID.Name && cur && (await r.ensure(dataPos, size))) {
      cur.name = str(r.bytes(dataPos, size));
    }

    if (id.value === ID.SimpleBlock || id.value === ID.Block) {
      const tn = await vint(r, dataPos, false);
      if (tn && wanted.has(tn.value) && (await r.ensure(dataPos, size))) {
        const b = r.bytes(dataPos, size);
        const rel = (b[tn.len] << 8) | b[tn.len + 1];
        const time = rel > 0x7fff ? rel - 0x10000 : rel;
        const data = b.slice(tn.len + 3);
        const start = ((clusterTime + time) * scale) / 1e6;
        if (id.value === ID.Block) group = { track: tn.value, start, data };
        else {
          finishGroup(); // a Block still waiting for its BlockGroup to end (another track's cue)
          group = { track: tn.value, start, data };
          finishGroup();
        }
      }
    }

    pos = end;
    if (onProgress && pos - lastReport > 32 * 1024 * 1024) {
      lastReport = pos;
      onProgress(pos / r.size);
    }
  }
  finishGroup();
  if (cur?.number && !tracks.includes(cur as MkvTrack)) tracks.push(cur as MkvTrack);

  const subtitles: MkvSubtitle[] = [];
  for (const t of tracks) {
    const list = subs.get(t.number);
    if (!list?.length) continue;
    list.sort((a, b) => a.start - b.start);
    const lines = ["WEBVTT", ""];
    list.forEach((c, i) => {
      const end = c.end ?? Math.min(c.start + 4000, list[i + 1]?.start ?? c.start + 4000);
      const text = cleanText(t.codec, c.text);
      if (!text) return;
      lines.push(`${vttTime(c.start)} --> ${vttTime(Math.max(end, c.start + 300))}`, text, "");
    });
    const lang = (t.lang || "und").toLowerCase();
    const label = (t.name && t.name.trim()) || (LANG[lang] || LANG[lang.slice(0, 2)] || lang) + (t.forced ? " (forced)" : "");
    subtitles.push({ lang: lang.length === 3 && LANG[lang] ? lang : lang, label, vtt: lines.join("\n"), cues: list.length });
  }
  onProgress?.(1);
  return { tracks, subtitles };
}

// ---- chapters --------------------------------------------------------------------------------

export interface Chapter {
  /** Seconds. */
  start: number;
  end?: number;
  title: string;
}

const CH = {
  EBML: 0x1a45dfa3, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac, Chapters: 0x1043a770,
  EditionEntry: 0x45b9, ChapterAtom: 0xb6, TimeStart: 0x91, TimeEnd: 0x92, Hidden: 0x98, Display: 0x80, ChapString: 0x85,
};

/** Calls `fn` for each element in [pos, end). */
async function each(r: Reader, pos: number, end: number, fn: (id: number, data: number, size: number) => Promise<void | boolean>) {
  while (pos < end) {
    const id = await vint(r, pos, true);
    if (!id) return;
    const sz = await vint(r, pos + id.len, false);
    if (!sz) return;
    const data = pos + id.len + sz.len;
    const size = sz.unknown ? end - data : sz.value;
    if ((await fn(id.value, data, size)) === false) return;
    pos = data + size;
  }
}

async function readBytes(r: Reader, pos: number, size: number) {
  return (await r.ensure(pos, size)) ? r.bytes(pos, size) : new Uint8Array(0);
}

async function parseChapters(r: Reader, pos: number, size: number): Promise<Chapter[]> {
  const out: Chapter[] = [];
  const atom = async (p: number, n: number) => {
    const c: Chapter & { hidden?: boolean } = { start: 0, title: "" };
    await each(r, p, p + n, async (id, d, s) => {
      if (id === CH.TimeStart) c.start = uint(await readBytes(r, d, s)) / 1e9;
      else if (id === CH.TimeEnd) c.end = uint(await readBytes(r, d, s)) / 1e9;
      else if (id === CH.Hidden) c.hidden = uint(await readBytes(r, d, s)) === 1;
      else if (id === CH.Display && !c.title) {
        await each(r, d, d + s, async (id2, d2, s2) => {
          if (id2 === CH.ChapString && !c.title) c.title = str(await readBytes(r, d2, s2)).trim();
        });
      }
    });
    if (!c.hidden) out.push({ start: c.start, end: c.end, title: c.title });
  };
  let editions = 0;
  await each(r, pos, pos + size, async (id, d, s) => {
    if (id !== CH.EditionEntry) return;
    if (editions++) return false; // the first (default) edition is enough
    await each(r, d, d + s, async (id2, d2, s2) => {
      if (id2 === CH.ChapterAtom) await atom(d2, s2);
    });
  });
  return out.sort((a, b) => a.start - b.start);
}

/**
 * The chapters of an MKV file (title and start, and end when the file has it). Reads only the
 * file's header, plus the chapter list when it sits after the video (found through the SeekHead).
 */
export async function readMkvChapters(src: ByteSource): Promise<Chapter[]> {
  const r = new Reader(src, 512 * 1024);
  let segData = -1;
  let segEnd = 0;
  // Top level: the EBML header, then the Segment.
  await each(r, 0, src.size, async (id, d, s) => {
    if (id === ID.Segment) {
      segData = d;
      segEnd = Math.min(src.size, d + s);
      return false;
    }
    if (id !== CH.EBML) return false; // not an MKV file
  });
  if (segData < 0) return [];
  let found: Chapter[] | null = null;
  let seekTo = -1;
  await each(r, segData, segEnd, async (id, d, s) => {
    if (id === CH.Chapters) {
      found = await parseChapters(r, d, s);
      return false;
    }
    if (id === CH.SeekHead) {
      await each(r, d, d + s, async (id2, d2, s2) => {
        if (id2 !== CH.Seek) return;
        let sid = 0;
        let spos = -1;
        await each(r, d2, d2 + s2, async (id3, d3, s3) => {
          if (id3 === CH.SeekID) sid = uint(await readBytes(r, d3, s3));
          else if (id3 === CH.SeekPosition) spos = uint(await readBytes(r, d3, s3));
        });
        if (sid === CH.Chapters && spos >= 0) seekTo = segData + spos;
      });
    }
    if (id === ID.Cluster) return false; // the video starts: chapters, if any, come later
  });
  if (found) return found;
  if (seekTo > 0 && seekTo < src.size) {
    let later: Chapter[] = [];
    await each(r, seekTo, Math.min(src.size, seekTo + 16), async (id, d, s) => {
      if (id === CH.Chapters) later = await parseChapters(r, d, s);
      return false;
    });
    return later;
  }
  return [];
}

// ---- titles written inside the file (what Plex reads besides the name) -------------------------

export interface FileTitles {
  /** The file's own title (MKV Info Title, MP4 ©nam): often "Show - 05" or the film's name. */
  title?: string;
  /** Show, season, episode and episode name, when tagged (MKV Tags, MP4 tvsh/tvsn/tves/tven). */
  show?: string;
  season?: number;
  episode?: number;
  episodeName?: string;
  year?: number;
}

const TG = {
  Info: 0x1549a966, Title: 0x7ba9, Tags: 0x1254c367, Tag: 0x7373, Targets: 0x63c0, TargetTypeValue: 0x68ca,
  SimpleTag: 0x67c8, TagName: 0x45a3, TagString: 0x4487,
};

async function parseTags(r: Reader, pos: number, size: number, out: FileTitles) {
  await each(r, pos, pos + size, async (id, d, s) => {
    if (id !== TG.Tag) return;
    let level = 50;
    const tags: Record<string, string> = {};
    await each(r, d, d + s, async (id2, d2, s2) => {
      if (id2 === TG.Targets) {
        await each(r, d2, d2 + s2, async (id3, d3, s3) => {
          if (id3 === TG.TargetTypeValue) level = uint(await readBytes(r, d3, s3));
        });
      } else if (id2 === TG.SimpleTag) {
        let name = "";
        let value = "";
        await each(r, d2, d2 + s2, async (id3, d3, s3) => {
          if (id3 === TG.TagName) name = str(await readBytes(r, d3, s3)).trim().toUpperCase();
          else if (id3 === TG.TagString) value = str(await readBytes(r, d3, s3)).trim();
        });
        if (name && value) tags[name] = value;
      }
    });
    const num = (v?: string) => (v && /^\d{1,4}$/.test(v) ? Number(v) : undefined);
    if (level >= 70) out.show ??= tags.TITLE;
    else if (level === 60) out.season ??= num(tags.PART_NUMBER);
    else {
      out.episode ??= num(tags.PART_NUMBER);
      if (tags.TITLE && out.show) out.episodeName ??= tags.TITLE;
      out.year ??= num((tags.DATE_RELEASED || "").slice(0, 4));
      // Some tools put the show on the episode's tag.
      out.show ??= tags.SHOW || tags.COLLECTION;
      if (tags.TITLE && !out.show) out.title ??= tags.TITLE;
    }
  });
}

/** Titles an MKV file carries: Info's Title, and the Tags (read through the SeekHead when at the end). */
export async function readMkvTitles(src: ByteSource): Promise<FileTitles> {
  const r = new Reader(src, 256 * 1024);
  const out: FileTitles = {};
  let segData = -1;
  let segEnd = 0;
  await each(r, 0, src.size, async (id, d, s) => {
    if (id === ID.Segment) {
      segData = d;
      segEnd = Math.min(src.size, d + s);
      return false;
    }
    if (id !== CH.EBML) return false;
  });
  if (segData < 0) return out;
  const later: number[] = [];
  let tagsDone = false;
  await each(r, segData, segEnd, async (id, d, s) => {
    if (id === TG.Info) {
      await each(r, d, d + s, async (id2, d2, s2) => {
        if (id2 === TG.Title) out.title = str(await readBytes(r, d2, s2)).trim() || undefined;
      });
    } else if (id === TG.Tags) {
      await parseTags(r, d, s, out);
      tagsDone = true;
    } else if (id === CH.SeekHead) {
      await each(r, d, d + s, async (id2, d2, s2) => {
        if (id2 !== CH.Seek) return;
        let sid = 0;
        let spos = -1;
        await each(r, d2, d2 + s2, async (id3, d3, s3) => {
          if (id3 === CH.SeekID) sid = uint(await readBytes(r, d3, s3));
          else if (id3 === CH.SeekPosition) spos = uint(await readBytes(r, d3, s3));
        });
        if (sid === TG.Tags && spos >= 0) later.push(segData + spos);
      });
    }
    if (id === ID.Cluster) return false;
  });
  if (!tagsDone) {
    for (const at of later) {
      if (at <= 0 || at >= src.size) continue;
      await each(r, at, Math.min(src.size, at + 16), async (id, d, s) => {
        if (id === TG.Tags) await parseTags(r, d, Math.min(s, 1024 * 1024), out);
        return false;
      });
    }
  }
  return out;
}

/** Titles an MP4/MOV carries (iTunes-style atoms in moov/udta/meta/ilst, or moov/udta/©nam). */
export async function readMp4Titles(src: ByteSource): Promise<FileTitles> {
  const out: FileTitles = {};
  const fourcc = (b: Uint8Array) => String.fromCharCode(...b); // box types are bytes ("\u00a9nam"), not UTF-8
  const read = async (pos: number, n: number) => new Uint8Array(await src.slice(pos, Math.min(src.size, pos + n)).arrayBuffer());
  // Walk the top-level boxes with small reads to find moov (it can be before or after the video).
  let pos = 0;
  let moov: [number, number] | null = null;
  for (let i = 0; i < 64 && pos + 8 <= src.size; i++) {
    const h = await read(pos, 16);
    if (h.length < 8) break;
    const dv = new DataView(h.buffer, h.byteOffset, h.length);
    let size = dv.getUint32(0);
    const type = fourcc(h.subarray(4, 8));
    let head = 8;
    if (size === 1 && h.length >= 16) {
      size = Number(dv.getBigUint64(8));
      head = 16;
    } else if (size === 0) size = src.size - pos;
    if (size < head) break;
    if (type === "moov") {
      moov = [pos + head, Math.min(size - head, 8 * 1024 * 1024)];
      break;
    }
    pos += size;
  }
  if (!moov) return out;
  const box = await read(moov[0], moov[1]);
  const dv = new DataView(box.buffer, box.byteOffset, box.length);
  const kids = (from: number, to: number, fn: (type: string, d: number, e: number) => void) => {
    let p = from;
    while (p + 8 <= to) {
      const size = dv.getUint32(p);
      const type = fourcc(box.subarray(p + 4, p + 8));
      if (size < 8 || p + size > to) break;
      fn(type, p + 8, p + size);
      p += size;
    }
  };
  const dataOf = (d: number, e: number) => {
    let v: Uint8Array | null = null;
    kids(d, e, (t, dd, ee) => {
      if (t === "data" && ee - dd >= 8) v = box.subarray(dd + 8, ee);
    });
    return v as Uint8Array | null;
  };
  const text = (b: Uint8Array | null) => (b ? str(b).trim() : "") || undefined;
  const int = (b: Uint8Array | null) => (b && b.length ? b.reduce((v, x) => v * 256 + x, 0) : undefined);
  const ilst = (d: number, e: number) => kids(d, e, (t, dd, ee) => {
    const b = dataOf(dd, ee);
    if (t === "©nam") out.title ??= text(b);
    else if (t === "tvsh") out.show ??= text(b);
    else if (t === "tven") out.episodeName ??= text(b);
    else if (t === "tvsn") out.season ??= int(b);
    else if (t === "tves") out.episode ??= int(b);
    else if (t === "©day") out.year ??= Number(text(b)?.slice(0, 4)) || undefined;
  });
  kids(0, box.length, (t, d, e) => {
    if (t !== "udta") return;
    kids(d, e, (t2, d2, e2) => {
      if (t2 === "meta") kids(d2 + 4, e2, (t3, d3, e3) => { if (t3 === "ilst") ilst(d3, e3); }); // meta has 4 bytes of version/flags
      else if (t2 === "©nam" && e2 - d2 > 4) out.title ??= str(box.subarray(d2 + 4, e2)).trim() || undefined; // QuickTime style: size(2) lang(2) text
    });
  });
  return out;
}

/** Titles inside a video file, by its kind (MKV/WebM or MP4/MOV); nothing for other kinds. */
export async function readFileTitles(src: ByteSource, name: string): Promise<FileTitles> {
  if (/\.(mkv|webm|mka)$/i.test(name)) return readMkvTitles(src);
  if (/\.(mp4|m4v|mov)$/i.test(name)) return readMp4Titles(src);
  return {};
}
