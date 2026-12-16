import {
  AddRounded, AnimationRounded, DownloadDoneRounded, HomeRounded, LiveTvRounded, MovieRounded, SearchRounded, SettingsRounded,
} from "@mui/icons-material";
import { Box, ButtonBase, CssBaseline, ThemeProvider, Typography } from "@mui/material";
import { useLibrary } from "@core/library";
import { setNetworkOff } from "@core/offline";
import { restore } from "@core/session";
import { initServiceWorker } from "@core/stream";
import { loadTransferState } from "@core/transfers";
import { autoCheck, confirmStarted, useUpdates } from "@core/updates";
import { WhatsNewDialog } from "./WhatsNew";
import { resumeCopies } from "./importer";
import { ProblemLayer } from "./ReportCard";
import { setWhere } from "@core/problems";
import { SignIn } from "./SignIn";
import { SignInEnded } from "./SignInEnded";
import { useEffect, useRef, useState } from "react";
import { AddMedia } from "./AddMedia";
import { installHistory, section, useNav, type Route } from "./nav";
import { Player } from "./Player";
import { ActivityPill, useFinishNotices } from "./Activity";
import { Browse, Downloads, Home, SettingsPage, TitlePage } from "./screens";
import { Search } from "./SearchScreen";
import { PersonPage } from "./PersonScreen";
import { CollectionPage, CollectionsPage } from "./Collections";
import { VersionsPage } from "./VersionScreens";
import { autoSyncTrakt } from "./trakt";
import { resolveAll, useTmdb } from "./tmdb";
import { UpcomingPage } from "./Upcoming";
import { PeekSheet } from "./Peek";
import { focusFirst, installSpatialNav } from "./spatial";
import { installVoiceKey } from "./voice";
import { ACCENT, theme } from "./theme";
import { back } from "./nav";
import { isWebOS, leaveApp } from "./remote";
import { askToLeave, ExitPrompt, keepLocalServer } from "./webos";
import { useWide } from "./ui";
import { useAutoArt } from "./autoart";
import { useAutoSkips } from "./autoskips";
import { useAutoSort } from "./organize";
import { onUploadSaved, watchUploadBot } from "@core/uploadBot";
import { showUploadNotice, UploadNotice } from "./UploadLinksCard";
import { SortDownloads } from "./SortScreen";
import { installNativeBridge } from "./nativeMedia";
import { installPhoneRemote } from "./phoneRemote";
import { openFromHome, useWatchNext } from "./watchNext";
import { useAllTitles, useTitles } from "./data";
import { needsPick, useProfiles } from "./profiles";
import { useKid } from "./kids";
import { ProfileButton, WhoIsWatching } from "./ProfilesUI";
import "./freshness";
import { watchShared } from "./shared";
import { watchShares } from "./sharing";
import { watchParty } from "./party";
import { PartyBar } from "./PartyUI";

let bootPromise: Promise<void> | null = null;
function boot() {
  return (bootPromise ||= (async () => {
    installHistory();
    installNativeBridge();
    // LG asks apps to confirm before Back leaves them.
    installSpatialNav(() => back() || (isWebOS ? askToLeave() : leaveApp()));
    keepLocalServer();
    installPhoneRemote();
    installVoiceKey();
    watchShared();
    watchShares();
    watchParty();
    await initServiceWorker();
    await loadTransferState();
    confirmStarted(); // new screens that came over the air started fine
    setTimeout(autoCheck, 5000);
    try {
      await restore();
    } catch (e) {
      console.error(e);
    }
    // Tests only: demo storage lives in the browser, so "offline" is simulated with this switch.
    if (useLibrary.getState().backend?.kind === "demo" && localStorage.getItem("nimbustv-test-offline") === "1") {
      setNetworkOff(true);
      useLibrary.setState({ offline: true });
    }
  })());
}

const NAV: { route: Route; label: string; Icon: any; match: (r: Route) => boolean }[] = [
  { route: { name: "search" }, label: "Search", Icon: SearchRounded, match: (r) => r.name === "search" },
  { route: { name: "home" }, label: "Home", Icon: HomeRounded, match: (r) => r.name === "home" },
  { route: { name: "browse", cat: "movies" }, label: "Movies", Icon: MovieRounded, match: (r) => r.name === "browse" && r.cat === "movies" },
  { route: { name: "browse", cat: "series" }, label: "TV Series", Icon: LiveTvRounded, match: (r) => r.name === "browse" && r.cat === "series" },
  { route: { name: "browse", cat: "anime" }, label: "Anime", Icon: AnimationRounded, match: (r) => r.name === "browse" && r.cat === "anime" },
  { route: { name: "downloads" }, label: "Downloads", Icon: DownloadDoneRounded, match: (r) => r.name === "downloads" },
  { route: { name: "add" }, label: "Add", Icon: AddRounded, match: (r) => r.name === "add" },
  { route: { name: "settings" }, label: "Settings", Icon: SettingsRounded, match: (r) => r.name === "settings" },
];

const SHORT = "@media (max-height: 640px)";

/** TVs and computers: a slim rail on the left, like TV apps. */
/** Kids profiles don't get Add or Settings. */
const KIDS_OFF = new Set(["Add", "Settings"]);
const useNavItems = () => {
  const kid = useKid();
  return kid ? NAV.filter((n) => !KIDS_OFF.has(n.label)) : NAV;
};

function Rail({ route }: { route: Route }) {
  const update = useUpdates((s) => s.available && s.latest?.version !== s.dismissed);
  const items = useNavItems();
  return (
    <Box component="nav" sx={{ position: "fixed", left: 0, top: 0, bottom: 0, width: 88, zIndex: 20, display: "flex", flexDirection: "column", alignItems: "center", gap: 0.5, py: 3,
      // Every item must be reachable on a 720p TV (960×540 here): compact when short, and it scrolls if still too tall.
      overflowY: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" },
      [SHORT]: { py: 1.5, gap: 0.25 },
      background: "linear-gradient(90deg, rgba(11,10,16,0.96) 0%, rgba(11,10,16,0.75) 70%, transparent 100%)" }}>
      <Box component="img" src="./icon.svg" alt="" sx={{ width: 40, height: 40, mb: 2, borderRadius: 1.5, flexShrink: 0, [SHORT]: { width: 30, height: 30, mb: 1 } }} />
      <Box sx={{ mb: 1.5, flexShrink: 0, [SHORT]: { mb: 0.75 } }}><ProfileButton /></Box>
      {items.map((n) => {
        const on = n.match(route);
        return (
          <ButtonBase key={n.label} data-nav data-testid={`nav-${n.label.toLowerCase().replace(/ /g, "-")}`} onClick={() => section(n.route)} aria-label={n.label}
            sx={{ width: 68, py: 1, borderRadius: 2.5, flexDirection: "column", gap: 0.25, flexShrink: 0, color: on ? "#fff" : "rgba(255,255,255,0.55)",
              "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.1)", color: "#fff", outline: "2px solid #fff", outlineOffset: -2 },
              [SHORT]: { py: 0.5 },
              ...(n.label === "Settings" ? { mt: "auto" } : {}) }}>
            <Box sx={{ position: "relative", display: "grid", placeItems: "center" }}>
              <n.Icon sx={{ fontSize: 28, [SHORT]: { fontSize: 24 } }} />
              {update && n.label === "Settings" && <Box data-testid="update-dot" sx={{ position: "absolute", top: -2, right: -4, width: 9, height: 9, borderRadius: "50%", bgcolor: "#ff4d7d" }} />}
              {on && <Box sx={{ position: "absolute", bottom: -6, width: 18, height: 3, borderRadius: 2, background: ACCENT }} />}
            </Box>
            <Typography sx={{ fontSize: 11, fontWeight: 700, mt: 0.5, [SHORT]: { mt: 0.25 } }}>{n.label}</Typography>
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/** Phones: tabs at the bottom. */
function Tabs({ route }: { route: Route }) {
  const items = useNavItems(); // all sections, Settings included (updates, sign-out, player)
  const kid = useKid();
  const update = useUpdates((s) => s.available && s.latest?.version !== s.dismissed);
  return (
    <Box component="nav" sx={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 20, display: "flex", justifyContent: "space-around",
      pb: "max(8px, env(safe-area-inset-bottom))", pt: 1, bgcolor: "rgba(11,10,16,0.94)", backdropFilter: "blur(16px)", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
      {items.map((n) => {
        const on = n.match(route);
        return (
          <ButtonBase key={n.label} data-nav data-testid={`nav-${n.label.toLowerCase().replace(/ /g, "-")}`} onClick={() => section(n.route)}
            sx={{ flexDirection: "column", flex: 1, minWidth: 0, px: 0.25, py: 0.5, borderRadius: 2, color: on ? "#fff" : "rgba(255,255,255,0.55)" }}>
            <Box sx={{ position: "relative", display: "grid", placeItems: "center" }}>
              <n.Icon />
              {update && n.label === "Settings" && <Box data-testid="update-dot" sx={{ position: "absolute", top: -2, right: -4, width: 8, height: 8, borderRadius: "50%", bgcolor: "#ff4d7d" }} />}
            </Box>
            <Typography sx={{ fontSize: 10.5, fontWeight: 700 }}>{n.label === "TV Series" ? "Series" : n.label}</Typography>
          </ButtonBase>
        );
      })}
      {kid && (
        <Box sx={{ flex: 1, display: "grid", placeItems: "center" }}><ProfileButton compact /></Box>
      )}
    </Box>
  );
}

/** Screens a kids profile can't open (they show Home instead). */
const KIDS_BLOCKED = new Set(["settings", "add", "sort", "versions", "person"]);

function Screen({ route }: { route: Route }) {
  const kid = useKid();
  if (kid && KIDS_BLOCKED.has(route.name)) return <Home />;
  switch (route.name) {
    case "home":
      return <Home />;
    case "browse":
      return <Browse cat={route.cat} />;
    case "title":
      return <TitlePage id={route.id} />;
    case "search":
      return <Search />;
    case "person":
      return <PersonPage id={route.id} label={route.label} />;
    case "collection":
      return <CollectionPage id={route.id} label={route.label} />;
    case "collections":
      return <CollectionsPage />;
    case "upcoming":
      return <UpcomingPage />;
    case "versions":
      return <VersionsPage />;
    case "settings":
      return <SettingsPage focus={route.focus} />;
    case "add":
      return <AddMedia cat={route.cat} />;
    case "downloads":
      return <Downloads />;
    case "sort":
      return <SortDownloads />;
    default:
      return null;
  }
}

function Shell() {
  const stack = useNav((s) => s.stack);
  // Background work covers every title, whoever is watching.
  const titles = useAllTitles();
  useEffect(() => resolveAll(titles), [titles]);
  useAutoArt(titles, true);
  useAutoSkips(titles, true);
  useAutoSort(titles);
  // Android TV home screen: the Play next row, for whoever is watching; choosing one plays it here.
  const watching = useTitles();
  useWatchNext(watching);
  useEffect(() => openFromHome(watching), [watching]);
  useEffect(() => {
    const open = () => openFromHome(watching);
    window.addEventListener("nimbus-open", open);
    return () => window.removeEventListener("nimbus-open", open);
  }, [watching]);
  // Trakt: synced when the app opens (once TMDB has matched some titles).
  const tmdbVersion = useTmdb((s) => s.version);
  useEffect(() => autoSyncTrakt(titles), [titles, tmdbVersion]);
  // Upload links: answer the bot while the app is open, and say when videos arrive.
  useEffect(() => {
    onUploadSaved((n, folder, from) => showUploadNotice(`${n === 1 ? "A file" : `${n} files`} from ${from} arrived in ${folder}`));
    watchUploadBot();
    resumeCopies(); // "import all" from a chat carries on where it stopped
  }, []);
  useFinishNotices();
  const route = stack[stack.length - 1];
  const wide = useWide();
  const player = route.name === "player" ? route : null;
  // The screen under the player stays mounted, so Back returns to exactly where you were.
  const below = [...stack].reverse().find((r) => r.name !== "player")!;

  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (player) return;
    window.scrollTo({ top: 0 });
    // A short fade into the new screen (opacity only: cheap on TVs, and fixed layers don't move).
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) mainRef.current?.animate?.([{ opacity: 0.35 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    const id = setTimeout(focusFirst, 60);
    return () => clearTimeout(id);
  }, [route]);

  return (
    <Box sx={{ minHeight: "100dvh", pl: wide ? "88px" : 0, pb: wide ? 0 : "72px" }}>
      {!player && (wide ? <Rail route={below} /> : <Tabs route={below} />)}
      <WhatsNewDialog />
      <Box component="main" ref={mainRef} sx={{ display: player ? "none" : "block" }}>
        {/* A heading for screen readers; the screen's visible title follows as h2. */}
        <Typography component="h1" sx={{ position: "absolute", top: 0, left: 0, width: 1, height: 1, m: 0, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>
          {`Nimbus TV: ${below.name}`}
        </Typography>
        <Screen route={below} />
      </Box>
      {player && <Player titleId={player.titleId} fileKey={player.key} fromStart={player.fromStart} auto={player.auto} />}
      <PeekSheet />
      <UploadNotice />
      {!player && <ActivityPill wide={wide} />}
      {!player && <PartyBar />}
      <ExitPrompt />
    </Box>
  );
}

function Splash() {
  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center" }}>
      <Box component="img" src="./icon.svg" alt="" sx={{ width: 96, height: 96, borderRadius: 4, animation: "pulse 1.6s ease-in-out infinite",
        "@keyframes pulse": { "0%,100%": { opacity: 0.6, transform: "scale(0.96)" }, "50%": { opacity: 1, transform: "scale(1)" } } }} />
    </Box>
  );
}

export function App() {
  const backend = useLibrary((s) => s.backend);
  const pick = useProfiles(needsPick);
  const [booted, setBooted] = useState(false);
  useEffect(() => {
    boot().finally(() => setBooted(true));
  }, []);
  // For "Report a problem": which screen it happened on (just its name).
  useEffect(() => {
    const where = () => { const s = useNav.getState().stack; setWhere(s[s.length - 1]?.name || ""); };
    where();
    return useNav.subscribe(where);
  }, []);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <ProblemLayer>{!booted ? <Splash /> : !backend ? <SignIn /> : pick ? <WhoIsWatching /> : <Shell />}</ProblemLayer>
      {backend && <SignInEnded />}
    </ThemeProvider>
  );
}
