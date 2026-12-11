// Reading inside video files: subtitles, chapters and titles from MKV, titles from MP4.
// The files are built here, byte by byte, so every case is exact.
import { readFileTitles, readMkvChapters, readMkvSubtitles, readMkvTitles, readMp4Titles } from "../src/mkv";
import { done, eq, ok } from "./t";

// ---- a small EBML (Matroska) writer ----
const te = new TextEncoder();
const idBytes = (id: number) => { const b: number[] = []; for (let v = id; v > 0; v = Math.floor(v / 256)) b.unshift(v & 255); return b; };
const sizeBytes = (n: number) => { // 8-byte size: simple and always valid
  const b = [0x01]; for (let i = 6; i >= 0; i--) b.push(Math.floor(n / 2 ** (8 * i)) & 255); return b;
};
const el = (id: number, body: number[] | Uint8Array) => [...idBytes(id), ...sizeBytes(body.length), ...body];
const u = (n: number, len = 4) => { const b: number[] = []; for (let i = len - 1; i >= 0; i--) b.push(Math.floor(n / 2 ** (8 * i)) & 255); return b; };
const s = (t: string) => [...te.encode(t)];
const cat = (...xs: number[][]) => xs.flat();

const EBML = 0x1a45dfa3, Segment = 0x18538067, SeekHead = 0x114d9b74, Seek = 0x4dbb, SeekID = 0x53ab, SeekPosition = 0x53ac;
const Info = 0x1549a966, TimecodeScale = 0x2ad7b1, Title = 0x7ba9;
const Tracks = 0x1654ae6b, TrackEntry = 0xae, TrackNumber = 0xd7, TrackType = 0x83, CodecID = 0x86, Language = 0x22b59c, Name = 0x536e, FlagForced = 0x55aa;
const Cluster = 0x1f43b675, Timecode = 0xe7, SimpleBlock = 0xa3, BlockGroup = 0xa0, Block = 0xa1, BlockDuration = 0x9b;
const Chapters = 0x1043a770, EditionEntry = 0x45b9, ChapterAtom = 0xb6, TimeStart = 0x91, TimeEnd = 0x92, Hidden = 0x98, Display = 0x80, ChapString = 0x85;
const Tags = 0x1254c367, Tag = 0x7373, Targets = 0x63c0, TargetTypeValue = 0x68ca, SimpleTag = 0x67c8, TagName = 0x45a3, TagString = 0x4487;

const header = el(EBML, el(0x4282, s("matroska")));
const mkv = (...children: number[][]) => new Uint8Array(cat(header, el(Segment, cat(...children))));
const blob = (b: Uint8Array) => new Blob([b]);
/** A byte source that counts how much was read (it should be little for titles and chapters). */
const source = (b: Uint8Array) => { const src = { size: b.length, read: 0, slice(a: number, e: number) { src.read += e - a; return blob(b.slice(a, e)); } }; return src; };

const track = (n: number, type: number, codec: string, extra: number[] = []) => el(TrackEntry, cat(el(TrackNumber, u(n, 1)), el(TrackType, u(type, 1)), el(CodecID, s(codec)), ...[extra]));
// Block body: track number (vint), 16-bit relative time, flags, then the data.
const block = (tn: number, rel: number, text: string) => [0x80 | tn, (rel >> 8) & 255, rel & 255, 0, ...s(text)];
const tag = (level: number, pairs: [string, string][]) =>
  el(Tag, cat(el(Targets, el(TargetTypeValue, u(level, 1))), ...pairs.map(([k, v]) => el(SimpleTag, cat(el(TagName, s(k)), el(TagString, s(v)))))));

(async () => {
  // Subtitles: an SRT track and an ASS track; a video track is ignored.
  const file = mkv(
    el(Info, el(TimecodeScale, u(1_000_000))),
    el(Tracks, cat(
      track(1, 1, "V_MPEG4/ISO/AVC"),
      track(2, 17, "S_TEXT/UTF8", cat(el(Language, s("spa")))),
      track(3, 17, "S_TEXT/ASS", cat(el(Language, s("eng")), el(Name, s("Signs")), el(FlagForced, u(1, 1)))),
      track(4, 17, "S_HDMV/PGS"),
    )),
    el(Cluster, cat(
      el(Timecode, u(1000)),
      el(SimpleBlock, block(1, 0, "video bytes")),
      el(SimpleBlock, block(2, 500, "Hola")),
      el(BlockGroup, cat(el(Block, block(3, 0, "1,0,Default,,0,0,0,,{\\i1}Sign{\\i0}\\Nhere")), el(BlockDuration, u(2000)))),
    )),
    el(Cluster, cat(el(Timecode, u(5000)), el(SimpleBlock, block(2, 0, "Adiós")))),
  );
  const { tracks, subtitles } = await readMkvSubtitles(blob(file));
  eq(tracks.map((t) => [t.number, t.type, t.codec]), [[1, 1, "V_MPEG4/ISO/AVC"], [2, 17, "S_TEXT/UTF8"], [3, 17, "S_TEXT/ASS"], [4, 17, "S_HDMV/PGS"]], "every track is listed");
  eq(subtitles.map((x) => [x.lang, x.label, x.cues]), [["spa", "Spanish", 2], ["eng", "Signs", 1]], "text subtitles only, named by language or track name");
  ok(subtitles[0].vtt.startsWith("WEBVTT") && subtitles[0].vtt.includes("00:00:01.500 --> 00:00:05.000\nHola"), "SRT cue: cluster time + block time, ends where the next starts");
  ok(subtitles[0].vtt.includes("00:00:05.000 --> 00:00:09.000\nAdiós"), "last cue: 4 seconds when the file doesn't say");
  ok(subtitles[1].vtt.includes("00:00:01.000 --> 00:00:03.000\nSign\nhere"), "ASS cue: styling stripped, \\N is a new line, BlockDuration used");
  const none = await readMkvSubtitles(blob(mkv(el(Tracks, track(1, 1, "V_AV1")), el(Cluster, el(Timecode, u(0))))));
  eq(none.subtitles, [], "no text subtitles: nothing");

  // Chapters: in the header, the first edition only, hidden ones left out, sorted.
  const chap = (start: number, title: string, extra: number[] = []) => el(ChapterAtom, cat(el(TimeStart, u(start * 1e9, 8)), ...[extra], el(Display, el(ChapString, s(title)))));
  const withChapters = mkv(
    el(Info, el(Title, s("Film"))),
    el(Chapters, cat(
      el(EditionEntry, cat(chap(600, "Middle", el(TimeEnd, u(900 * 1e9, 8))), chap(0, "Opening"), chap(300, "Secret", el(Hidden, u(1, 1))))),
      el(EditionEntry, chap(5, "Other edition")),
    )),
    el(Cluster, el(Timecode, u(0))),
  );
  eq(await readMkvChapters(source(withChapters)), [{ start: 0, title: "Opening" }, { start: 600, end: 900, title: "Middle" }], "chapters: sorted, hidden skipped, first edition only");

  // Chapters after the video, found through the SeekHead; the video itself isn't read.
  const big = new Array(3 * 1024 * 1024).fill(0);
  const tail = el(Chapters, el(EditionEntry, chap(42, "Credits")));
  const build = (pos: number) => cat(el(SeekHead, el(Seek, cat(el(SeekID, idBytes(Chapters)), el(SeekPosition, u(pos, 8))))), el(Cluster, cat(el(Timecode, u(0)), el(SimpleBlock, big))));
  const before = build(0).length;
  const late = source(mkv(...[build(before), tail]));
  eq(await readMkvChapters(late), [{ start: 42, title: "Credits" }], "chapters at the end, through the SeekHead");
  ok(late.read < 2 * 1024 * 1024, `…without reading the video (${Math.round(late.read / 1024)} KB read of ${Math.round(late.size / 1024)} KB)`);
  eq(await readMkvChapters(source(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))), [], "not an MKV: no chapters, no error");

  // Titles: Info's Title, and show / season / episode from the Tags.
  eq(await readMkvTitles(source(mkv(el(Info, el(Title, s("  Arrival  "))), el(Cluster, el(Timecode, u(0)))))), { title: "Arrival" }, "Info Title, trimmed");
  const tagged = mkv(
    el(Info, el(Title, s("Dark - 03"))),
    el(Tags, cat(tag(70, [["TITLE", "Dark"]]), tag(60, [["PART_NUMBER", "2"]]), tag(50, [["PART_NUMBER", "3"], ["TITLE", "Ghosts"], ["DATE_RELEASED", "2019-06-21"]]))),
  );
  eq(await readMkvTitles(source(tagged)), { title: "Dark - 03", show: "Dark", season: 2, episode: 3, episodeName: "Ghosts", year: 2019 }, "Tags: show, season, episode, name, year");
  const tagsLater = (pos: number) => cat(el(SeekHead, el(Seek, cat(el(SeekID, idBytes(Tags)), el(SeekPosition, u(pos, 8))))), el(Info, el(Title, s("x"))), el(Cluster, cat(el(Timecode, u(0)), el(SimpleBlock, big))));
  const lateTags = source(mkv(tagsLater(tagsLater(0).length), el(Tags, tag(50, [["TITLE", "Only Title"]]))));
  eq(await readMkvTitles(lateTags), { title: "x" }, "Tags at the end: Info's title is kept first");
  ok(lateTags.read < 2 * 1024 * 1024, "…and the video isn't read");
  const lateShow = source(mkv(tagsLater(tagsLater(0).length), el(Tags, tag(50, [["SHOW", "Severance"], ["PART_NUMBER", "4"]]))));
  eq(await readMkvTitles(lateShow), { title: "x", episode: 4, show: "Severance" }, "Tags at the end: show on the episode's tag");

  // MP4: iTunes-style atoms in moov/udta/meta/ilst, after the video (mdat first).
  const box = (type: string, body: number[]) => [...u(8 + body.length), ...[...type].map((c) => c.charCodeAt(0) & 255), ...body];
  const data = (body: number[]) => box("data", cat(u(1), u(0), body));
  const ilst = box("ilst", cat(
    box("©nam", data(s("Pilot"))), box("tvsh", data(s("Halt and Catch Fire"))), box("tven", data(s("I/O"))),
    box("tvsn", data(u(1))), box("tves", data(u(1))), box("©day", data(s("2014-06-01"))),
  ));
  const mp4 = new Uint8Array(cat(box("ftyp", s("isom")), box("mdat", new Array(5000).fill(7)), box("moov", box("udta", box("meta", cat(u(0), ilst))))));
  const want = { title: "Pilot", show: "Halt and Catch Fire", episodeName: "I/O", season: 1, episode: 1, year: 2014 };
  eq(await readMp4Titles(source(mp4)), want, "MP4 tags: title, show, episode name, season, episode, year");
  eq(await readFileTitles(source(mp4), "a.M4V"), want, "by extension: .m4v reads as MP4");
  eq(await readFileTitles(source(tagged), "a.mkv"), await readMkvTitles(source(tagged)), "by extension: .mkv reads as MKV");
  eq(await readFileTitles(source(mp4), "a.avi"), {}, "other kinds: nothing");
  const qt = new Uint8Array(cat(box("moov", box("udta", box("©nam", cat([0, 5, 0x15, 0xc7], s("Home movie")))))));
  eq(await readMp4Titles(source(qt)), { title: "Home movie" }, "QuickTime-style ©nam");
  done();
})();
