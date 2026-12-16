/**
 * Which bytes of a video a player reads before its first picture, worked out from the file's own
 * first bytes: the start, the index (an MP4's `moov`, wherever it is), and the spot to resume
 * from (an MP4's sample tables, or an MKV's Cues). Pure: tested in tests/openPlan.test.ts.
 */

export const HEAD = 1024 * 1024; // what players read first, measured: chunks 0–1
const MAX_INDEX = 8 * 1024 * 1024;
const TAIL = 512 * 1024;

export type Range = [number, number];

export interface OpenPlan {
  /** Fetch these, in this order, before Play. */
  ranges: Range[];
  kind: "mp4" | "mkv" | "other";
  /** MP4: where the index is (for finding the resume spot). */
  moov?: Range;
  /** MKV: where the Cues start, the Segment's data start, and its time unit (ns). */
  mkv?: { cues?: number; segment: number; scale: number };
}

const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) * 2 ** 32 + u32(b, o + 4);
const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** Top-level boxes: [type, start, end] in file offsets; `end` may be past the buffer. */
function* boxes(b: Uint8Array, from: number, to: number, base = 0): Generator<[string, number, number, number]> {
  let p = from;
  while (p + 8 <= to) {
    let size = u32(b, p);
    const type = fourcc(b, p + 4);
    let head = 8;
    if (size === 1) {
      if (p + 16 > b.length) return;
      size = u64(b, p + 8);
      head = 16;
    } else if (size === 0) size = Infinity; // runs to the end of the file
    if (size < head) return;
    yield [type, base + p, base + p + size, base + p + head];
    p += size;
  }
}

const isMp4 = (b: Uint8Array) => b.length >= 12 && /^(ftyp|moov|free|skip|wide|mdat|styp|pdin)$/.test(fourcc(b, 4));
const isMkv = (b: Uint8Array) => b.length >= 4 && u32(b, 0) === 0x1a45dfa3;

/** The plan for opening a file of `size` bytes whose first bytes are `head`. */
export function planOpen(head: Uint8Array, size: number): OpenPlan {
  const fallback: OpenPlan = { kind: "other", ranges: [[0, Math.min(size, HEAD)], [Math.max(0, size - TAIL), size]] };
  if (isMp4(head)) {
    let next = 0;
    let past = false; // a box runs past the bytes we have (the media data, normally)
    for (const [type, start, end] of boxes(head, 0, head.length)) {
      next = end;
      if (type === "moov") {
        const e = Math.min(size, end);
        if (e - start > MAX_INDEX) return fallback;
        // Index first (moov-first files): the start of the data follows it.
        return { kind: "mp4", moov: [start, e], ranges: [[0, Math.min(size, Math.max(HEAD, e + HEAD / 2))]] };
      }
      if (end > head.length) {
        past = true; // the media data runs past what we have; the index is after it
        break;
      }
    }
    if (!past || !isFinite(next) || next >= size) return fallback;
    // Index at the end (after the media data): fetch from there to the end, if that's not too much.
    if (size - next > MAX_INDEX) return fallback;
    return { kind: "mp4", moov: [next, size], ranges: [[0, Math.min(size, HEAD)], [next, size]] };
  }
  if (isMkv(head)) {
    const m = readMkvHead(head);
    // Matroska/WebM players need only the start to begin; the Cues matter for resuming.
    return m ? { kind: "mkv", mkv: m, ranges: [[0, Math.min(size, HEAD)]] } : { kind: "mkv", ranges: [[0, Math.min(size, HEAD)]] };
  }
  return fallback;
}

// ---- EBML (Matroska / WebM) -----------------------------------------------------------------------

/** A variable-length number at `o`: [value, length]; ids keep their marker bits. */
function vint(b: Uint8Array, o: number, id = false): [number, number] | null {
  const first = b[o];
  if (first === undefined || first === 0) return null;
  let len = 1;
  while (!(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || o + len > b.length) return null;
  let v = id ? first : first & (0xff >> len);
  let allOnes = v === (0xff >> len);
  for (let i = 1; i < len; i++) {
    v = v * 256 + b[o + i];
    if (b[o + i] !== 0xff) allOnes = false;
  }
  return [!id && allOnes ? Infinity : v, len]; // all ones: size unknown
}

/** Elements between from and to: [id, data start, data end]. */
function* elements(b: Uint8Array, from: number, to: number): Generator<[number, number, number]> {
  let p = from;
  while (p < to) {
    const id = vint(b, p, true);
    if (!id) return;
    const sz = vint(b, p + id[1]);
    if (!sz) return;
    const data = p + id[1] + sz[1];
    const end = sz[0] === Infinity ? to : data + sz[0];
    yield [id[0], data, end];
    if (sz[0] === Infinity) p = data;
    else p = end;
  }
}

const uint = (b: Uint8Array, s: number, e: number) => {
  let v = 0;
  for (let i = s; i < Math.min(e, b.length); i++) v = v * 256 + b[i];
  return v;
};

const SEGMENT = 0x18538067, SEEKHEAD = 0x114d9b74, SEEK = 0x4dbb, SEEKID = 0x53ab, SEEKPOS = 0x53ac;
const INFO = 0x1549a966, SCALE = 0x2ad7b1, CLUSTER = 0x1f43b675, CUES = 0x1c53bb6b;
const CUEPOINT = 0xbb, CUETIME = 0xb3, CUEPOS = 0xb7, CUECLUSTER = 0xf1;

function readMkvHead(b: Uint8Array): { cues?: number; segment: number; scale: number } | null {
  for (const [id, data, end] of elements(b, 0, b.length)) {
    if (id !== SEGMENT) continue;
    let cues: number | undefined;
    let scale = 1_000_000;
    for (const [cid, cd, ce] of elements(b, data, Math.min(end, b.length))) {
      if (cid === CLUSTER) break;
      if (cid === SEEKHEAD) {
        for (const [sid, sd, se] of elements(b, cd, Math.min(ce, b.length))) {
          if (sid !== SEEK) continue;
          let target = 0;
          let pos = -1;
          for (const [kid, kd, ke] of elements(b, sd, Math.min(se, b.length))) {
            if (kid === SEEKID) target = uint(b, kd, ke);
            if (kid === SEEKPOS) pos = uint(b, kd, ke);
          }
          if (target === CUES && pos >= 0) cues = data + pos;
        }
      }
      if (cid === INFO) {
        for (const [iid, id0, ie] of elements(b, cd, Math.min(ce, b.length))) if (iid === SCALE) scale = uint(b, id0, ie) || scale;
      }
    }
    return { cues, segment: data, scale };
  }
  return null;
}

/** Where a resume at `t` starts reading (`key`, a key frame at or before it) and roughly where
 *  `t` itself is (`at`); the player reads everything between. File offsets. */
export interface Seek {
  key: number;
  at: number;
}

/**
 * The resume spot for `t` seconds from the Cues element (its bytes from its header on; may be cut
 * short): the cluster at or before `t`, and the next cue's cluster after it. Null when unknown.
 */
export function mkvSeek(cues: Uint8Array, segment: number, scale: number, t: number): Seek | null {
  const want = (t * 1e9) / scale;
  const top = elements(cues, 0, cues.length).next();
  if (top.done || top.value[0] !== CUES) return null;
  const [, data, end] = top.value;
  let best: number | null = null;
  let after: number | null = null;
  for (const [id, d, e] of elements(cues, data, Math.min(end, cues.length))) {
    if (id !== CUEPOINT || e > cues.length) continue;
    let time = -1;
    let pos = -1;
    for (const [cid, cd, ce] of elements(cues, d, e)) {
      if (cid === CUETIME) time = uint(cues, cd, ce);
      if (cid === CUEPOS && pos < 0) for (const [pid, pd, pe] of elements(cues, cd, ce)) if (pid === CUECLUSTER) pos = uint(cues, pd, pe);
    }
    if (time < 0 || pos < 0) continue;
    if (time > want) {
      after = segment + pos;
      break;
    }
    best = segment + pos;
  }
  // Cut short before reaching `t`: the last cue we saw may be far before it.
  if (after == null && end > cues.length) return null;
  if (best == null) return null;
  return { key: best, at: after ?? best };
}

// ---- MP4 sample tables ----------------------------------------------------------------------------

function child(b: Uint8Array, s: number, e: number, type: string): [number, number] | null {
  for (const [ty, , end, data] of boxes(b, s, e)) if (ty === type) return [data, Math.min(end, e)];
  return null;
}

/**
 * The resume spot for `t` seconds from the `moov` box's bytes: the video track's key frame at or
 * before `t`, and the frame at `t`. Null when the index doesn't say.
 */
export function mp4Seek(moov: Uint8Array, t: number): Seek | null {
  if (moov.length < 8 || fourcc(moov, 4) !== "moov") return null;
  const top = boxes(moov, 0, moov.length).next().value;
  if (!top) return null;
  const [, , mEnd, mData] = top;
  for (const [type, , tEnd, tData] of boxes(moov, mData, Math.min(mEnd, moov.length))) {
    if (type !== "trak") continue;
    const te = Math.min(tEnd, moov.length);
    const mdia = child(moov, tData, te, "mdia");
    if (!mdia) continue;
    const hdlr = child(moov, mdia[0], mdia[1], "hdlr");
    if (!hdlr || fourcc(moov, hdlr[0] + 8) !== "vide") continue;
    const mdhd = child(moov, mdia[0], mdia[1], "mdhd");
    const minf = child(moov, mdia[0], mdia[1], "minf");
    const stbl = minf && child(moov, minf[0], minf[1], "stbl");
    if (!mdhd || !stbl) return null;
    const scale = moov[mdhd[0]] === 1 ? u32(moov, mdhd[0] + 20) : u32(moov, mdhd[0] + 12);
    const box = (ty: string) => child(moov, stbl[0], stbl[1], ty);
    const stts = box("stts"), stsc = box("stsc"), stsz = box("stsz"), stss = box("stss");
    const stco = box("stco"), co64 = box("co64");
    if (!scale || !stts || !stsc || !stsz || (!stco && !co64)) return null;

    // Sample at `t` (1-based), from the durations.
    const want = t * scale;
    let sample = 1;
    let time = 0;
    const nT = u32(moov, stts[0] + 4);
    for (let i = 0; i < nT; i++) {
      const count = u32(moov, stts[0] + 8 + i * 8);
      const delta = u32(moov, stts[0] + 12 + i * 8);
      if (delta && time + count * delta > want) {
        sample += Math.floor((want - time) / delta);
        break;
      }
      time += count * delta;
      sample += count;
    }
    const target = sample;
    // Back to the key frame at or before it.
    if (stss) {
      const nS = u32(moov, stss[0] + 4);
      let key = 1;
      for (let i = 0; i < nS; i++) {
        const s = u32(moov, stss[0] + 8 + i * 4);
        if (s > sample) break;
        key = s;
      }
      sample = key;
    }
    // Its chunk, and where in that chunk it starts.
    const nC = u32(moov, stsc[0] + 4);
    const nChunks = stco ? u32(moov, stco[0] + 4) : u32(moov, co64![0] + 4);
    const chunkOffset = (c: number) => (stco ? u32(moov, stco[0] + 8 + (c - 1) * 4) : u64(moov, co64![0] + 8 + (c - 1) * 8));
    const fixed = u32(moov, stsz[0] + 4);
    const sizeOf = (s: number) => (fixed || u32(moov, stsz[0] + 12 + (s - 1) * 4));
    const offsetOf = (want: number): number | null => {
      let first = 1; // first sample of the current run of chunks
      for (let i = 0; i < nC; i++) {
        const c0 = u32(moov, stsc[0] + 8 + i * 12);
        const per = u32(moov, stsc[0] + 12 + i * 12);
        const c1 = i + 1 < nC ? u32(moov, stsc[0] + 8 + (i + 1) * 12) : nChunks + 1;
        const inRun = (c1 - c0) * per;
        if (per && want < first + inRun) {
          const c = c0 + Math.floor((want - first) / per);
          let off = chunkOffset(c);
          for (let x = first + (c - c0) * per; x < want; x++) off += sizeOf(x);
          return off;
        }
        first += inRun;
      }
      return null;
    };
    const key = offsetOf(sample);
    if (key == null) return null;
    return { key, at: Math.max(key, offsetOf(target) ?? key) };
  }
  return null;
}
