/**
 * What the native Nimbus TV takes over beside what both apps have (@core/carryOver): it keeps the
 * same things under the same names, so most go along as they are. Read by native/core/src/carry.rs.
 *
 * Downloaded videos are in the page's own storage, which a native app can't read. Which ones they
 * are goes along, and they wait there to be downloaded again when the person says so.
 */
import { registerCarry } from "@core/carryOver";
import { useLibrary } from "@core/library";
import { categoryOf } from "@core/meta";
import { isOffline } from "@core/offline";
import { pickKept } from "./carryNames";
import { sharedFilesNow, useShared } from "./shared";

export function installTvCarry() {
  registerCarry("tv", () => pickKept(localStorage));
  registerCarry("downloaded", () => [...useLibrary.getState().files, ...sharedFilesNow()].filter((f) => isOffline(f.key) && categoryOf(f.name) === "video").map((f) => f.key));
  // What's in them is read again.
  registerCarry("shared", () => useShared.getState().list.map(({ id, hash, title, owner, name }) => ({ id, hash, title, owner, name, items: [] })));
}
