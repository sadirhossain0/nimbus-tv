import { NS } from "@config";

/** By name. A Trakt sign-in belongs to the app's own Trakt number: with another one it's of no use. */
const NAMES = [
  "watch", "watch-pending", "profile", "device", "versions", "show-langs", "sub-lang", "sub-style", "sub-offsets", "sound", "layout", "tmdb-key", "tmdb-off", "os-key",
  "autoplay", "auto-skip", "find-skips", "auto-sort", "still-watching", "on-top", "download-prefs", "downloads", "autodl", "autodl-keys", "remote", "art-tried", "fp-tried", "first-finds-dismissed",
];
/** One for each profile. */
const EACH = ["watch.", "time-", "channels-", "recent-searches-", "continue-hidden-"];

/** `all`: this device's storage. */
export function pickKept(all: Pick<Storage, "length" | "key" | "getItem">): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < all.length; i++) {
    const key = all.key(i) || "";
    if (!key.startsWith(`${NS}-`)) continue;
    const name = key.slice(NS.length + 1);
    if (NAMES.includes(name) || EACH.some((e) => name.startsWith(e)) || (name === "trakt" && !all.getItem(`${NS}-trakt-id`))) out[name] = all.getItem(key) || "";
  }
  return out;
}
