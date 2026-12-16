// What to fetch before Play: the plan from a file's first bytes, and the resume spot from its index.
// The files are built here, byte by byte. Checked against ffprobe on real films while writing it.
import { HEAD, mkvSeek, mp4Seek, planOpen } from "../src/openPlan";

const mp4Offset = (m: Uint8Array, t?: number) => (t === undefined ? null : mp4Seek(m, t)?.key ?? null);
const mkvOffset = (c: Uint8Array, seg: number, scale: number, t: number) => mkvSeek(c, seg, scale, t)?.key ?? null;
import { done, eq, ok } from "./t";

const MiB = 1024 * 1024;
const te = new TextEncoder();
const u = (n: number, len = 4) => { const b: number[] = []; for (let i = len - 1; i >= 0; i--) b.push(Math.floor(n / 2 ** (8 * i)) & 255); return b; };
const s = (t: string) => [...te.encode(t)];
const cat = (...xs: number[][]) => xs.flat();

// ---- MP4 ----
const box = (type: string, ...body: number[][]) => { const b = cat(...body); return cat(u(8 + b.length), s(type), b); };
const full = (type: string, version: number, ...body: number[][]) => box(type, [version, 0, 0, 0], ...body);
/** A box header claiming `size` bytes (its body isn't in the buffer). */
const header = (type: string, size: number) => cat(u(size), s(type));
const ftyp = box("ftyp", s("isom"), u(512), s("isomiso2"));

/** A video track: 100 samples of 0.1 s; chunks 1–5 hold 10 samples, 6–15 hold 5; sample i is 1000+i bytes. */
function videoTrak({ keys = [1, 23, 43, 63, 83] as number[] | null, co64 = false, mdhdV1 = false } = {}) {
  const mdhd = mdhdV1 ? full("mdhd", 1, u(0, 8), u(0, 8), u(1000), u(10000, 8), u(0)) : full("mdhd", 0, u(0), u(0), u(1000), u(10000), u(0));
  const offsets = Array.from({ length: 15 }, (_, i) => (i + 1) * 10000);
  const stbl = box("stbl",
    full("stts", 0, u(1), u(100), u(100)),
    keys ? full("stss", 0, u(keys.length), ...keys.map((k) => u(k))) : [],
    full("stsc", 0, u(2), u(1), u(10), u(1), u(6), u(5), u(1)),
    full("stsz", 0, u(0), u(100), ...Array.from({ length: 100 }, (_, i) => u(1001 + i))),
    co64 ? full("co64", 0, u(15), ...offsets.map((o) => u(o + 2 ** 32, 8))) : full("stco", 0, u(15), ...offsets.map((o) => u(o))),
  );
  return box("trak", box("mdia", mdhd, full("hdlr", 0, u(0), s("vide"), u(0), u(0), u(0), [0]), box("minf", stbl)));
}
const soundTrak = box("trak", box("mdia", full("hdlr", 0, u(0), s("soun"), u(0), u(0), u(0), [0])));
const size = (o: number) => 1001 + (o - 1); // bytes of sample o (1-based)

{
  const moov = new Uint8Array(box("moov", soundTrak, videoTrak()));
  // 4.55 s → sample 46 → key frame 43, in chunk 5 (samples 41–50) after samples 41 and 42.
  eq(mp4Offset(moov, 4.55), 50000 + size(41) + size(42), "MP4: key frame before the resume time, from the sample tables (sound track skipped)");
  eq(mp4Offset(moov, 0), 10000, "MP4: from the start → the first chunk");
  eq(mp4Seek(moov, 4.55)?.at, 50000 + [41, 42, 43, 44, 45].reduce((a, o) => a + size(o), 0), "MP4: and where the resume time itself is (sample 46)");
  eq(mp4Seek(moov, 4.2)?.key === 50000 + size(41) + size(42) && mp4Seek(moov, 4.2)?.at === 50000 + size(41) + size(42), true, "MP4: resuming right on a key frame (sample 43 at 4.2 s) → both the same");
  // 6.2 s → sample 63 is a key frame: chunk 6 + (63-51)/5 = chunk 8 (samples 61–65), after 61 and 62.
  eq(mp4Offset(moov, 6.2), 80000 + size(61) + size(62), "MP4: in the second run of chunks");
  eq(mp4Offset(new Uint8Array(box("moov", videoTrak({ keys: null })))), null, "MP4: needs a time");
  eq(mp4Offset(new Uint8Array(box("moov", videoTrak({ keys: null }))), 4.55), 50000 + [41, 42, 43, 44, 45].reduce((a, o) => a + size(o), 0), "MP4: no key frame table → every frame is one");
  eq(mp4Offset(new Uint8Array(box("moov", videoTrak({ co64: true }))), 4.55), 2 ** 32 + 50000 + size(41) + size(42), "MP4: 64-bit chunk offsets (files over 4 GB)");
  eq(mp4Offset(new Uint8Array(box("moov", videoTrak({ mdhdV1: true }))), 4.55), 50000 + size(41) + size(42), "MP4: version-1 media header");
  eq(mp4Offset(new Uint8Array(box("moov", soundTrak)), 4.55), null, "MP4: no video track → unknown");
  eq(mp4Offset(new Uint8Array(box("free", [1, 2, 3])), 1), null, "not an index → unknown");
}

{
  // Index at the end: ftyp, then a 30 MB mdat (only its header is in the first bytes), then moov.
  const moov = box("moov", videoTrak());
  const mdatSize = 30 * MiB;
  const total = ftyp.length + mdatSize + moov.length;
  const head = new Uint8Array(cat(ftyp, header("mdat", mdatSize), new Array(1000).fill(0)));
  const p = planOpen(head, total);
  eq(p.kind, "mp4", "MP4 detected");
  eq(p.moov, [ftyp.length + mdatSize, total], "index found after the media data");
  eq(p.ranges, [[0, HEAD], [ftyp.length + mdatSize, total]], "fetch: the start, then the index at the end");

  // The same with a 64-bit mdat size.
  const big = 5 * 2 ** 32;
  const head64 = new Uint8Array(cat(ftyp, u(1), s("mdat"), u(big, 8)));
  eq(planOpen(head64, ftyp.length + big + moov.length).moov, [ftyp.length + big, ftyp.length + big + moov.length], "64-bit mdat size");

  // An index too big to fetch ahead, or an mdat running to the end: start and end, as for anything else.
  eq(planOpen(head, ftyp.length + mdatSize + 9 * MiB).kind, "other", "index over 8 MB → plain start and end");
  eq(planOpen(new Uint8Array(cat(ftyp, u(0), s("mdat"))), 40 * MiB).kind, "other", "mdat to the end of the file → plain start and end");
}

{
  // Index first (faststart): fetch through the index and a little of the media after it.
  const moov = box("moov", videoTrak());
  const head = new Uint8Array(cat(ftyp, moov, header("mdat", 50 * MiB)));
  const total = ftyp.length + moov.length + 50 * MiB;
  const p = planOpen(head, total);
  eq(p.moov, [ftyp.length, ftyp.length + moov.length], "index at the start");
  eq(p.ranges, [[0, HEAD]], "small index first → the first MB covers it");
  // A 3 MB index (a long film) whose end isn't in the first bytes yet.
  const bigHead = new Uint8Array(cat(ftyp, header("moov", 3 * MiB)));
  eq(planOpen(bigHead, 60 * MiB).ranges, [[0, ftyp.length + 3 * MiB + HEAD / 2]], "big index first → through the index and half a MB more");
}

eq(planOpen(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 10 * MiB).ranges, [[0, HEAD], [10 * MiB - 512 * 1024, 10 * MiB]], "unknown kind → start and end");
eq(planOpen(new Uint8Array(cat(ftyp)), 100).ranges, [[0, 100], [0, 100]], "tiny file → all of it");

// ---- Matroska / WebM ----
const idBytes = (id: number) => { const b: number[] = []; for (let v = id; v > 0; v = Math.floor(v / 256)) b.unshift(v & 255); return b; };
const sizeBytes = (n: number) => { const b = [0x01]; for (let i = 6; i >= 0; i--) b.push(Math.floor(n / 2 ** (8 * i)) & 255); return b; };
const el = (id: number, body: number[]) => [...idBytes(id), ...sizeBytes(body.length), ...body];
const EBML = 0x1a45dfa3, Segment = 0x18538067, SeekHead = 0x114d9b74, Seek = 0x4dbb, SeekID = 0x53ab, SeekPosition = 0x53ac;
const Info = 0x1549a966, TimecodeScale = 0x2ad7b1, Cluster = 0x1f43b675, Cues = 0x1c53bb6b;
const CuePoint = 0xbb, CueTime = 0xb3, CueTrackPositions = 0xb7, CueTrack = 0xf7, CueClusterPosition = 0xf1;

{
  const ebml = el(EBML, el(0x4282, s("webm")));
  const seg = cat(
    el(SeekHead, cat(el(Seek, cat(el(SeekID, idBytes(Info)), el(SeekPosition, u(100)))), el(Seek, cat(el(SeekID, idBytes(Cues)), el(SeekPosition, u(31_000_000)))))),
    el(Info, el(TimecodeScale, u(1_000_000, 3))),
    el(Cluster, el(0xe7, [0])),
  );
  // A Segment of unknown size (live-style files), cut off in the first cluster.
  const head = new Uint8Array(cat(ebml, idBytes(Segment), [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], seg));
  const segData = ebml.length + 4 + 8;
  const p = planOpen(head, 32 * MiB);
  eq(p.kind, "mkv", "MKV detected");
  eq(p.ranges, [[0, HEAD]], "MKV/WebM: the start is enough to begin");
  eq(p.mkv, { cues: segData + 31_000_000, segment: segData, scale: 1_000_000 }, "Cues position and time unit from the SeekHead and Info");

  const point = (ms: number, pos: number) => el(CuePoint, cat(el(CueTime, u(ms)), el(CueTrackPositions, cat(el(CueTrack, [1]), el(CueClusterPosition, u(pos))))));
  const cues = new Uint8Array(el(Cues, cat(point(0, 500), point(5000, 40_000), point(10_000, 90_000), point(15_000, 130_000))));
  eq(mkvOffset(cues, segData, 1_000_000, 7), segData + 40_000, "MKV: the cluster at or before the resume time");
  eq(mkvSeek(cues, segData, 1_000_000, 7), { key: segData + 40_000, at: segData + 90_000 }, "MKV: up to the next cue's cluster");
  eq(mkvOffset(cues, segData, 1_000_000, 10), segData + 90_000, "MKV: exactly on a cue");
  eq(mkvOffset(cues, segData, 1_000_000, 99), segData + 130_000, "MKV: after the last cue → the last cluster");
  eq(mkvOffset(cues, segData, 1000, 7), segData + 130_000, "MKV: other time units (here, a tick is 1 µs: every cue is before 7 s)");
  // Cut short before reaching the time: unknown, not the last cue seen.
  eq(mkvOffset(cues.subarray(0, cues.length - 30), segData, 1_000_000, 14), null, "MKV: Cues cut short before the time → unknown");
  eq(mkvOffset(cues.subarray(0, cues.length - 30), segData, 1_000_000, 7), segData + 40_000, "MKV: Cues cut short after the time → still found");
  ok(mkvOffset(new Uint8Array(el(Cluster, [0])), 0, 1_000_000, 1) === null, "MKV: not Cues → unknown");
}

done();
