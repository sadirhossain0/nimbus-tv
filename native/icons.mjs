// The apps' own icons, from the same set the web app uses:  node native/icons.mjs   (after npm ci)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const ICONS = { go: "ArrowForwardRounded", small: "PictureInPictureAltRounded", mic: "MicRounded", cast: "CastRounded", tv: "TvRounded", share: "FolderSharedRounded", downloaded: "DownloadDoneRounded", downloading: "DownloadingRounded", chat: "ChatBubbleRounded", cloud: "CloudRounded", moon: "BedtimeRounded", skip: "FastForwardRounded", search: "SearchRounded", home: "HomeRounded", movies: "MovieRounded", shows: "LiveTvRounded", anime: "AnimationRounded", list: "BookmarkRounded", listadd: "BookmarkBorderRounded", settings: "SettingsRounded", play: "PlayArrowRounded", pause: "PauseRounded", back: "ArrowBackRounded", less: "Replay10Rounded", more: "Forward10Rounded", next: "SkipNextRounded", info: "InfoOutlined", shuffle: "ShuffleRounded", again: "ReplayRounded", done: "CheckCircleRounded", notdone: "CheckCircleOutlineRounded", subs: "SubtitlesRounded", sound: "VolumeUpRounded", muted: "VolumeOffRounded", full: "FullscreenRounded", unfull: "FullscreenExitRounded", trailer: "TheatersRounded", menu: "MoreHorizRounded", star: "StarRounded", people: "PersonRounded", together: "GroupsRounded", lock: "LockRounded", sort: "InboxRounded", filter: "TuneRounded", close: "CloseRounded", add: "AddRounded", download: "DownloadRounded", small: "PictureInPictureAltRounded" };
const paths = (n) => {
  const js = readFileSync(new URL(`../node_modules/@mui/icons-material/${n}.js`, import.meta.url), "utf8");
  return [...js.matchAll(/\bd: "([^"]+)"/g)].map((m) => m[1]).concat([...js.matchAll(/cx: "([\d.]+)",\s*cy: "([\d.]+)",\s*r: "([\d.]+)"/g)].map(([, x, y, r]) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`));
};
mkdirSync(new URL("linux/icons/", import.meta.url), { recursive: true });
mkdirSync(new URL("android/app/src/main/res/drawable/", import.meta.url), { recursive: true });
for (const [name, from] of Object.entries(ICONS)) {
  const all = paths(from);
  if (!all.length) throw new Error(`No drawing in ${from}`);
  writeFileSync(new URL(`linux/icons/tv-${name}-symbolic.svg`, import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${all.map((d) => `<path d="${d}"/>`).join("")}</svg>\n`);
  writeFileSync(new URL(`android/app/src/main/res/drawable/ic_${name}.xml`, import.meta.url), `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">${all.map((d) => `<path android:fillColor="#fff" android:pathData="${d}"/>`).join("")}</vector>\n`);
}
