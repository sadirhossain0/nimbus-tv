// After the first sign-in: which chats are looked at, and how the find is put into words.
import { CHATS_LOOKED_AT, foundLine, newOnes, pickSources } from "../src/findWords";
import type { ImportVideo, Source } from "../src/importer";
import { done, eq, ok } from "./t";

const src = (id: string, group: Source["group"], label = id): Source => ({ id, label, group });
const vids = (n: number, have = 0): ImportVideo[] =>
  Array.from({ length: n }, (_, i) => ({ key: `k${i}`, name: `v${i}.mp4`, orig: `v${i}.mp4`, size: i, folder: "", date: i, parts: [], have: i < have }));

const all = [src("saved", "nimbus", "Saved Messages"), ...Array.from({ length: 10 }, (_, i) => src(`chat:${i}`, "chat", `Chat ${i}`))];
const picked = pickSources(all);
eq(picked.length, 1 + CHATS_LOOKED_AT, "Saved Messages plus the newest chats only");
eq(picked[0].id, "saved", "Nimbus storage and Saved Messages come first");
eq(picked[picked.length - 1].id, `chat:${CHATS_LOOKED_AT - 1}`, "chats keep their newest-first order");

eq(newOnes(vids(5, 2)).length, 3, "videos already in the library aren't offered again");

const f = (source: Source, n: number) => ({ source, videos: vids(n), more: false });
eq(foundLine([f(all[0], 23)]), "23 videos in Saved Messages", "one source");
eq(foundLine([f(all[0], 1)]), "1 video in Saved Messages", "one video");
eq(foundLine([f(all[0], 23), f(all[1], 10), f(all[2], 31)]), "23 videos in Saved Messages and 41 in 2 of your chats", "Saved Messages and chats");
eq(foundLine([f(all[1], 4)]), "4 videos in Chat 0", "a single chat");
ok(/in Nimbus and Saved Messages/.test(foundLine([f(all[0], 2), f(src("ch:1", "nimbus", "Nimbus"), 3)])), "two Nimbus places together");
done();
