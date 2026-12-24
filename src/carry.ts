/**
 * What the native Nimbus TV takes over beside what both apps have (@core/carryOver): it keeps the
 * same things under the same names, so most go along as they are. Read by native/core/src/carry.rs.
 *
 * Downloaded videos are in the page's own storage, which a native app can't read. Which ones they
 * are goes along, and they wait there to be downloaded again when the person says so.
 */
import { registerCarry } from "@core/carryOver";
import { isOffline } from "@core/offline";
import { pickKept } from "./carryNames";
import { titlesNow } from "./data";
import { allVideos } from "./model";
import { useShared } from "./shared";

export function installTvCarry() {
  registerCarry("tv", () => pickKept(localStorage));
  registerCarry("downloaded", () => titlesNow().flatMap(allVideos).map((v) => v.file.key).filter(isOffline));
  // What's in them is read again.
  registerCarry("shared", () => useShared.getState().list.map(({ id, hash, title, owner, name }) => ({ id, hash, title, owner, name, items: [] })));
}
