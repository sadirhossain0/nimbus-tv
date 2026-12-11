// Versions: which files are the same movie or episode, what each copy is, and which one plays.
import { isExtra, pickVersion, sameBytes, sameEpisode, sameLength, sameMovie, versionInfo, versionScore } from "../src/versions";
import { file } from "./fixtures";
import { done, eq, ok } from "./t";

eq(versionInfo({ name: "Dune.2021.2160p.UHD.BluRay.REMUX.HDR.HEVC.mkv" }).label, "4K · HDR · REMUX · HEVC", "4K remux label");
eq(versionInfo({ name: "Dune.2021.1080p.WEB-DL.x264.mkv" }).label, "1080p · WEB · H.264", "1080p web label");
eq(versionInfo({ name: "film.mkv", media: { w: 1920, h: 800 } as never }).res, 1080, "a wide 1920×800 film is 1080p (by its width)");
eq(versionInfo({ name: "film.mkv", media: { w: 3840, h: 1600 } as never }).res, 2160, "3840×1600 is 4K");
ok(versionInfo({ name: "Anime.Hi10P.x264.mkv" }).tenBit === true && versionInfo({ name: "a.10bit.x265.mkv" }).tenBit === false, "10-bit H.264 is flagged, 10-bit HEVC isn't");

const k4 = file("Dune.2021.2160p.HDR.x265.mkv", { size: 20e9 });
const hd = file("Dune.2021.1080p.BluRay.x264.mkv", { size: 10e9 });
ok(versionScore(k4, true) > versionScore(hd, true), "can play HEVC: 4K wins");
ok(versionScore(hd, false) > versionScore(k4, false), "can't play HEVC: 1080p H.264 wins");
ok(versionScore(file("a.1080p.x264.mkv", { size: 9e9 }), true) > versionScore(file("a.1080p.x264.mkv", { size: 3e9 }), true), "same kind: the bigger file wins");
ok(versionScore(file("a.1080p.Hi10P.mkv"), true) < versionScore(file("a.720p.x264.mkv"), true), "10-bit H.264 loses even to 720p");

const c = (f: ReturnType<typeof file>) => ({ file: f });
eq(pickVersion([c(hd), c(k4)], { canHevc: true }).file.key, k4.key, "pick: the best this device plays");
eq(pickVersion([c(hd), c(k4)], { canHevc: false }).file.key, hd.key, "pick: no HEVC here");
eq(pickVersion([c(hd), c(k4)], { canHevc: true, chosen: hd.key }).file.key, hd.key, "pick: the one picked on this device");
const broken = file("Dune.2021.2160p.REMUX.x265.mkv", { missing: [3], partCount: 5 });
eq(pickVersion([c(broken), c(hd)], { canHevc: true, chosen: broken.key }).file.key, hd.key, "pick: never one missing parts, even if picked");
eq(pickVersion([c(broken)], { canHevc: true }).file.key, broken.key, "pick: when every copy is broken, still one");
eq(pickVersion([c(hd), c(k4)], { canHevc: true, offline: true, downloaded: new Set([hd.key]) }).file.key, hd.key, "pick offline: the downloaded copy");
eq(pickVersion([c(hd), c(k4)], { canHevc: true, offline: false, downloaded: new Set([hd.key]) }).file.key, k4.key, "pick online: downloads don't matter");
const a = file("Film.2020.1080p.mkv", { size: 5e9, date: 2000 }), b = file("Film.2020.1080p.mkv", { size: 5e9, date: 1000 });
eq(pickVersion([c(a), c(b)], { canHevc: true }).file.key, b.key, "pick: a tie goes to the older upload");

ok(isExtra("Film.Sample.mkv") && isExtra("Film CD1.avi") && isExtra("Film.Part.2.mkv") && isExtra("Show NCOP.mkv") && !isExtra("Partisan.2015.mkv"), "extras and parts aren't versions");
ok(sameLength(7200, 7300) === true && sameLength(7200, 7500) === false && sameLength(undefined, 7200) === undefined, "lengths: within 2 minutes or 3%");
ok(sameLength(36000, 37000) === true, "long files: 3% wins over 2 minutes");
ok(sameMovie(file("Film.2020.1080p.mkv", { media: { dur: 7200 } as never }), file("Film.2020.2160p.mkv", { media: { dur: 7230 } as never })), "same movie: lengths agree");
ok(!sameMovie(file("Film.2020.mkv", { media: { dur: 7200 } as never }), file("Film.2020.Extended.mkv", { media: { dur: 8900 } as never })), "an extended cut is its own film");
ok(sameMovie(file("Film.2020.1080p.mkv"), file("Film (2020) 4K.mkv")) && !sameMovie(file("Film.2020.mkv"), file("Other.2020.mkv")), "no lengths: the names decide");
ok(!sameMovie(file("Film.2020.mkv", { tm: 1 }), file("Film.2020.mkv", { tm: 2 })), "different TMDB matches set by hand: different films");
ok(!sameMovie(file("Film.2020.mkv"), file("Film.2020.Trailer.mkv")), "a trailer isn't a copy");
ok(sameEpisode(file("S01E01.mkv"), file("S01E01.720p.mkv")) && !sameEpisode(file("S01E01.mkv", { media: { dur: 1500 } as never }), file("S01E01.mkv", { media: { dur: 3000 } as never })), "same episode unless lengths disagree");
ok(sameBytes(file("a.mkv", { hash: "x" }), file("b.mkv", { hash: "x" })) && !sameBytes(file("a.mkv", { hash: "x" }), file("a.mkv", { hash: "y" })), "same bytes: by checksum");
ok(sameBytes(file("A.mkv", { size: 5 }), file("a.mkv", { size: 5 })) && !sameBytes(file("a.mkv", { size: 5 }), file("a.mkv", { size: 6 })), "no checksum: same name and size");
ok(!sameBytes(file("a.mkv", { hash: "x", missing: [1] }), file("a.mkv", { hash: "x" })), "a file missing parts is never 'the same bytes'");
done();
