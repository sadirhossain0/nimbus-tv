/**
 * Search: titles (name, year, genre, cast), episodes (by name or "s2e3"), and the app itself —
 * settings open on their card, actions do what their buttons do. Everything is reachable with
 * the remote: Down from the search field goes to the first result.
 */
import {
  FolderSharedRounded,
  GroupAddRounded,
  SubtitlesRounded,
  LayersRounded,
  LinkRounded,
  SyncAltRounded,
  AddRounded, AnimationRounded, AutoFixHighRounded, BackupRounded, CloudSyncRounded, CollectionsBookmarkRounded, DownloadDoneRounded, EventRounded, InfoOutlined, LiveTvRounded, MonitorHeartRounded,
  LogoutRounded, MovieRounded, PaletteRounded, PlayCircleRounded, SearchRounded, SkipNextRounded, SmartToyRounded, SyncRounded,
  SystemUpdateRounded,
  PeopleRounded, SwitchAccountRounded,
  PhonelinkRounded,
  GroupsRounded,
  MicRounded,
  HistoryRounded,
  CloseRounded,
  InsightsRounded,
} from "@mui/icons-material";
import { PosterRow } from "./homes";
import { unwatched } from "./homeRows";
import { Box, Button, ButtonBase, Chip, IconButton, InputBase, Tooltip, Typography } from "@mui/material";
import { rank, type Entry } from "@core/finder";
import { sync, useLibrary } from "@core/library";
import { checkForUpdates, useUpdates } from "@core/updates";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTitles } from "./data";
import { switchProfile, useProfiles } from "./profiles";
import { useKid } from "./kids";
import { episodeLabel, type Title, type Video } from "./model";
import { nativePlayerExists } from "./nativeMedia";
import { go, section } from "./nav";
import { openTitle } from "./Peek";
import { libraryGenres, searchEpisodes, searchTitles, type SearchInfo } from "./search";
import { type Person, tmdbOn, useTmdb } from "./tmdb";
import { traktAvailable } from "./trakt";
import { linksAvailable } from "./UploadLinksCard";
import { remoteAvailable } from "./phoneRemote";
import { partiesAvailable } from "./party";
import { PersonChip } from "./info";
import { Card, GUTTER, progressOf, titleMeta } from "./ui";
import { listen, useSpoken, useVoice, voiceAvailable } from "./voice";
import { clearSearches, forgetSearch, recentSearches, rememberSearch, useRecent } from "./recentSearches";

const canShare = () => !!useLibrary.getState().backend?.createShare;
const canJoin = () => !!useLibrary.getState().backend?.joinShare;

// ---- settings and actions -------------------------------------------------------------------

/** Settings cards: id `tv-setting-<key>` on the Settings page. */
export type SettingKey = "account" | "health" | "profiles" | "share" | "shared" | "party" | "remote" | "player" | "skips" | "sort" | "versions" | "trakt" | "tmdb" | "subs" | "year" | "appearance" | "backup" | "updates" | "links" | "bot";
export const settingDomId = (k: SettingKey) => `tv-setting-${k}`;

interface Item extends Entry {
  key: string;
  icon: ReactNode;
  sub: string;
  run: () => unknown;
  when?: () => boolean;
}

const realAccount = () => {
  const b = useLibrary.getState().backend;
  return !!b && b.kind !== "demo" && !!b.channelId();
};
const setting = (k: SettingKey, label: string, keywords: string[], icon: ReactNode, when?: () => boolean): Item =>
  ({ key: `s:${k}:${label}`, label, keywords, icon, sub: "Settings", run: () => go({ name: "settings", focus: k }), when });

const SETTINGS: Item[] = [
  setting("account", "Sign out", ["log out", "logout", "leave demo", "account", "switch account"], <LogoutRounded />),
  setting("health", "Library health", ["health", "status", "connection", "telegram", "cache", "clear cache", "broken files", "missing parts"], <MonitorHeartRounded />),
  setting("player", "Video player", ["device player", "web player", "hevc", "mkv", "audio tracks"], <PlayCircleRounded />, nativePlayerExists),
  setting("skips", "Skip intro & credits", ["skip intro", "skip credits", "autoplay", "next episode", "play next"], <SkipNextRounded />),
  setting("sort", "Sorting downloads", ["auto sort", "organize", "unsorted", "file downloads"], <AutoFixHighRounded />),
  setting("trakt", "Trakt", ["trakt", "scrobble", "watched history", "sync watched", "watchlist", "trakt.tv"], <SyncAltRounded />, traktAvailable),
  setting("remote", "Phone remote", ["phone remote", "remote", "phone", "keyboard", "type", "control", "qr", "mobile"], <PhonelinkRounded />, remoteAvailable),
  setting("profiles", "Profiles", ["profiles", "profile", "who's watching", "kids", "pin", "users", "family", "add profile"], <PeopleRounded />),
  setting("share", "Share your library", ["share", "share library", "invite", "friends", "family", "shared library", "share movies"], <GroupAddRounded />, canShare),
  setting("shared", "Shared with you", ["shared with me", "join", "invite link", "friend's library", "shared library"], <FolderSharedRounded />, canJoin),
  setting("party", "Watch together", ["watch together", "watch party", "join party", "party", "watch with friends", "sync play", "group watch"], <GroupsRounded />, partiesAvailable),
  setting("subs", "Subtitles online", ["subtitles", "opensubtitles", "find subtitles", "download subtitles", "captions", "srt"], <SubtitlesRounded />),
  setting("tmdb", "Movie & show info", ["tmdb", "posters", "artwork", "api key", "metadata", "cast", "ratings"], <InfoOutlined />),
  setting("appearance", "Appearance", ["layout", "home style", "top 10", "billboard", "sidebar", "category pills", "theme"], <PaletteRounded />),
  setting("backup", "Backup & restore", ["export settings", "import settings", "back up", "restore"], <BackupRounded />),
  setting("updates", "App updates", ["new version", "update", "upgrade", "version"], <SystemUpdateRounded />),
  setting("links", "Upload links", ["upload link", "send me files", "share", "friends", "upload bot"], <LinkRounded />, linksAvailable),
  setting("bot", "Downloader bot", ["leech", "bot", "telegram bot"], <SmartToyRounded />, realAccount),
];

/** Whether a settings card can show on this device and account (cards without a rule always can). */
export function settingShown(k: SettingKey) {
  const own = SETTINGS.filter((s) => s.key.startsWith(`s:${k}:`));
  return !own.length || own.some((s) => !s.when || s.when());
}

const act = (key: string, label: string, keywords: string[], icon: ReactNode, run: () => unknown, when?: () => boolean): Item =>
  ({ key: `a:${key}`, label, keywords, icon, sub: "Go to", run, when });

const ACTIONS: Item[] = [
  act("movies", "Movies", ["films", "all movies"], <MovieRounded />, () => section({ name: "browse", cat: "movies" })),
  act("series", "TV Series", ["shows", "all shows", "series"], <LiveTvRounded />, () => section({ name: "browse", cat: "series" })),
  act("anime", "Anime", ["all anime"], <AnimationRounded />, () => section({ name: "browse", cat: "anime" })),
  act("unsorted", "Unsorted videos", ["not sorted", "other videos"], <MovieRounded />, () => go({ name: "browse", cat: "unsorted" })),
  act("upcoming", "New & coming up", ["new episodes", "coming soon", "calendar", "schedule", "airing", "upcoming", "next episode", "release dates"], <EventRounded />, () => go({ name: "upcoming" }), tmdbOn),
  act("year", "Your year", ["watch time", "how long", "statistics", "stats", "recap", "hours watched", "most watched", "binge"], <InsightsRounded />, () => go({ name: "year" })),
  act("collections", "Collections", ["movie series", "franchise", "saga", "box set", "film series"], <CollectionsBookmarkRounded />, () => go({ name: "collections" }), tmdbOn),
  act("versions", "Versions", ["duplicates", "duplicate", "copies", "same movie twice", "4k and 1080p", "quality", "remove copies", "versions"], <LayersRounded />, () => go({ name: "versions" })),
  act("sort", "Sort downloads", ["file downloads", "organize", "unsorted"], <AutoFixHighRounded />, () => go({ name: "sort" })),
  act("add", "Add movies & shows", ["upload", "add media", "import", "add videos"], <AddRounded />, () => section({ name: "add" })),
  act("downloads", "Downloads", ["offline", "saved on this device", "watch offline"], <DownloadDoneRounded />, () => section({ name: "downloads" })),
  act("sync", "Sync now", ["refresh", "reload", "new videos"], <SyncRounded />, () => sync()),
  act("switch-profile", "Switch profile", ["who's watching", "change profile", "profiles", "switch user"], <SwitchAccountRounded />, () => switchProfile(), () => useProfiles.getState().list.length > 1),
  act("update", "Check for updates", ["new version", "update the app"], <CloudSyncRounded />, () => {
    go({ name: "settings", focus: "updates" });
    checkForUpdates();
  }),
];

// ---- the screen -------------------------------------------------------------------------------

let spokenTaken = 0;

export function Search() {
  const titles = useTitles();
  const kid = useKid();
  const tm = useTmdb();
  const [q, setQ] = useState("");
  const profile = useProfiles((s) => s.active);
  const rev = useRecent((s) => s.rev);
  const recent = useMemo(() => (kid ? [] : recentSearches(profile)), [kid, profile, rev]);
  useUpdates((s) => s.available); // keep the update action fresh
  // Voice search (and "search for …" from outside the app) fills the box.
  const spoken = useSpoken();
  useEffect(() => {
    if (spoken.n === spokenTaken) return;
    spokenTaken = spoken.n;
    setQ(spoken.text);
  }, [spoken.n, spoken.text]);
  const voice = useVoice();
  const [canTalk] = useState(voiceAvailable);
  useEffect(() => () => useVoice.setState((v) => (v.state === "error" ? { state: "idle", message: "" } : v)), []);

  const infoOf = useMemo(() => (t: Title): SearchInfo | undefined => {
    const m = tm.matches[t.id];
    return m ? tm.info[`${m.type}:${m.id}`] : undefined;
  }, [tm.matches, tm.info]);
  const nameOf = useMemo(() => (t: Title, v: Video) => {
    const m = tm.matches[t.id];
    if (!m || m.type !== "tv" || v.episode === undefined) return undefined;
    return tm.seasons[`s:${m.id}:${v.season ?? 1}`]?.find((e) => e.e === v.episode)?.name;
  }, [tm.matches, tm.seasons]);

  const query = q.trim();
  const titleHits = useMemo(() => searchTitles(titles, query, infoOf), [titles, query, infoOf]);
  const episodeHits = useMemo(() => searchEpisodes(titles, query, nameOf), [titles, query, nameOf]);
  // Kids profiles: titles only, and the way back to "Who's watching?".
  const appHits = query ? rank(query, (kid ? ACTIONS.filter((i) => i.key === "a:switch-profile") : [...ACTIONS, ...SETTINGS]).filter((i) => !i.when || i.when()), 6) : [];
  // People in the cast & crew of your titles (from info already loaded).
  const people = useMemo(() => {
    if (query.length < 2 || kid) return []; // kids: no person pages
    const all = new Map<number, Person & { label: string }>();
    for (const t of titles) {
      const m = tm.matches[t.id];
      const info = m ? tm.info[`${m.type}:${m.id}`] : undefined;
      for (const p of [...(info?.crew || []), ...(info?.cast || [])]) if (p.id && !all.has(p.id)) all.set(p.id, { ...p, label: p.name });
    }
    return rank(query, [...all.values()], 8);
  }, [titles, tm.matches, tm.info, query, kid]);
  const genres = useMemo(() => libraryGenres(titles, infoOf).slice(0, 12), [titles, infoOf]);
  const newest = useMemo(() => titles.filter((t) => t.cat !== "unsorted").sort((a, b) => b.added - a.added).slice(0, 15), [titles]);
  // Not the same posters twice in a row.
  const fresh = useMemo(() => { const seen = new Set(newest.map((t) => t.id)); return unwatched(titles).filter((t) => !seen.has(t.id)).slice(0, 15); }, [titles, newest]);
  const nothing = query && !titleHits.length && !episodeHits.length && !appHits.length && !people.length;

  // Remote: Up from the top row of results goes back to the search field (not to the side rail).
  const results = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const mark = () => {
      const items = [...(results.current?.querySelectorAll<HTMLElement>("[data-nav]") || [])];
      const top = Math.min(...items.map((el) => el.getBoundingClientRect().top));
      for (const el of items) {
        if (el.getBoundingClientRect().top < top + 8) el.setAttribute("data-nav-up", "[data-testid=tv-search]");
        else el.removeAttribute("data-nav-up");
      }
    };
    mark();
    addEventListener("resize", mark);
    return () => removeEventListener("resize", mark);
  });

  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 1.25, borderRadius: 3, bgcolor: "rgba(255,255,255,0.08)", maxWidth: 820, mb: 3,
        "&:focus-within": { boxShadow: "0 0 0 2px #fff" } }}>
        <SearchRounded sx={{ fontSize: 30, color: "text.secondary" }} />
        <InputBase autoFocus fullWidth placeholder="Titles, episodes, actors, genres, settings" value={q} onChange={(e) => setQ(e.target.value)}
          inputProps={{ "data-nav": true, "data-nav-autofocus": true, "data-testid": "tv-search", "aria-label": "Search" }} sx={{ fontSize: { xs: 20, md: "clamp(20px, 2.9vw, 26px)" } }} />
        {canTalk && (
          <Tooltip title={voice.state === "listening" ? "Stop listening" : "Search by voice"}>
            <IconButton data-nav data-testid="search-voice" onClick={listen} aria-pressed={voice.state === "listening"}
              aria-label={voice.state === "listening" ? "Stop listening" : "Search by voice"}
              sx={{ color: voice.state === "listening" ? "#fff" : "text.secondary", bgcolor: voice.state === "listening" ? "error.main" : "transparent",
                "&:hover, &:focus-visible": { bgcolor: voice.state === "listening" ? "error.dark" : "rgba(255,255,255,0.14)", outline: "2px solid #fff" },
                "@keyframes nimbus-listen": { "0%": { boxShadow: "0 0 0 0 rgba(244,67,54,0.6)" }, "100%": { boxShadow: "0 0 0 14px rgba(244,67,54,0)" } },
                animation: voice.state === "listening" ? "nimbus-listen 1.2s ease-out infinite" : "none",
                "@media (prefers-reduced-motion: reduce)": { animation: "none" } }}>
              <MicRounded sx={{ fontSize: 30 }} />
            </IconButton>
          </Tooltip>
        )}
      </Box>
      {(voice.state === "listening" || voice.message) && (
        <Typography role="status" data-testid="search-voice-status" sx={{ mt: -2, mb: 3, color: voice.state === "error" ? "warning.light" : "text.secondary" }}>
          {voice.state === "listening" ? "Listening… say a title, actor or genre." : voice.message}
        </Typography>
      )}

      {/* Opening a result keeps the search under "Recent searches" (not for kids profiles). */}
      <Box ref={results} onClickCapture={() => { if (query && !kid) rememberSearch(profile, query); }}>
      {!query && recent.length > 0 && (
        <Box data-testid="search-recent" sx={{ mb: 3, maxWidth: 820 }}>
          <Box sx={{ display: "flex", alignItems: "center", mb: 1 }}>
            <Typography variant="h6" sx={{ flex: 1, fontSize: { xs: 17, md: 20 } }}>Recent searches</Typography>
            <Button data-nav data-testid="search-recent-clear" size="small" onClick={() => clearSearches(profile)} sx={{ color: "text.secondary", "&:focus-visible": { outline: "2px solid #fff" } }}>Clear</Button>
          </Box>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            {recent.map((r) => (
              <Chip key={r} data-nav clickable data-testid="search-recent-item" icon={<HistoryRounded />} label={r} onClick={() => setQ(r)}
                // (Not from the keyboard: Backspace there means Back.)
                onDelete={(e: any) => { if (e?.type !== "keyup") forgetSearch(profile, r); }}
                deleteIcon={<CloseRounded aria-label={`Remove ${r}`} data-testid="search-recent-remove" />}
                sx={{ fontSize: 15, height: 38, px: 0.5, "&:focus-visible": { outline: "2px solid #fff" } }} />
            ))}
          </Box>
        </Box>
      )}
      {!query && genres.length > 0 && (
        <Box data-testid="search-genres" sx={{ mb: 3 }}>
          <Typography variant="h6" sx={{ mb: 1.25, fontSize: { xs: 17, md: 20 } }}>Browse by genre</Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            {genres.map((g) => <Chip key={g} data-nav clickable label={g} onClick={() => setQ(g)} sx={{ fontSize: 15, height: 38, px: 0.5 }} />)}
          </Box>
        </Box>
      )}

      {/* Before you type: something to pick, also without recent searches or movie info. (The rows bring their own margins.) */}
      {!query && titles.length > 0 && (
        <Box data-testid="search-start" sx={{ mx: { xs: -2, md: "-4vw" } }}>
          <PosterRow title="Recently added" list={newest} testid="search-recent-added" />
          <PosterRow title="Unwatched" list={fresh} testid="search-unwatched" />
        </Box>
      )}

      {nothing && <Typography color="text.secondary" data-testid="search-nothing">Nothing matches “{query}”.</Typography>}

      {titleHits.length > 0 && (
        <Group title="Movies & shows" testid="search-titles">
          <Grid>
            {titleHits.map(({ title: t, why }) => (
              <Card key={t.id} title={t} width="100%" onClick={() => openTitle(t)} sub={why ? `${why} · ${titleMeta(t)}` : titleMeta(t)} />
            ))}
          </Grid>
        </Group>
      )}

      {people.length > 0 && (
        <Group title="People" testid="search-people">
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            {people.map((p) => <PersonChip key={p.id} p={p} sub={p.job || "Cast"} />)}
          </Box>
        </Group>
      )}

      {episodeHits.length > 0 && (
        <Group title="Episodes" testid="search-episodes">
          <Grid>
            {episodeHits.map(({ title: t, video: v, name }) => (
              <Card key={v.file.key} title={t} video={v} width="100%" label={`${episodeLabel(v)} · ${name}`} sub={t.name} progress={progressOf(v)}
                onClick={() => go({ name: "player", titleId: t.id, key: v.file.key })} />
            ))}
          </Grid>
        </Group>
      )}

      {appHits.length > 0 && (
        <Group title="Settings & shortcuts" testid="search-app">
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(auto-fill, minmax(300px, 1fr))" }, gap: 1.5 }}>
            {appHits.map((i) => (
              <ButtonBase key={i.key} data-nav data-testid="search-app-hit" onClick={() => i.run()} focusRipple={false}
                sx={{ justifyContent: "flex-start", gap: 1.75, px: 2, py: 1.5, borderRadius: 2.5, bgcolor: "rgba(255,255,255,0.06)", textAlign: "left",
                  "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.14)", outline: "2px solid #fff" } }}>
                <Box sx={{ display: "grid", placeItems: "center", "& svg": { fontSize: 28 } }}>{i.icon}</Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography noWrap sx={{ fontWeight: 700, fontSize: { xs: 15, md: 17 } }}>{i.label}</Typography>
                  <Typography noWrap sx={{ fontSize: 13, color: "text.secondary" }}>{i.sub}</Typography>
                </Box>
              </ButtonBase>
            ))}
          </Box>
        </Group>
      )}
      </Box>
    </Box>
  );
}

function Group({ title, testid, children }: { title: string; testid: string; children: ReactNode }) {
  return (
    <Box data-testid={testid} sx={{ mb: 4 }}>
      <Typography variant="h6" sx={{ mb: 1.5, fontSize: { xs: 17, md: 20 } }}>{title}</Typography>
      {children}
    </Box>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))", md: "repeat(auto-fill, minmax(260px, 1fr))" }, gap: { xs: 1.5, md: 2.5 } }}>
      {children}
    </Box>
  );
}
