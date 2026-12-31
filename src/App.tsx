import { Box, ButtonBase, CssBaseline, Drawer, ThemeProvider, Typography } from "@mui/material";
import { EASE_OUT, MID } from "../nimbus/src/core/motion";
import { PullRefresh } from "../nimbus/src/ui/PullRefresh";
import { MoreHorizRounded } from "@mui/icons-material";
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
import { ChannelsPage } from "./ChannelsUI";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AddMedia } from "./AddMedia";
import { arrive, installTravel, rowsIn } from "./travel";
import { installHistory, section, useNav, type Route } from "./nav";
import { installDesktopBack } from "@core/desktopBack";
import { installShortcutKey, ShortcutSheet } from "@core/shortcutSheet";
import { showShortcuts, tvShortcuts } from "./shortcuts";
import { navId, SideBar, TopBar, underBar, useChrome, useNavItems } from "./chrome";
import { MyListPage, SourcePage } from "./homes";
import { useLayout } from "./layouts";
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
import { YourYearPage } from "./YourYear";
import { PeekSheet } from "./Peek";
import { focusFirst, installSpatialNav } from "./spatial";
import { installVoiceKey } from "./voice";
import { theme } from "./theme";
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
import "./autoDownload";
import { watchShared } from "./shared";
import { watchShares } from "./sharing";
import { watchParty } from "./party";
import { PartyBar } from "./PartyUI";

let bootPromise: Promise<void> | null = null;
function boot() {
  return (bootPromise ||= (async () => {
    installHistory();
    installTravel();
    installNativeBridge();
    // LG asks apps to confirm before Back leaves them.
    installSpatialNav(() => back() || (isWebOS ? askToLeave() : leaveApp()));
    // Desktop app: two-finger swipe (Mac), ⌘[, the mouse's back button and Alt+← go back too.
    installDesktopBack(back, { mouseAndAlt: true });
    installShortcutKey(showShortcuts);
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

/** Phones: five tabs at the bottom; the rest of the sections sit under More. */
const PHONE_TABS = ["Home", "Search", "Movies", "TV Series"];
function Tabs({ route }: { route: Route }) {
  const all = useNavItems();
  const tabs = PHONE_TABS.map((l) => all.find((n) => n.label === l)!).filter(Boolean);
  const more = all.filter((n) => !PHONE_TABS.includes(n.label));
  const kid = useKid();
  const update = useUpdates((s) => s.available && s.latest?.version !== s.dismissed);
  const [open, setOpen] = useState(false);
  const moreOn = more.some((n) => n.match(route));
  const tab = (key: string, label: string, icon: React.ReactNode, on: boolean, onClick: () => void, dot = false, testid = navId(key)) => (
    <ButtonBase key={key} data-nav data-testid={testid} onClick={onClick} aria-current={on ? "page" : undefined}
      sx={{ flexDirection: "column", flex: 1, minWidth: 0, px: 0.25, py: 0.5, borderRadius: 2, color: on ? "#fff" : "rgba(255,255,255,0.55)" }}>
      <Box sx={{ position: "relative", display: "grid", placeItems: "center" }}>
        {icon}
        {dot && <Box data-testid="update-dot" sx={{ position: "absolute", top: -2, right: -4, width: 8, height: 8, borderRadius: "50%", bgcolor: "#ff4d7d" }} />}
      </Box>
      <Typography sx={{ fontSize: 11, fontWeight: 700 }}>{label}</Typography>
    </ButtonBase>
  );
  return (
    <>
      <Box component="nav" sx={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 20, display: "flex", justifyContent: "space-around",
        pb: "max(8px, env(safe-area-inset-bottom))", pt: 1, bgcolor: "rgba(11,10,16,0.94)", backdropFilter: "blur(16px)", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        {tabs.map((n) => tab(n.label, n.label, <n.Icon />, n.match(route), () => section(n.route)))}
        {tab("more", "More", <MoreHorizRounded />, moreOn || open, () => setOpen(true), update && more.some((n) => n.label === "Settings"))}
        {kid && (
          <Box sx={{ flex: 1, display: "grid", placeItems: "center" }}><ProfileButton compact /></Box>
        )}
      </Box>
      <Drawer anchor="bottom" open={open} onClose={() => setOpen(false)}
        PaperProps={{ "data-testid": "more-sheet", sx: { bgcolor: "#16151c", backgroundImage: "none", borderRadius: "20px 20px 0 0", pb: "max(12px, env(safe-area-inset-bottom))", pt: 1 } } as any}>
        <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.2)", mx: "auto", mb: 1 }} />
        {more.map((n) => {
          const on = n.match(route);
          return (
            <ButtonBase key={n.label} data-testid={navId(n.label)} onClick={() => { setOpen(false); section(n.route); }}
              sx={{ width: "100%", justifyContent: "flex-start", gap: 2, px: 3, py: 1.6, color: on ? "#fff" : "rgba(255,255,255,0.8)", fontSize: 16, fontWeight: on ? 700 : 500 }}>
              <n.Icon sx={{ opacity: on ? 1 : 0.75 }} />
              {n.label}
              {update && n.label === "Settings" && <Box sx={{ ml: "auto", width: 8, height: 8, borderRadius: "50%", bgcolor: "#ff4d7d" }} />}
            </ButtonBase>
          );
        })}
      </Drawer>
    </>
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
    case "year":
      return <YourYearPage />;
    case "upcoming":
      return <UpcomingPage />;
    case "channels":
      return <ChannelsPage />;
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
    case "mylist":
      return <MyListPage />;
    case "source":
      return <SourcePage id={route.id} />;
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
  const chrome = useChrome(wide);
  const layout = useLayout((s) => s.layout);
  // Focus moves scroll things into view: keep them clear of the top bar.
  useEffect(() => { document.documentElement.style.scrollPaddingTop = chrome.top ? `${chrome.top + 12}px` : ""; }, [chrome.top]);
  const player = route.name === "player" ? route : null;
  // The screen under the player stays mounted, so Back returns to exactly where you were.
  const below = [...stack].reverse().find((r) => r.name !== "player")!;

  const mainRef = useRef<HTMLElement>(null);
  // Where each screen was scrolled to and what had focus, so Back (or closing the player) returns
  // to the same place instead of the top. Kept per screen in the stack; forgotten with it.
  const places = useRef(new Map<Route, { y: number; focus: string | null; rows?: Record<string, number> }>());
  const shown = useRef<Route | null>(null);
  useLayoutEffect(() => { shown.current = player ? null : below; });
  useEffect(() => {
    const save = () => {
      const r = shown.current;
      if (r) places.current.set(r, { y: window.scrollY, focus: placeKey(document.activeElement), rows: places.current.get(r)?.rows });
    };
    // How far each row was moved sideways.
    const sideways = (e: Event) => {
      const r = shown.current, el = e.target;
      const row = el instanceof HTMLElement && el.closest("main [data-row]");
      if (!r || !row) return;
      const was = places.current.get(r);
      places.current.set(r, { y: window.scrollY, focus: was?.focus ?? null, rows: { ...was?.rows, [rowKey(row)]: (el as HTMLElement).scrollLeft } });
    };
    document.addEventListener("scroll", sideways, { capture: true, passive: true });
    window.addEventListener("scroll", save, { passive: true });
    // Only focus in the screen itself: a closing menu gives it back to its button, on a screen just opened.
    const focused = (e: FocusEvent) => { if (mainRef.current?.contains(e.target as Node)) save(); };
    document.addEventListener("focusin", focused);
    return () => { window.removeEventListener("scroll", save); document.removeEventListener("scroll", sideways, true); document.removeEventListener("focusin", focused); };
  }, []);
  useEffect(() => {
    // Screens that left the stack start fresh next time (a tab opened again starts at the top).
    for (const r of places.current.keys()) if (!stack.includes(r)) places.current.delete(r);
    if (player) return;
    const place = places.current.get(route);
    const rows = place?.rows;
    const restore = () => {
      window.scrollTo({ top: place ? place.y : 0 });
      if (!rows) return;
      for (const row of document.querySelectorAll("main [data-row]")) {
        const x = rows[rowKey(row)];
        if (x) for (const el of row.children) if (el.scrollWidth > el.clientWidth) el.scrollLeft = x;
      }
    };
    restore();
    // A short fade into the new screen (opacity only: cheap on TVs, and fixed layers don't move).
    arrive();
    if (!place && mainRef.current) rowsIn(mainRef.current);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) mainRef.current?.animate?.([{ opacity: 0.35 }, { opacity: 1 }], { duration: MID, easing: EASE_OUT });
    const frame = requestAnimationFrame(restore);
    const id = setTimeout(() => {
      if (!place) return focusFirst();
      restore();
      const all = [...document.querySelectorAll<HTMLElement>("main [data-nav]")];
      const el = (place.focus && all.find((e) => placeKey(e) === place.focus)) || all.find(onScreen);
      if (el) el.focus({ preventScroll: true });
      else focusFirst();
    }, 60);
    return () => { cancelAnimationFrame(frame); clearTimeout(id); };
  }, [route]);

  return (
    <Box sx={{ minHeight: "100dvh", pl: `${chrome.left}px`, pb: wide ? 0 : "72px", "--chrome-left": `${chrome.left}px`, "--chrome-top": `${chrome.top}px` }}>
      {!player && (chrome.kind === "side" ? <SideBar route={below} /> : chrome.kind === "top" ? <TopBar route={below} /> : <Tabs route={below} />)}
      <PullRefresh on={!player && chrome.kind === "tabs" && (below.name === "home" || below.name === "browse" || below.name === "mylist")} />
      <WhatsNewDialog />
      <ShortcutSheet groups={tvShortcuts()} />
      <Box component="main" ref={mainRef} sx={{ display: player ? "none" : "block", pt: underBar(below, layout) ? 0 : `${chrome.top}px` }}>
        {/* A heading for screen readers; the screen's visible title follows as h2. */}
        <Typography component="h1" sx={{ position: "absolute", top: 0, left: 0, width: 1, height: 1, m: 0, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>
          {`Nimbus TV: ${below.name}`}
        </Typography>
        <Screen route={below} />
      </Box>
      {player && <Player titleId={player.titleId} fileKey={player.key} fromStart={player.fromStart} auto={player.auto} channel={player.channel} at={player.at} />}
      <PeekSheet />
      <UploadNotice />
      {!player && <ActivityPill wide={wide} />}
      {!player && <PartyBar />}
      <ExitPrompt />
    </Box>
  );
}

/** Several rows can be of one kind ("Because you watched…"): their heading tells them apart. */
const rowKey = (row: Element) => `${row.getAttribute("data-testid")}|${row.firstElementChild?.textContent?.slice(0, 80)}`;

/** Names a focused card or button well enough to find it again after Back. */
function placeKey(el: Element | null) {
  if (!(el instanceof HTMLElement) || !el.closest("main")) return null;
  const id = el.getAttribute("data-testid"), label = el.getAttribute("aria-label") || el.textContent?.slice(0, 60);
  return id || label ? `${id}|${label}` : null;
}

function onScreen(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.top >= 60 && r.bottom <= window.innerHeight;
}

function Splash() {
  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center" }}>
      <Box component="img" src="./icon-dark.svg" alt="" sx={{ width: 96, height: 96, borderRadius: 4, animation: "pulse 1.6s ease-in-out infinite",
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
