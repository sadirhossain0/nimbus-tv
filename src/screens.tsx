import { plainText } from "@core/plainError";
import { HomeShapes } from "./Shapes";
import { TrailerButton } from "./Trailer";
import {
  AddRounded, AnimationRounded, CollectionsBookmarkRounded, EventRounded, DeleteOutlineRounded, DownloadDoneRounded, DownloadRounded, DriveFileMoveRounded, LiveTvRounded, LogoutRounded, MovieRounded, PlayArrowRounded,
  SearchRounded,
  FolderSharedRounded,
  GroupsRounded,
  AccountCircleRounded, PlayCircleRounded, VideoLibraryRounded, PaletteRounded, InfoOutlined, CloudOffRounded, RefreshRounded, WarningAmberRounded,
} from "@mui/icons-material";
import {
  Box, Button, ButtonBase, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, InputBase, List, ListItemButton, ListItemText, Typography,
  useMediaQuery,
} from "@mui/material";
import { APP_NAME, APP_VERSION } from "@config";
import { ReportCard, ShortcutsCard } from "./ReportCard";
import { HealthCard } from "./HealthCard";
import { deleteForever, isShared, moveFiles, sync, useLibrary } from "@core/library";
import { endSession, logout } from "@core/session";
import { useSettings } from "@core/settings";
import { checkForUpdates, dismissUpdate, updateLabel, useUpdates } from "@core/updates";
import { installUpdateHere, platformLabel } from "./webos";
import { showWhatsNew } from "@core/whatsNew";
import { NATIVE_PREF, nativePlayerExists } from "./nativeMedia";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CastRow, FindInfo, TmdbCard } from "./info";
import { TitleHeader } from "./TitleHeader";
import { AutoDownloadCard } from "./AutoDownloadCard";
import { DownloadQueue, DownloadSettingsCard } from "./DownloadManager";
import { download, downloadedOf, removeDownloads, useDownloads } from "./downloads";
import { useOffline } from "@core/offline";
import { BackupCard } from "./BackupCard";
import { useUpdateDot } from "./chrome";
import { YourYearCard } from "./YourYear";
import { SkipsCard } from "./SkipsCard";
import { SortBanner, SortCard } from "./SortScreen";
import { FirstFinds, useFirstFindsBusy } from "./FirstFindsCard";
import { AppearanceCard, useLayout } from "./layouts";
import { NewEpisodesRow, PosterRow, SearchBar, SourceRows, TopTenRow, usePillTitles } from "./homes";
import { recentMovies, topTen, unwatched } from "./homeRows";
import { type Episode, img, loadSeason, resolveAll, tmdbOn, useInfo } from "./tmdb";
import { useVideoPicture } from "./art";
import { useTitle, useTitles } from "./data";
import { allVideos, CATS, continueWatching, copiesOf, episodeLabel, fmtDuration, hasWatched, isFinished, nextUp, type Cat, type Title, type Video } from "./model";
import { EpisodeWatchedButton, MarkWatchedButton } from "./Watched";
import { go, back, replace } from "./nav";
import { clearLocalProgress } from "./progress";
import { ACCENT, TIGHT, TIGHT_QUERY, WIDE } from "./theme";
import { Card, GUTTER, Hero, Img, ProgressLine, Row, ROW_MAX, SeeAllCard, TitleGrid, useWide, progressOf, titleMeta } from "./ui";
import { infoLine } from "./info";
import { type SettingKey, settingDomId, settingShown } from "./SearchScreen";
import { openTitle } from "./Peek";
import { CollectionRow } from "./Collections";
import { AiringLine, MissingLine, UpcomingRow } from "./Upcoming";
import { EpisodeVersions, VersionsCard, VersionsSection } from "./VersionScreens";
import { TraktCard, WatchlistButton, WatchlistRow } from "./TraktCard";
import { FilterButton, FilterDialog, useBrowseFilters } from "./FilterUI";
import { UploadLinksCard } from "./UploadLinksCard";
import { PhoneRemoteCard } from "./PhoneRemoteCard";
import { SubsOnlineCard } from "./SubsOnlineCard";
import { KidsButton, ProfilesCard } from "./ProfilesUI";
import { ShareCard, SharedWithYouCard, useShareOf, useSharedRows } from "./ShareCards";
import { partiesAvailable } from "./party";
import { PartyDialog, WatchTogetherCard } from "./PartyUI";
import { MyListButton } from "./MyListUI";
import { ContinueButton, EditCard, EditContinue } from "./ContinueUI";
import { hiddenNow, isHidden, useContinueHidden } from "./continueHidden";
import { useMyList } from "./mylist";
import { useBecauseYouWatched, useMoreLikeThis } from "./recommend";
import { useKid } from "./kids";
import { ChannelsIcon, ChannelsRow } from "./ChannelsUI";
import { disconnectTrakt } from "./trakt";
import { usePreloadShown } from "./preload";

export function playTitle(t: Title, fromStart = false) {
  const up = nextUp(t);
  go({ name: "player", titleId: t.id, key: up.video.file.key, fromStart: fromStart || up.how === "done" });
}

export function playVideo(t: Title, v: Video, fromStart = false) {
  go({ name: "player", titleId: t.id, key: v.file.key, fromStart });
}

// ---- Home -------------------------------------------------------------------------------

export function Home() {
  const all = useTitles();
  const syncing = useLibrary((s) => s.syncing);
  // Telegram couldn't be reached or refused the listing (not offline: that has its own notice).
  const failed = useLibrary((s) => !s.offline && !s.syncing && !!s.error);
  const layout = useLayout((s) => s.layout);
  // Category pills: everything on Home follows the one picked.
  const pillTitles = usePillTitles(all);
  const titles = layout === "pills" ? pillTitles : all;
  const hiddenRev = useContinueHidden((s) => s.rev);
  const cont = useMemo(() => {
    const h = hiddenNow();
    return continueWatching(titles, (t) => isHidden(h, t));
  }, [titles, hiddenRev]);
  // The first two you're in the middle of: likely next, and on a phone nothing rests on them first.
  usePreloadShown(cont[0]?.up.video);
  usePreloadShown(cont[1]?.up.video);
  useEffect(() => resolveAll(all), [all]);
  const top = useMemo(() => topTen(titles), [titles]);
  // While the first-run import runs, stay on the welcome screen so its progress stays in view.
  const findsBusy = useFirstFindsBusy();
  // (Home's banner runs under the top bar; these don't.)
  if (findsBusy) return <Box sx={{ pt: "var(--chrome-top)" }}><Welcome /></Box>;
  // Nothing saved here yet and the listing failed: say so, rather than "add movies" as if the library were empty.
  if (!all.length) return <Box sx={{ pt: "var(--chrome-top)" }}>{syncing ? <HomeShapes banner={layout !== "sidebar"} label="Loading your library…" /> : failed ? <SyncFailed /> : <Welcome />}</Box>;
  if (layout === "sidebar") {
    return (
      <Box sx={{ pb: 8 }} data-testid="home-sidebar">
        <SearchBar />
        {failed && <SyncBanner />}
        <Box sx={{ mt: 1 }}><HomeRows titles={titles} cont={cont} /></Box>
      </Box>
    );
  }
  // The banner: your #1 (Top 10), else what you're in the middle of, else the newest.
  const newest = [...titles].filter((t) => t.cat !== "unsorted").sort((a, b) => b.added - a.added)[0] || titles[0];
  const pick: { title: Title; kicker: ReactNode } | null =
    layout === "top10" && top.list.length >= 3
      ? { title: top.list[0], kicker: <><TopTag />#1 in your library{top.thisWeek ? " this week" : ""}</> }
      : cont[0] ? { title: cont[0].title, kicker: "Continue watching" }
      : newest ? { title: newest, kicker: "New in your library" } : null;
  return (
    <Box sx={{ pb: 8 }} data-testid={`home-${layout}`}>
      {pick ? (
        <Hero condensed title={pick.title} kicker={pick.kicker} onPlay={() => playTitle(pick.title)} onInfo={() => go({ name: "title", id: pick.title.id })} />
      ) : (
        <Box sx={{ height: { xs: 24, md: 110 } }} />
      )}
      <Box sx={{ mt: pick ? { xs: -2, md: -8 } : 0, position: "relative", "@media (max-height: 640px)": { mt: pick ? -1 : 0 } }}>
        {failed && <SyncBanner />}
        {!titles.length && <Typography color="text.secondary" sx={{ px: GUTTER, py: 6 }}>Nothing here yet.</Typography>}
        {layout === "top10" && <TopTenRow top={top} />}
        <HomeRows titles={titles} cont={cont} />
      </Box>
    </Box>
  );
}

function TopTag() {
  return <Box component="span" sx={{ px: 0.75, py: 0.15, borderRadius: 0.75, bgcolor: "#ffb020", color: "#000", fontWeight: 900, fontSize: "0.85em", letterSpacing: "0.03em" }}>TOP 10</Box>;
}

/** The rows every home layout shows, in order. */
function HomeRows({ titles, cont }: { titles: Title[]; cont: ReturnType<typeof continueWatching> }) {
  const [editing, setEditing] = useState<Title[] | null>(null);
  const offline = useLibrary((s) => s.offline);
  const keys = useOffline((s) => s.keys);
  const downloaded = useMemo(() => downloadedOf(titles, keys), [titles, keys]);
  const movies = useMemo(() => recentMovies(titles), [titles]);
  const fresh = useMemo(() => unwatched(titles), [titles]);
  const byCat = (c: Cat) => titles.filter((t) => t.cat === c);
  const unsorted = byCat("unsorted");
  const catRow = (c: Cat, label: string) => {
    const list = byCat(c);
    return list.length ? (
      <Row title={label} testid={`row-${c}`}>
        {list.slice(0, ROW_MAX).map((t) => <Card key={t.id} title={t} onClick={() => openTitle(t)} sub={titleMeta(t)} />)}
        {list.length > ROW_MAX && <SeeAllCard count={list.length} onClick={() => go({ name: "browse", cat: c })} />}
      </Row>
    ) : null;
  };
  return (
    <>
      {offline && (
        <Typography data-testid="offline-note" sx={{ px: GUTTER, mb: 1.5, color: "#ffd479", fontWeight: 600 }}>
          You're offline: your downloads play; other videos need internet.
        </Typography>
      )}
      {offline && downloaded.length > 0 && (
        <Row title="Downloads" testid="row-downloads">
          {downloaded.flatMap(({ title, videos }) => videos.map((v) => (
            <Card key={v.file.key} title={title} video={v} onClick={() => playVideo(title, v)} label={title.name} sub={title.kind === "show" ? `${episodeLabel(v)} · ${v.name}` : undefined} progress={progressOf(v)} />
          )))}
        </Row>
      )}
      <SortBanner />
      {cont.length > 0 && (
        <Row title="Continue watching" testid="row-continue">
          {cont.map(({ title, up }) => (
            <Card key={title.id} title={title} video={up.video} onClick={() => playVideo(title, up.video)} preload={up.video}
              label={title.name}
              sub={title.kind === "show" ? `${up.how === "next" ? "Next: " : ""}${episodeLabel(up.video)} · ${up.video.name}` : up.video.progress ? `${fmtDuration(up.video.progress.d - up.video.progress.t)} left` : undefined}
              progress={up.how === "resume" ? progressOf(up.video) : undefined} />
          ))}
          <EditCard onClick={() => setEditing(cont.map((c) => c.title))} />
        </Row>
      )}
      {editing && <EditContinue titles={editing} onClose={() => setEditing(null)} />}
      <NewEpisodesRow titles={titles} />
      <PosterRow title="Recently added movies" list={movies} testid="row-recent-movies" more={() => go({ name: "browse", cat: "movies" })} />
      <MyListRow titles={titles} />
      <ChannelsRow titles={titles} />
      <SharedRows titles={titles} />
      <BecauseRows titles={titles} />
      {catRow("series", "TV Series")}
      {catRow("anime", "Anime")}
      <PosterRow title="Unwatched in your library" list={fresh} testid="row-unwatched" />
      <SourceRows titles={titles} />
      <UpcomingRow titles={titles} />
      <WatchlistRow />
      {unsorted.length > 0 && (
        <Row title="Unsorted · from your downloads" testid="row-unsorted">
          {unsorted.slice(0, ROW_MAX).map((t) => <Card key={t.id} title={t} onClick={() => go({ name: "title", id: t.id })} sub="Open to sort into Movies, TV Series or Anime" />)}
          {unsorted.length > ROW_MAX && <SeeAllCard count={unsorted.length} onClick={() => go({ name: "browse", cat: "unsorted" })} />}
        </Row>
      )}
    </>
  );
}

/** Home: a row for each library shared with you ("From Alex"). */
function SharedRows({ titles }: { titles: Title[] }) {
  const rows = useSharedRows(titles);
  return (
    <>
      {rows.map((r) => (
        <Row key={r.id} title={r.label} testid="row-shared">
          {r.titles.slice(0, ROW_MAX).map((t) => <Card key={t.id} title={t} onClick={() => openTitle(t)} sub={titleMeta(t)} progress={progressOf(nextUp(t).video)} />)}
        </Row>
      ))}
    </>
  );
}

/** Home: the watching profile's My List. */
function MyListRow({ titles }: { titles: Title[] }) {
  const list = useMyList(titles);
  if (!list.length) return null;
  return (
    <Row title="My List" testid="row-mylist">
      {list.slice(0, ROW_MAX).map((t) => <Card key={t.id} title={t} onClick={() => openTitle(t)} sub={titleMeta(t)} progress={progressOf(nextUp(t).video)} />)}
    </Row>
  );
}

/** Home: "Because you watched X", from what this profile watched last. */
function BecauseRows({ titles }: { titles: Title[] }) {
  const rows = useBecauseYouWatched(titles);
  return (
    <>
      {rows.map(({ seed, list }) => (
        <Row key={seed.id} title={`Because you watched ${seed.name}`} testid="row-because">
          {list.slice(0, ROW_MAX).map((t) => <Card key={t.id} title={t} onClick={() => openTitle(t)} sub={titleMeta(t)} />)}
        </Row>
      ))}
    </>
  );
}

/** A title's page: other titles in the library like it. */
function MoreLikeThisRow({ title }: { title: Title }) {
  const list = useMoreLikeThis(title);
  if (!list.length) return null;
  return (
    <Box sx={{ mt: 4 }} data-testid="row-morelike" data-row>
      <Typography variant="h6" sx={{ mb: 1 }}>More like this</Typography>
      <Box sx={{ display: "flex", gap: 1.5, overflowX: "auto", py: 1, px: 0.5, mx: -0.5, scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
        {list.map((t) => <Card key={t.id} title={t} onClick={() => openTitle(t)} sub={titleMeta(t)} progress={progressOf(nextUp(t).video)} />)}
      </Box>
    </Box>
  );
}

function Loading({ text }: { text: string }) {
  return <Box sx={{ minHeight: "70vh", display: "grid", placeItems: "center", color: "text.secondary" }}>{text}</Box>;
}

const sentence = (t: string) => (/[.!?]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`);

/** The listing failed because the Telegram login has ended: trying again can't help, signing in can. */
const SIGNED_OUT = plainText(new Error("SESSION_REVOKED"));
const useSignedOut = () => useLibrary((s) => !!s.error && s.error.includes(SIGNED_OUT));
const retry = (out: boolean) => (out ? endSession() : void sync());

/** The library couldn't be listed and nothing is saved on this device yet. */
function SyncFailed() {
  const error = useLibrary((s) => s.error);
  const out = useSignedOut();
  return (
    <Box sx={{ minHeight: "70vh", display: "grid", placeItems: "center", px: 3, textAlign: "center" }} data-testid="sync-failed">
      <Box sx={{ maxWidth: 560 }}>
        <CloudOffRounded sx={{ fontSize: 64, color: "text.secondary" }} />
        <Typography variant="h4" sx={{ mt: 1, fontSize: { xs: 26, md: 34 } }}>{out ? "Your Telegram sign-in has ended" : "Couldn't load your library"}</Typography>
        <Typography color="text.secondary" sx={{ mt: 1.25, fontSize: { xs: 15, md: 17 } }}>
          {out ? "Sign in again to see your library." : sentence(error.replace(/^Sync failed: /, ""))} Your movies and shows are safe in Telegram.
        </Typography>
        <Button data-nav data-nav-autofocus data-testid="sync-retry" size="large" variant="contained" startIcon={out ? undefined : <RefreshRounded />} onClick={() => retry(out)} sx={{ mt: 3, px: 4 }}>
          {out ? "Sign in again" : "Try again"}
        </Button>
      </Box>
    </Box>
  );
}

/** Home with what's saved on this device, when the latest listing failed. */
function SyncBanner() {
  const out = useSignedOut();
  return (
    <Box data-testid="sync-banner" role="status" sx={{ mx: GUTTER, mb: 2, px: 2, py: 1.25, display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap",
      borderRadius: 2, bgcolor: "rgba(255,176,32,0.12)", border: "1px solid rgba(255,176,32,0.35)", position: "relative", zIndex: 2 }}>
      <WarningAmberRounded sx={{ color: "#ffb020" }} />
      <Typography sx={{ flex: 1, minWidth: 200, fontSize: { xs: 14, md: 16 } }}>
        {out ? "Your Telegram sign-in has ended." : "Couldn't update your library."} Showing what's saved on this device.
      </Typography>
      <Button data-nav data-testid="sync-retry" size="small" startIcon={out ? undefined : <RefreshRounded />} onClick={() => retry(out)}>{out ? "Sign in again" : "Try again"}</Button>
    </Box>
  );
}

function Welcome() {
  return (
    <Box sx={{ minHeight: "88vh", display: "grid", placeItems: "center", px: 3, textAlign: "center",
      background: "radial-gradient(60% 50% at 50% 30%, rgba(139,92,255,0.18), transparent 70%)" }}>
      <Box sx={{ maxWidth: 620 }}>
        <MovieRounded sx={{ fontSize: 72, color: "#b393ff" }} />
        <Typography variant="h3" sx={{ mt: 1, fontSize: { xs: 30, md: 44 } }}>Your cinema, on your Telegram</Typography>
        <Typography color="text.secondary" sx={{ mt: 1.5, fontSize: { xs: 15, md: 18 } }}>
          Add movies, TV series and anime. They're stored in a private channel in your Telegram, with posters and seek previews made on
          this device, and stream to every screen you use {APP_NAME} on.
        </Typography>
        <Button data-nav data-nav-autofocus data-testid="welcome-add" size="large" startIcon={<AddRounded />} onClick={() => go({ name: "add" })}
          sx={{ mt: 3, px: 4, py: 1.5, fontSize: 18, background: ACCENT, color: "#fff" }}>
          Add movies & shows
        </Button>
        <FirstFinds />
      </Box>
    </Box>
  );
}

// ---- Browse a category ------------------------------------------------------------------

const EMPTY: Record<Cat, { icon: typeof MovieRounded; what: string; text: string }> = {
  movies: { icon: MovieRounded, what: "movies", text: "Movies you add show up here, with posters and details." },
  series: { icon: LiveTvRounded, what: "shows", text: "Shows you add show up here, sorted into seasons and episodes." },
  anime: { icon: AnimationRounded, what: "anime", text: "Anime you add shows up here, sorted into seasons and episodes." },
  unsorted: { icon: MovieRounded, what: "unsorted videos", text: "Videos that aren't in a category yet show up here." },
};

/** A category with nothing in it: say what goes here, with one button to add some. */
function EmptyCategory({ cat }: { cat: Cat }) {
  const { icon: Icon, what, text } = EMPTY[cat];
  return (
    <Box data-testid="browse-empty" sx={{ display: "grid", placeItems: "center", textAlign: "center", py: { xs: 8, md: 12 } }}>
      <Icon sx={{ fontSize: { xs: 56, md: 72 }, color: "#b393ff" }} />
      <Typography variant="h5" sx={{ mt: 1.5, fontSize: { xs: 22, md: 28 } }}>No {what} yet</Typography>
      <Typography color="text.secondary" sx={{ mt: 1, maxWidth: 520, fontSize: { xs: 15, md: 17 } }}>{text}</Typography>
      {cat !== "unsorted" && (
        <Button data-nav data-nav-autofocus data-testid="browse-empty-add" size="large" startIcon={<AddRounded />} onClick={() => go({ name: "add", cat })}
          sx={{ mt: 3, px: 4, background: ACCENT, color: "#fff" }}>
          Add {what}
        </Button>
      )}
    </Box>
  );
}

/** A header button: icon and words, or just the icon on phones (the words become its label). */
function HeaderButton({ testid, icon, label, compact, onClick }: { testid: string; icon: ReactNode; label: string; compact?: boolean; onClick: () => void }) {
  return compact
    ? <IconButton data-nav data-testid={testid} aria-label={label} title={label} onClick={onClick} sx={{ color: "primary.light", "&:focus-visible": { outline: "3px solid #fff" } }}>{icon}</IconButton>
    : <Button data-nav data-testid={testid} startIcon={icon} onClick={onClick}>{label}</Button>;
}

export function Browse({ cat }: { cat: Cat }) {
  const titles = useTitles();
  const [sort, setSort] = useState<"added" | "name" | "year">("added");
  const label = cat === "unsorted" ? "Unsorted" : CATS.find((c) => c.key === cat)!.label;
  const list = useMemo(() => {
    const l = titles.filter((t) => t.cat === cat);
    if (sort === "name") l.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "year") l.sort((a, b) => (b.year || 0) - (a.year || 0));
    return l;
  }, [titles, cat, sort]);
  const { filters, setFilters, shown, options, sources, on } = useBrowseFilters(cat, list);
  const [filtering, setFiltering] = useState(false);
  // Only the icons of the buttons, where the name and the sort order need the room.
  const tight = useMediaQuery(TIGHT_QUERY, { noSsr: true });
  const narrow = !useWide() || tight;
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }}>
      {/* Phones: the name and icon buttons on one line, the sort chips under them (scrolling sideways). */}
      <Box sx={{ display: "flex", alignItems: "center", columnGap: { xs: 0.5, md: 2 }, rowGap: 1.5, flexWrap: "wrap", mb: 3 }}>
        <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, [TIGHT]: { fontSize: "clamp(30px, 4.4vw, 44px)" }, flex: 1, minWidth: 0 }} noWrap>{label}</Typography>
        <Box data-testid="browse-sorts" data-row sx={{ display: list.length ? "flex" : "none", gap: 1, order: { xs: 3, md: 0 }, flexBasis: { xs: "100%", md: "auto" }, overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" }, py: 0.5 , "@media (max-width: 719.95px)": { order: 3, flexBasis: "100%" } }}>
          {(["added", "name", "year"] as const).map((s) => (
            <Chip key={s} data-nav clickable label={{ added: "Recently added", name: "A–Z", year: "Year" }[s]} onClick={() => setSort(s)}
              color={sort === s ? "primary" : "default"} variant={sort === s ? "filled" : "outlined"} sx={{ flexShrink: 0, "&:focus-visible": { outline: "3px solid #fff" } }} />
          ))}
        </Box>
        {cat !== "unsorted" && list.length > 1 && <FilterButton count={on} compact={narrow} onClick={() => setFiltering(true)} />}
        {tmdbOn() && cat === "movies" && <HeaderButton testid="browse-collections" icon={<CollectionsBookmarkRounded />} label="Collections" compact={narrow} onClick={() => go({ name: "collections" })} />}
        {tmdbOn() && (cat === "series" || cat === "anime") && <HeaderButton testid="browse-upcoming" icon={<EventRounded />} label="New & coming up" compact={narrow} onClick={() => go({ name: "upcoming" })} />}
        {(cat === "series" || cat === "anime") && list.length > 0 && <HeaderButton testid="browse-channels" icon={<ChannelsIcon />} label="Channels" compact={narrow} onClick={() => go({ name: "channels" })} />}
        {cat !== "unsorted" && <HeaderButton testid="browse-add" icon={<AddRounded />} label="Add" compact={narrow} onClick={() => go({ name: "add", cat })} />}
      </Box>
      {cat === "unsorted" && <Box sx={{ mx: { xs: -2, md: "-4vw" } }}><SortBanner /></Box>}
      {on > 0 && (
        <Box data-testid="filter-summary" sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 2, color: "text.secondary" }}>
          <Typography>{shown.length} of {list.length} titles</Typography>
          <Button data-nav data-testid="filter-summary-clear" size="small" onClick={() => setFilters({})}>Clear filters</Button>
        </Box>
      )}
      {list.length > 0 && !shown.length && <Typography color="text.secondary" sx={{ mt: 6 }}>Nothing matches these filters.</Typography>}
      {shown.length ? (
        <TitleGrid items={shown} xs={2} sm={3} min={260} gap={[12, 20]} guess={230} key={sort}
          render={(t, i) => <Card key={t.id} title={t} width="100%" autofocus={i === 0} onClick={() => openTitle(t)} sub={titleMeta(t)} />} />
      ) : (
        !list.length && <EmptyCategory cat={cat} />
      )}
      <FilterDialog open={filtering} onClose={() => setFiltering(false)} filters={filters} setFilters={setFilters} options={options} sources={sources} total={list.length} count={shown.length} />
    </Box>
  );
}

// ---- Title page -------------------------------------------------------------------------

function EpisodeRow({ title, v, ep }: { title: Title; v: Video; ep?: Episode }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }} data-testid="episode-row">
      <EpisodeButton title={title} v={v} ep={ep} />
      <EpisodeWatchedButton v={v} />
      <EpisodeVersions t={title} v={v} />
      <DownloadButton title={title} videos={[v]} small />
    </Box>
  );
}

function EpisodeButton({ title, v, ep }: { title: Title; v: Video; ep?: Episode }) {
  const own = useVideoPicture(v);
  const url = ep?.still ? img(ep.still, "w300") : own;
  return (
    <ButtonBase data-nav data-testid="episode" onClick={() => playVideo(title, v)} focusRipple={false}
      sx={{ display: "flex", width: "100%", gap: { xs: 1.5, md: 2.5 }, p: { xs: 1, md: 1.5 }, borderRadius: 3, textAlign: "left", alignItems: "center",
        "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.07)", boxShadow: "inset 0 0 0 2px rgba(255,255,255,0.9)" } }}>
      <Typography sx={{ width: 28, textAlign: "center", fontSize: { xs: 18, md: 24 }, fontWeight: 800, color: "text.secondary", display: { xs: "none", sm: "block" } }}>{v.episode ?? ""}</Typography>
      <Box sx={{ position: "relative", width: { xs: 140, md: 220 }, flexShrink: 0, aspectRatio: "16/9", borderRadius: 2, overflow: "hidden", bgcolor: "#1d1a27" }}>
        <Img url={url} fallback={own} name={v.name} />
        <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", opacity: 0.9 }}>
          <PlayArrowRounded sx={{ fontSize: 36, bgcolor: "rgba(0,0,0,0.45)", borderRadius: "50%", p: 0.5 }} />
        </Box>
        {progressOf(v) !== undefined && <ProgressLine value={progressOf(v)!} />}
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontWeight: 700, fontSize: { xs: 15, md: 18 } }} noWrap>
          {v.episode !== undefined ? `${v.episode}. ` : ""}{ep?.name || v.name}
        </Typography>
        {ep?.overview && <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.7)", display: { xs: "none", md: "-webkit-box" }, WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", my: 0.25 }}>{ep.overview}</Typography>}
        <Typography variant="body2" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
          {[(v.progress?.d || 0) > 1 ? fmtDuration(v.progress!.d) : ep?.runtime ? fmtDuration(ep.runtime * 60) : "", v.sidecars.length + v.art.subs.length ? "Subtitles" : ""].filter(Boolean).join(" · ") || v.file.name}
        </Typography>
      </Box>
    </ButtonBase>
  );
}

export function TitlePage({ id }: { id: string }) {
  const t = useTitle(id);
  const info = useInfo(t);
  const [finding, setFinding] = useState(false);
  const [episodes, setEpisodes] = useState<Record<number, Episode[]>>({});
  const [season, setSeason] = useState<number | null>(null);
  const shownSeason = t ? season ?? nextUp(t).video.season ?? t.seasons[0] : undefined;
  // Episode names and pictures from TMDB for the season on screen (when TMDB has it; anime numbering may differ).
  useEffect(() => {
    if (info?.type !== "tv" || shownSeason === undefined || episodes[shownSeason]) return;
    let live = true;
    loadSeason(info.id, shownSeason)
      .then((eps) => live && setEpisodes((m) => ({ ...m, [shownSeason]: eps })))
      .catch(() => live && setEpisodes((m) => ({ ...m, [shownSeason]: [] })));
    return () => {
      live = false;
    };
  }, [info?.id, shownSeason]);
  const [confirm, setConfirm] = useState(false);
  const [moving, setMoving] = useState(false);
  const [partying, setPartying] = useState(false);
  const allFiles = useLibrary((s) => s.files);
  const kid = useKid();
  const from = useShareOf(t);
  const layout = useLayout((s) => s.layout);
  if (!t) return <Loading text="This title isn't in your library any more." />;
  // Sidebar layout: shows open with a poster, Resume and Shuffle, and season tabs.
  const sideShow = layout === "sidebar" && t.kind === "show";
  // Copies shared with you stay in their owner's channel: Remove and Move are for your own.
  const mine = allVideos(t).filter((v) => !isShared(v.file));
  const up = nextUp(t);
  const cur = season ?? up.video.season ?? t.seasons[0];
  const eps = t.kind === "show" ? t.videos.filter((v) => (v.season ?? 1) === cur) : [];
  const subs = t.videos.some((v) => v.sidecars.length || v.art.subs.length);
  const shuffle = () => {
    // A random episode you haven't seen (all seen: any of them).
    const fresh = t.videos.filter((v) => !hasWatched(v.progress));
    const pool = fresh.length ? fresh : t.videos;
    playVideo(t, pool[Math.floor(Math.random() * pool.length)]);
  };

  // Everything of yours stored for this title: videos, their artwork and subtitle files.
  const related = () => {
    const all = mine;
    const refs = new Set(all.flatMap((v) => [v.ref, v.file.key]));
    return [
      ...all.map((v) => v.file),
      ...all.flatMap((v) => v.sidecars.map((s) => s.file)),
      ...allFiles.filter((f) => f.parts[0]?.meta?.as && refs.has(f.parts[0].meta.as.of)),
    ];
  };

  return (
    <Box sx={{ pb: 10 }}>
      <TitleHeader t={t} subs={subs} onPlay={() => playTitle(t)}
        onStartOver={up.how === "resume" ? () => playVideo(t, up.video, true) : undefined}
        onShuffle={t.kind === "show" && t.videos.length > 1 ? shuffle : undefined}
        download={<DownloadButton title={t} videos={t.kind === "movie" ? t.videos : eps} label={t.kind === "show" ? (t.seasons.length > 1 ? `season ${cur}` : "all episodes") : undefined} />}
        actions={<>
          <MyListButton title={t} />
          <MarkWatchedButton videos={t.kind === "movie" ? t.videos : eps} what={t.kind === "show" ? (t.seasons.length > 1 ? `season ${cur}` : "all") : undefined} before={() => setSeason(cur)} />
        </>}
        more={<>
          <TrailerButton info={info} />
          <ContinueButton title={t} />
          {from && <Chip icon={<FolderSharedRounded />} label={from} data-testid="shared-from" variant="outlined" sx={{ alignSelf: "center" }} />}
          {!kid && t.cat === "unsorted" && mine.length > 0 && <Button data-nav data-testid="sort-title" startIcon={<DriveFileMoveRounded />} onClick={() => setMoving(true)} sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>Move to Movies / Series / Anime</Button>}
          {!kid && t.cat === "unsorted" && mine.length > 0 && <Button data-nav data-testid="sort-open" onClick={() => go({ name: "sort" })} sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>Sort downloads</Button>}
          {!kid && mine.length > 0 && <Button data-nav data-testid="remove-title" startIcon={<DeleteOutlineRounded />} onClick={() => setConfirm(true)} sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>Remove</Button>}
          <WatchlistButton title={t} />
          {!kid && partiesAvailable() && <Button data-nav data-testid="title-party" startIcon={<GroupsRounded />} onClick={() => setPartying(true)} sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>Watch together</Button>}
          {!kid && <KidsButton title={t} />}
          {!kid && tmdbOn() && t.cat !== "unsorted" && <Button data-nav data-testid="find-info-button" startIcon={<SearchRounded />} onClick={() => setFinding(true)} sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>{info ? "Wrong info?" : "Find info"}</Button>}
        </>} />
      {partying && <PartyDialog t={t} v={up.video} open onClose={() => setPartying(false)} onPlay={() => playTitle(t)} />}
      <Box sx={{ px: GUTTER }}>
        {t.kind === "show" && <><AiringLine title={t} /><MissingLine title={t} /></>}

        {t.kind === "show" && (
          <>
            {t.seasons.length > 1 && sideShow && (
              <Box role="tablist" aria-label="Seasons" data-row sx={{ display: "flex", gap: 0.5, mb: 2, overflowX: "auto", borderBottom: "1px solid rgba(255,255,255,0.1)", scrollbarWidth: "none" }}>
                {t.seasons.map((s) => (
                  <ButtonBase key={s} role="tab" aria-selected={s === cur} data-nav data-testid="season-tab" onClick={() => setSeason(s)}
                    sx={{ px: 2, py: 1.25, flexShrink: 0, fontSize: 16, fontWeight: s === cur ? 800 : 600, color: s === cur ? "#fff" : "rgba(255,255,255,0.6)", position: "relative",
                      "&:hover, &:focus-visible": { color: "#fff", outline: "2px solid #fff", outlineOffset: -2 } }}>
                    Season {s}
                    {s === cur && <Box sx={{ position: "absolute", left: 12, right: 12, bottom: -1, height: 3, borderRadius: 2, background: ACCENT }} />}
                  </ButtonBase>
                ))}
              </Box>
            )}
            {t.seasons.length > 1 && !sideShow && (
              <Box sx={{ display: "flex", gap: 1, mb: 2, flexWrap: "wrap" }}>
                {t.seasons.map((s) => (
                  <Chip key={s} data-nav clickable label={`Season ${s}`} onClick={() => setSeason(s)} color={s === cur ? "primary" : "default"}
                    variant={s === cur ? "filled" : "outlined"} sx={{ fontSize: 15, py: 2, px: 0.5, "&:focus-visible": { outline: "3px solid #fff" } }} />
                ))}
              </Box>
            )}
            <Typography variant="h6" sx={{ mb: 1 }}>{t.seasons.length > 1 ? `Season ${cur}` : "Episodes"}</Typography>
            <Box sx={{ maxWidth: 1100 }}>{eps.map((v) => <EpisodeRow key={v.file.key} title={t} v={v} ep={v.episode !== undefined ? episodes[cur]?.find((e) => e.e === v.episode) : undefined} />)}</Box>
          </>
        )}
        {t.kind === "movie" && !t.videos[0].versions?.length && (
          <Box sx={{ maxWidth: 900, color: "text.secondary" }}>
            <Typography variant="body2">File: {t.videos[0].file.name}</Typography>
          </Box>
        )}
        <VersionsSection t={t} />
        {t.kind === "movie" && <CollectionRow title={t} />}
        {!kid && <CastRow title={t} />}
        <MoreLikeThisRow title={t} />
      </Box>
      <FindInfo title={t} open={finding} onClose={() => setFinding(false)} />

      <Dialog open={confirm} onClose={() => setConfirm(false)} PaperProps={{ "data-nav-layer": true } as any}>
        <DialogTitle>Remove “{t.name}”?</DialogTitle>
        <DialogContent>
          <Typography color="text.secondary">
            {mine.length === 1 ? "The video" : `All ${mine.length} videos${mine.length > t.videos.length ? " (every version)" : ""}`}, its artwork and subtitles are deleted from your Telegram. This can't be undone.
            {mine.length < allVideos(t).length ? " Copies shared with you stay." : ""}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button data-nav data-nav-autofocus onClick={() => setConfirm(false)}>Cancel</Button>
          <Button data-nav color="error" variant="contained" onClick={async () => {
            setConfirm(false);
            const files = related();
            mine.forEach((v) => clearLocalProgress(v.file.key));
            await deleteForever(files);
            back();
          }}>Remove</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={moving} onClose={() => setMoving(false)} PaperProps={{ "data-nav-layer": true } as any}>
        <DialogTitle>What is “{t.name}”?</DialogTitle>
        <List>
          {CATS.map((c, i) => (
            <ListItemButton key={c.key} data-nav data-nav-autofocus={i === 0 || undefined} onClick={async () => {
              setMoving(false);
              const dest = c.key === "movies" ? `${c.folder}/${t.name}${t.year ? ` (${t.year})` : ""}` : `${c.folder}/${t.name}`;
              const files = [...t.videos.map((v) => v.file), ...t.videos.flatMap((v) => v.sidecars.map((s) => s.file))].filter((f) => !isShared(f));
              await moveFiles(files, dest);
              replace({ name: "browse", cat: c.key });
            }}>
              <ListItemText primary={c.label} secondary={c.key === "movies" ? `Moves to ${c.folder}/${t.name}` : `Moves to ${c.folder}/${t.name}`} />
            </ListItemButton>
          ))}
        </List>
      </Dialog>
    </Box>
  );
}

// ---- Downloads --------------------------------------------------------------------------

/** Download / progress / downloaded (remove) for a movie, a season or one episode. */
function DownloadButton({ title, videos: slots, small, label }: { title: Title; videos: Video[]; small?: boolean; label?: string }) {
  const titles = useTitles();
  const keys = useOffline((s) => s.keys);
  // A movie or episode with versions counts as downloaded when any copy is (that one plays offline).
  const videos = slots.map((v) => copiesOf(v).find((c) => keys.has(c.file.key)) || v);
  const queue = useDownloads((s) => s.queue);
  const current = useDownloads((s) => s.current);
  const saving = useOffline((s) => (current ? s.saving[current] : undefined));
  const offline = useLibrary((s) => s.offline);
  const [msg, setMsg] = useState("");
  if (!videos.length) return null;
  const done = videos.every((v) => keys.has(v.file.key) && !queue.includes(v.file.key));
  const busy = videos.some((v) => queue.includes(v.file.key));
  const doneN = videos.filter((v) => keys.has(v.file.key) && !queue.includes(v.file.key)).length;
  const pct = busy && current && videos.some((v) => v.file.key === current) ? Math.round((saving ?? 0) * 100) : null;
  const text = done ? (small ? "" : "Downloaded") : busy ? (pct !== null ? `Downloading ${pct}%` : "Waiting…") : small ? "" : `Download${label ? ` ${label}` : ""}`;
  const act = async () => {
    setMsg("");
    try {
      if (done) await removeDownloads(videos, titles);
      else if (busy) await removeDownloads(videos.filter((v) => queue.includes(v.file.key)), titles);
      else await download(videos);
    } catch (e: any) {
      setMsg(plainText(e));
    }
  };
  const icon = done ? <DownloadDoneRounded sx={{ color: "#7ee0a1" }} /> : busy ? <CircularProgress size={20} variant={pct ? "determinate" : "indeterminate"} value={pct || 0} /> : <DownloadRounded />;
  const aria = done ? `Remove download of ${videos.length === 1 ? videos[0].name : title.name}` : busy ? "Cancel download" : `Download ${videos.length === 1 ? videos[0].name : title.name}`;
  if (offline && !done) return null;
  return (
    <>
      {small ? (
        <IconButton data-nav data-testid="episode-download" data-state={done ? "done" : busy ? "busy" : "none"} onClick={act} aria-label={aria} sx={{ color: "#fff", "&:focus-visible": { outline: "2px solid #fff" } }}>{icon}</IconButton>
      ) : (
        <Button data-nav data-testid="download-button" data-state={done ? "done" : busy ? "busy" : "none"} startIcon={icon} onClick={act} aria-label={aria} sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>
          {text}{!done && !busy && doneN > 0 && videos.length > 1 ? ` (${doneN} of ${videos.length} done)` : ""}
        </Button>
      )}
      {msg && <Typography data-testid="download-error" sx={{ color: "warning.main", alignSelf: "center" }}>{msg}</Typography>}
    </>
  );
}

export function Downloads() {
  const titles = useTitles();
  const keys = useOffline((s) => s.keys);
  const sizes = useOffline((s) => s.sizes);
  const queue = useDownloads((s) => s.queue);
  const offline = useLibrary((s) => s.offline);
  const list = useMemo(() => downloadedOf(titles, keys), [titles, keys]);
  const total = [...sizes.values()].reduce((a, b) => a + b, 0);
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }}>
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: 1 }}>Downloads</Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }} data-testid="downloads-summary">
        {list.length ? `${list.reduce((n, x) => n + x.videos.length, 0)} video${list.reduce((n, x) => n + x.videos.length, 0) === 1 ? "" : "s"} on this device · ${(total / 1e9).toFixed(total > 1e9 ? 1 : 2)} GB` : "Download movies and episodes from their pages to watch them without internet."}
        {queue.length ? ` · ${queue.length} downloading` : ""}
      </Typography>
      {!offline && <DownloadQueue />}
      {!offline && <AutoDownloadCard />}
      {!offline && <DownloadSettingsCard />}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, 1fr)", sm: "repeat(3, 1fr)", md: "repeat(auto-fill, minmax(260px, 1fr))" }, gap: { xs: 1.5, md: 2.5 } }}>
        {list.flatMap(({ title, videos }) => videos.map((v, i) => (
          <Card key={v.file.key} title={title} video={v} width="100%" autofocus={i === 0} onClick={() => playVideo(title, v)} label={title.name}
            sub={title.kind === "show" ? `${episodeLabel(v)} · ${v.name}` : titleMeta(title)} progress={progressOf(v)} />
        )))}
      </Box>
    </Box>
  );
}

// ---- Settings ---------------------------------------------------------------------------

type GroupKey = "account" | "watching" | "library" | "sharing" | "appearance" | "about";
/** Settings in a few short groups instead of one long page. */
const GROUPS: { key: GroupKey; title: string; sub: string; Icon: typeof InfoOutlined; cards: SettingKey[] }[] = [
  { key: "account", title: "Account", sub: "Sign-in, profiles and library health", Icon: AccountCircleRounded, cards: ["account", "health", "profiles"] },
  { key: "watching", title: "Watching", sub: "Player, skipping, subtitles and your year", Icon: PlayCircleRounded, cards: ["player", "skips", "subs", "year"] },
  { key: "library", title: "Library", sub: "Sorting, versions and movie info", Icon: VideoLibraryRounded, cards: ["sort", "versions", "tmdb", "trakt"] },
  { key: "sharing", title: "Sharing", sub: "Friends, parties, phone remote and links", Icon: GroupsRounded, cards: ["share", "shared", "party", "remote", "links", "bot"] },
  { key: "appearance", title: "Appearance", sub: "Home screen style", Icon: PaletteRounded, cards: ["appearance"] },
  { key: "about", title: "Backup & updates", sub: "Settings backup, updates and problems", Icon: InfoOutlined, cards: ["backup", "updates"] },
];
const groupOf = (k?: string): GroupKey | undefined => GROUPS.find((g) => g.cards.includes(k as SettingKey))?.key;

function SettingCard({ k }: { k: SettingKey }) {
  switch (k) {
    case "health": return <HealthCard />;
    case "profiles": return <ProfilesCard />;
    case "share": return <ShareCard />;
    case "shared": return <SharedWithYouCard />;
    case "party": return <WatchTogetherCard />;
    case "remote": return <PhoneRemoteCard />;
    case "player": return <PlayerCard />;
    case "skips": return <SkipsCard />;
    case "sort": return <SortCard />;
    case "versions": return <VersionsCard />;
    case "tmdb": return <TmdbCard />;
    case "trakt": return <TraktCard />;
    case "year": return <YourYearCard />;
    case "subs": return <SubsOnlineCard />;
    case "appearance": return <AppearanceCard />;
    case "backup": return <BackupCard />;
    case "updates": return <UpdateCard />;
    case "links": return <UploadLinksCard />;
    case "bot": return <BotCard />;
    default: return null;
  }
}

function AccountSummary() {
  const { account, backend, syncing, lastSync } = useLibrary();
  const demo = backend?.kind === "demo";
  const rows: [string, string][] = [
    ["Account", demo ? "Demo (stored in this browser)" : account?.name || ""],
    ["Library", backend?.destinationLabel() || ""],
    ["Last synced", lastSync ? new Date(lastSync).toLocaleString() : "—"],
  ];
  return (
    <Box>
      {rows.map(([k, v]) => (
        <Box key={k} sx={{ display: "flex", gap: 2, py: 1.25, borderBottom: "1px solid", borderColor: "divider" }}>
          <Typography sx={{ width: 140, flexShrink: 0, color: "text.secondary" }}>{k}</Typography>
          <Typography sx={{ fontWeight: 600, minWidth: 0, overflowWrap: "anywhere" }}>{v}</Typography>
        </Box>
      ))}
      <Box sx={{ display: "flex", gap: 1.5, mt: 2.5, flexWrap: "wrap" }}>
        <Button data-nav variant="outlined" onClick={() => sync()} disabled={syncing}>{syncing ? "Syncing…" : "Sync now"}</Button>
        <Button data-nav color="error" variant="outlined" startIcon={<LogoutRounded />} onClick={() => { disconnectTrakt(); logout(); }}>{demo ? "Leave demo" : "Log out"}</Button>
      </Box>
    </Box>
  );
}

export function SettingsPage({ focus: asked }: { focus?: string }) {
  const update = useUpdateDot();
  // The red dot on Settings leads to the update: with one waiting, Settings opens there.
  const [waiting] = useState(update);
  const focus = asked || (waiting ? "updates" : undefined);
  const groups = GROUPS.filter((g) => g.cards.some(settingShown));
  const [open, setOpen] = useState<GroupKey>(() => groupOf(focus) || "account");
  const group = groups.find((g) => g.key === open) || groups[0];
  // On a phone the groups are a strip wider than the screen: keep the open one in sight.
  const strip = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const at = strip.current?.querySelector<HTMLElement>("[aria-current=page]");
    if (at && strip.current!.scrollWidth > strip.current!.clientWidth) strip.current!.scrollLeft = at.offsetLeft - (strip.current!.clientWidth - at.offsetWidth) / 2;
  }, [group.key]);
  // Opened from search: show that card's group, bring the card into view highlighted, with its first button focused.
  useEffect(() => {
    const g = groupOf(focus);
    if (g) setOpen(g);
  }, [focus]);
  useEffect(() => {
    if (!focus) return;
    const id = setTimeout(() => {
      const el = document.getElementById(settingDomId(focus as SettingKey));
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      el.querySelector<HTMLElement>("[data-nav]")?.focus({ preventScroll: true });
      const card = (el.firstElementChild as HTMLElement | null) || el;
      card.animate?.([{ boxShadow: "0 0 0 3px rgba(255,255,255,0.9)" }, { boxShadow: "0 0 0 3px rgba(255,255,255,0)" }], { duration: 2200, easing: "ease-in" });
    }, 140);
    return () => clearTimeout(id);
  }, [focus]);
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10, maxWidth: 1180 }}>
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: { xs: 2, md: 4 } }}>Settings</Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "250px minmax(0, 1fr)" }, gap: { xs: 2, md: 6 }, alignItems: "start", ...(WIDE < 900 && { [TIGHT]: { gridTemplateColumns: { md: "196px minmax(0, 1fr)" }, columnGap: { md: 3 } } }) }}>
        {/* Moving along the list (remote, keyboard or tap) shows that group; Right goes into it. */}
        <Box component="nav" ref={strip} aria-label="Settings groups" data-testid="tv-settings-nav"
          sx={{ position: { xs: "relative", md: "sticky" }, top: { md: 24 }, display: "flex", flexDirection: { xs: "row", md: "column" }, gap: 0.5,
            overflowX: { xs: "auto", md: "visible" }, mx: { xs: -0.5, md: 0 }, px: { xs: 0.5, md: 0 }, py: 0.5, scrollbarWidth: "none" }}>
          {groups.map((g) => {
            const on = g.key === group.key;
            return (
              <ButtonBase key={g.key} data-nav data-nav-autofocus={on || undefined} data-testid={`tv-settings-${g.key}`}
                aria-current={on ? "page" : undefined} onFocus={() => setOpen(g.key)} onClick={() => setOpen(g.key)}
                sx={{ justifyContent: "flex-start", textAlign: "left", gap: 1.5, px: { xs: 1.75, md: 2 }, py: { xs: 1, md: 1.4 }, borderRadius: 999, flexShrink: 0,
                  color: on ? "text.primary" : "text.secondary", bgcolor: on ? "rgba(255,255,255,0.1)" : "transparent",
                  transition: "background-color var(--go-fast), color var(--go-fast)", fontSize: { xs: 15, md: 17 }, fontWeight: on ? 700 : 500,
                  "&:hover": { bgcolor: "rgba(255,255,255,0.07)" },
                  "&:focus-visible": { outline: "2px solid #fff", outlineOffset: 2, color: "text.primary" } }}>
                <g.Icon sx={{ fontSize: 22, display: { xs: "none", md: "block" } }} />
                {g.title}
                {update && g.key === "about" && <Box role="img" aria-label="Update ready" data-testid="settings-update-dot" sx={{ width: 9, height: 9, borderRadius: "50%", bgcolor: "#ff4d7d", ml: { xs: 0, md: "auto" }, flexShrink: 0 }} />}
              </ButtonBase>
            );
          })}
        </Box>
        {/* Left from a card goes back to its own group in the list, unless there's a button beside it. */}
        <Box key={group.key} data-testid={`tv-settings-group-${group.key}`} id="tv-settings-pane"
          data-nav-left="[data-testid=tv-settings-nav] [aria-current=page], #tv-settings-pane [data-nav]"
          sx={{ minWidth: 0, animation: "tvSetIn var(--go-mid)",
            "@keyframes tvSetIn": { from: { opacity: 0, transform: "translateY(6px)" }, to: { opacity: 1, transform: "none" } },
            "@media (prefers-reduced-motion: reduce)": { animation: "none" },
            // Cards keep their own look; here they sit evenly spaced.
            display: "flex", flexDirection: "column", gap: 3, "& > div > div:first-of-type": { mt: 0 } }}>
          <Box sx={{ mb: -1 }}>
            <Typography variant="h5" component="h2" sx={{ fontWeight: 700 }}>{group.title}</Typography>
            <Typography color="text.secondary">{group.sub}</Typography>
          </Box>
          {group.key === "account" && <Box id={settingDomId("account")}><AccountSummary /></Box>}
          {group.cards.filter((k) => k !== "account").map((k) => <Box key={k} id={settingDomId(k)}><SettingCard k={k} /></Box>)}
          {group.key === "about" && <>
            <Box><ReportCard /></Box>
            <ShortcutsCard />
            <Typography variant="body2" color="text.secondary">
              {APP_NAME} {APP_VERSION}. Your library is a private channel called “Nimbus TV” in your Telegram. Posters and seek previews are
              stored there too, in the hidden .art folder, so every device sees them.
            </Typography>
          </>}
        </Box>
      </Box>
    </Box>
  );
}

/** The downloader bot can post straight into the Nimbus TV channel; files land in "Unsorted" (or Movies, with NIMBUS_FOLDER=Movies). */
function BotCard() {
  const backend = useLibrary((s) => s.backend);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const id = backend?.channelId();
  if (!backend || backend.kind === "demo" || !id) return null;
  return (
    <Box sx={{ mt: 5, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Downloader bot</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>Let your Telegram downloader bot post movies and episodes straight into Nimbus TV.</Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "center" }}>
        <InputBase value={name} onChange={(e) => setName(e.target.value)} placeholder="@your_downloader_bot" inputProps={{ "data-nav": true, "aria-label": "Bot username" }}
          sx={{ px: 2, py: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", minWidth: 260 }} />
        <Button data-nav variant="outlined" disabled={name.replace(/[@\s]/g, "").length < 4} onClick={async () => {
          setMsg("Adding…");
          try {
            setMsg(`${await backend.addBotAdmin(name)} can now post into Nimbus TV.`);
          } catch (e: any) {
            setMsg(plainText(e));
          }
        }}>Make admin</Button>
      </Box>
      {msg && <Typography sx={{ mt: 1 }}>{msg}</Typography>}
      <Typography sx={{ mt: 2 }}>Then put these in the bot's .env and restart it:</Typography>
      <Box component="pre" sx={{ mt: 1, p: 1.5, borderRadius: 2, bgcolor: "rgba(0,0,0,0.35)", fontSize: 14, overflowX: "auto" }}>
        {`LEECH_CHAT_ID=${id}\nNIMBUS_CAPTIONS=true\nNIMBUS_FOLDER=Movies`}
      </Box>
      <Typography variant="body2" color="text.secondary">Use NIMBUS_FOLDER=TV Series or Anime for shows, or leave it out to sort downloads yourself from “Unsorted”.</Typography>
    </Box>
  );
}

function UpdateCard() {
  const { checking, latest, available, error, dismissed, progress, ready } = useUpdates();
  const auto = useSettings((s) => s.autoUpdate);
  const [msg, setMsg] = useState("");
  return (
    <Box data-testid="tv-update" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">App updates</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        {checking ? "Checking…" : ready ? `Nimbus TV ${ready} is ready. Restart to start using it.` : progress !== null ? `Downloading the update… ${Math.round(progress * 100)}%` : available && latest ? `Nimbus TV ${latest.version} is available.` : latest ? `You're up to date (${APP_VERSION}).` : `${APP_NAME} ${APP_VERSION} · ${platformLabel()}`}
      </Typography>
      {error && <Typography color="warning.main" sx={{ mt: 1 }}>{error}</Typography>}
      <Box sx={{ display: "flex", gap: 1.5, mt: 2 }}>
        {available && latest ? (
          <>
            <Button data-nav variant="contained" onClick={async () => setMsg(await installUpdateHere(latest))} disabled={progress !== null}>{updateLabel(progress)}</Button>
            <Button data-nav data-testid="update-whats-new" variant="outlined" onClick={() => showWhatsNew("update")}>What's new</Button>
            {dismissed !== latest.version && <Button data-nav data-testid="settings-skip-version" color="inherit" onClick={() => dismissUpdate(latest.version)}>Skip this version</Button>}
          </>
        ) : (
          <>
            <Button data-nav variant="outlined" disabled={checking} onClick={() => checkForUpdates()}>Check for updates</Button>
            <Button data-nav data-testid="whats-new-this" variant="outlined" onClick={() => showWhatsNew("this")}>What's new in {APP_VERSION}</Button>
          </>
        )}
      </Box>
      {msg && <Typography sx={{ mt: 1 }}>{msg}</Typography>}
      <Button data-nav data-testid="auto-update" sx={{ mt: 1.5 }} onClick={() => useSettings.getState().set({ autoUpdate: !auto })}>
        {auto ? "✓ Checking automatically when the app starts (tap to turn off)" : "Automatic check is off (tap to turn on)"}
      </Button>
    </Box>
  );
}

/** Android / Android TV: choose the app's own player (all formats, audio tracks) or the browser's. */
function PlayerCard() {
  const [on, setOn] = useState(() => localStorage.getItem(NATIVE_PREF) !== "off");
  if (!nativePlayerExists()) return null;
  return (
    <Box data-testid="player-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Video player</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        {on
          ? "Using this device's own player: plays HEVC and MKV files the device can decode, and switches audio tracks."
          : "Using the built-in web player (fewer formats, no audio-track switching)."}
      </Typography>
      <Button data-nav variant="outlined" sx={{ mt: 2 }} onClick={() => {
        const next = !on;
        localStorage.setItem(NATIVE_PREF, next ? "on" : "off");
        setOn(next);
      }}>{on ? "Use the web player instead" : "Use the device's player"}</Button>
    </Box>
  );
}
