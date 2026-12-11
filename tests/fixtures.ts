/** Small builders for library files and titles. */
import type { CloudFile } from "@core/types";
import type { Title } from "../src/model";

let n = 0;
export function file(name: string, o: Partial<CloudFile> & { tm?: number } = {}): CloudFile {
  const { tm, ...rest } = o;
  const key = rest.key || `k${++n}`;
  return {
    key, src: { kind: "msg" } as never, name, size: 1e9, mime: "video/x-matroska", category: "video", folder: "/", date: 1000 + n,
    fav: false, tags: [], missing: [], partCount: 1,
    parts: [{ meta: tm ? { md: { tm } } : {} } as never],
    ...rest,
  } as CloudFile;
}

export function title(name: string, o: Partial<Title> & { folder?: string; tm?: number } = {}): Title {
  const { folder, tm, ...rest } = o;
  const f = file(`${name}.mkv`, { folder: folder || `/Movies/${name}`, tm });
  return {
    id: `t-${name}`, cat: "movies", name, kind: "movie", seasons: [], added: 0, lastWatched: 0,
    videos: [{ file: f, ref: f.key, name, art: {} as never, sidecars: [] }],
    ...rest,
  } as Title;
}
