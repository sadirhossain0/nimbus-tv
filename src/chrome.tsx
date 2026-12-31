/**
 * The app's frame on TVs and computers, by layout (layouts.tsx):
 * - a top bar (Top 10, Billboard, Category pills): clear over the banner, solid once you scroll;
 * - a sidebar (Sidebar): your sections, where videos came from, Settings at the bottom.
 * Phones keep the tabs at the bottom (App.tsx). Everything works with a remote, a mouse and touch.
 * The frame's size is published as CSS variables (--chrome-top, --chrome-left) for fixed layers.
 */
import {
  AddRounded, AnimationRounded, BookmarkRounded, DownloadDoneRounded, HomeRounded, LiveTvRounded, MovieRounded, SearchRounded, SettingsRounded,
} from "@mui/icons-material";
import { Box, ButtonBase, Typography, useMediaQuery } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useUpdates } from "@core/updates";
import { sourcesOf } from "./homeRows";
import { PillBar } from "./homes";
import { useKid } from "./kids";
import { useLayout } from "./layouts";
import { section, go, type Route } from "./nav";
import { ProfileButton } from "./ProfilesUI";
import { useTitles } from "./data";
import { ACCENT, TIGHT, TIGHT_QUERY } from "./theme";

export interface NavItem { route: Route; label: string; Icon: any; match: (r: Route) => boolean; }

export const NAV: NavItem[] = [
  { route: { name: "search" }, label: "Search", Icon: SearchRounded, match: (r) => r.name === "search" },
  { route: { name: "home" }, label: "Home", Icon: HomeRounded, match: (r) => r.name === "home" },
  { route: { name: "browse", cat: "movies" }, label: "Movies", Icon: MovieRounded, match: (r) => r.name === "browse" && r.cat === "movies" },
  { route: { name: "browse", cat: "series" }, label: "TV Series", Icon: LiveTvRounded, match: (r) => r.name === "browse" && r.cat === "series" },
  { route: { name: "browse", cat: "anime" }, label: "Anime", Icon: AnimationRounded, match: (r) => r.name === "browse" && r.cat === "anime" },
  { route: { name: "mylist" }, label: "My List", Icon: BookmarkRounded, match: (r) => r.name === "mylist" },
  { route: { name: "downloads" }, label: "Downloads", Icon: DownloadDoneRounded, match: (r) => r.name === "downloads" },
  { route: { name: "add" }, label: "Add", Icon: AddRounded, match: (r) => r.name === "add" },
  { route: { name: "settings" }, label: "Settings", Icon: SettingsRounded, match: (r) => r.name === "settings" },
];
export const navId = (label: string) => `nav-${label.toLowerCase().replace(/ /g, "-")}`;

/** Kids profiles don't get Add or Settings. */
const KIDS_OFF = new Set(["Add", "Settings"]);
export const useNavItems = () => {
  const kid = useKid();
  return kid ? NAV.filter((n) => !KIDS_OFF.has(n.label)) : NAV;
};
/** An update is waiting, and wasn't skipped. */
const updateWaiting = (s = useUpdates.getState()) => !!s.available && s.latest?.version !== s.dismissed;
export const useUpdateDot = () => useUpdates(updateWaiting);

export const SIDEBAR_W = 232;
const TIGHT_W = 188;
const TOP_H = 72;
const SHORT = "@media (max-height: 640px)";

/** Which frame a wide screen gets, and how much room it takes. */
export function useChrome(wide: boolean) {
  const layout = useLayout((s) => s.layout);
  const tight = useMediaQuery(TIGHT_QUERY, { noSsr: true });
  const kind: "top" | "side" | "tabs" = !wide ? "tabs" : layout === "sidebar" ? "side" : "top";
  return { kind, left: kind === "side" ? (tight ? TIGHT_W : SIDEBAR_W) : 0, top: kind === "top" ? TOP_H : 0 };
}

/** Screens whose picture runs up under the top bar. */
export const underBar = (r: Route, layout: string) => (r.name === "home" && layout !== "sidebar") || r.name === "title";

function UpdateDot() {
  return <Box data-testid="update-dot" sx={{ position: "absolute", top: -2, right: -4, width: 9, height: 9, borderRadius: "50%", bgcolor: "#ff4d7d" }} />;
}

/** The logo: opens Home. */
function Brand({ big }: { big?: boolean }) {
  return (
    <ButtonBase data-testid="brand-home" aria-label="Nimbus TV: Home" onClick={() => section({ name: "home" })} focusRipple={false} tabIndex={-1}
      sx={{ display: "flex", alignItems: "center", gap: 1.25, flexShrink: 0, borderRadius: 2, px: 0.5, mx: -0.5,
        "& img": { transition: "transform .2s ease" }, "&:hover img": { transform: "rotate(-6deg) scale(1.06)" }, "&:active img": { transform: "scale(.92)" } }}>
      <Box component="img" src="./icon-dark.svg" alt="" sx={{ width: big ? 36 : 32, height: big ? 36 : 32, borderRadius: 1.5 }} />
      <Typography sx={{ fontWeight: 800, fontSize: big ? 19 : 17, letterSpacing: "-0.01em", whiteSpace: "nowrap", ...(!big && { [TIGHT]: { display: "none" } }) }}>Nimbus TV</Typography>
    </ButtonBase>
  );
}

const LINKS = new Set(["Home", "Movies", "TV Series", "Anime", "My List"]);
const ICONS = new Set(["Search", "Downloads", "Add", "Settings"]);

export function TopBar({ route }: { route: Route }) {
  const items = useNavItems();
  const update = useUpdateDot();
  const layout = useLayout((s) => s.layout);
  const titles = useTitles();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  const solid = scrolled || !underBar(route, layout);
  const pills = layout === "pills" && route.name === "home";
  return (
    <Box component="nav" data-testid="top-bar" data-row
      sx={{ position: "fixed", top: 0, left: 0, right: 0, height: TOP_H, zIndex: 20, display: "flex", alignItems: "center", gap: { md: 3, lg: 4 }, px: "4vw", [TIGHT]: { gap: 1.5, px: 2 },
        [SHORT]: { height: 60 },
        transition: "background-color .25s ease, box-shadow .25s ease",
        bgcolor: solid ? "rgba(11,10,16,0.94)" : "transparent", boxShadow: solid ? "0 1px 0 rgba(255,255,255,0.06)" : "none",
        backgroundImage: solid ? "none" : "linear-gradient(180deg, rgba(11,10,16,0.75) 0%, transparent 100%)", backdropFilter: solid ? "blur(14px)" : "none" }}>
      <Brand />
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 0.5 }}>
        {pills ? <PillBar titles={titles} /> : items.filter((n) => LINKS.has(n.label)).map((n) => {
          const on = n.match(route);
          return (
            <ButtonBase key={n.label} data-nav data-testid={navId(n.label)} onClick={() => section(n.route)} aria-current={on ? "page" : undefined}
              sx={{ px: 1.5, py: 0.75, borderRadius: 2, fontSize: 16, [TIGHT]: { px: "clamp(6px, 1.2vw, 12px)", fontSize: "clamp(14px, 2vw, 16px)" }, fontWeight: on ? 800 : 600, color: on ? "#fff" : "rgba(255,255,255,0.68)", whiteSpace: "nowrap", position: "relative",
                transition: "color .15s ease", "&:hover, &:focus-visible": { color: "#fff", outline: "2px solid #fff" } }}>
              {n.label === "TV Series" ? "Shows" : n.label}
              {on && <Box sx={{ position: "absolute", left: 12, right: 12, bottom: 0, height: 2.5, borderRadius: 2, background: ACCENT }} />}
            </ButtonBase>
          );
        })}
      </Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, [TIGHT]: { gap: 0 }, flexShrink: 0 }}>
        {pills && items.filter((n) => n.label === "My List").map((n) => (
          <ButtonBase key={n.label} data-nav data-testid={navId(n.label)} aria-label={n.label} onClick={() => section(n.route)}
            sx={{ width: 44, height: 44, [TIGHT]: { width: 38, height: 38 }, borderRadius: "50%", color: "rgba(255,255,255,0.8)", "&:hover, &:focus-visible": { color: "#fff", bgcolor: "rgba(255,255,255,0.12)", outline: "2px solid #fff" } }}>
            <n.Icon />
          </ButtonBase>
        ))}
        {items.filter((n) => ICONS.has(n.label)).map((n) => {
          const on = n.match(route);
          return (
            <ButtonBase key={n.label} data-nav data-testid={navId(n.label)} aria-label={n.label} aria-current={on ? "page" : undefined} onClick={() => section(n.route)}
              sx={{ width: 44, height: 44, [TIGHT]: { width: 38, height: 38 }, borderRadius: "50%", color: on ? "#fff" : "rgba(255,255,255,0.8)", bgcolor: on ? "rgba(255,255,255,0.14)" : "transparent",
                "&:hover, &:focus-visible": { color: "#fff", bgcolor: "rgba(255,255,255,0.12)", outline: "2px solid #fff" } }}>
              <Box sx={{ position: "relative", display: "grid", placeItems: "center" }}>
                <n.Icon />
                {update && n.label === "Settings" && <UpdateDot />}
              </Box>
            </ButtonBase>
          );
        })}
        <Box sx={{ ml: 0.5 }}><ProfileButton compact /></Box>
      </Box>
    </Box>
  );
}

export function SideBar({ route }: { route: Route }) {
  const items = useNavItems();
  const update = useUpdateDot();
  const titles = useTitles();
  const sources = useMemo(() => sourcesOf(titles).filter((s) => s.kind !== "share").slice(0, 6), [titles]);
  const item = (n: NavItem, extra?: object) => {
    const on = n.match(route);
    return (
      <ButtonBase key={n.label} data-nav data-testid={navId(n.label)} onClick={() => section(n.route)} aria-current={on ? "page" : undefined}
        sx={{ width: "100%", justifyContent: "flex-start", gap: 1.75, px: 2.5, py: 1.15, fontSize: 16, fontWeight: on ? 800 : 600, position: "relative",
          color: on ? "#fff" : "rgba(255,255,255,0.68)", bgcolor: on ? "rgba(255,255,255,0.08)" : "transparent", transition: "background-color .15s ease, color .15s ease",
          [SHORT]: { py: 0.7 },
          "&:hover, &:focus-visible": { color: "#fff", bgcolor: "rgba(255,255,255,0.1)", outline: "2px solid #fff", outlineOffset: -2 }, ...extra }}>
        {on && <Box sx={{ position: "absolute", left: 0, top: 6, bottom: 6, width: 3, borderRadius: 2, background: ACCENT }} />}
        <Box sx={{ position: "relative", display: "grid", placeItems: "center" }}>
          <n.Icon sx={{ fontSize: 22 }} />
          {update && n.label === "Settings" && <UpdateDot />}
        </Box>
        {n.label === "TV Series" ? "TV Shows" : n.label}
      </ButtonBase>
    );
  };
  return (
    <Box component="nav" data-testid="side-bar" data-nav-up="![data-testid=side-bar] [data-nav]" data-nav-down="![data-testid=side-bar] [data-nav]"
      sx={{ position: "fixed", left: 0, top: 0, bottom: 0, width: SIDEBAR_W, [TIGHT]: { width: TIGHT_W }, zIndex: 20, display: "flex", flexDirection: "column", bgcolor: "#131219", borderRight: "1px solid rgba(255,255,255,0.05)",
        overflowY: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
      <Box sx={{ px: 2.5, pt: 3, pb: 2, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, [SHORT]: { pt: 1.5, pb: 1 } }}>
        <Brand big />
        <ProfileButton compact />
      </Box>
      {items.filter((n) => n.label !== "Settings").map((n) => item(n))}
      {sources.length > 0 && (
        <Box sx={{ mt: 2.5, [SHORT]: { mt: 1 } }} data-testid="side-sources">
          <Typography sx={{ px: 2.5, mb: 0.75, fontSize: 11.5, fontWeight: 800, letterSpacing: "0.12em", color: "rgba(255,255,255,0.4)" }}>SOURCES</Typography>
          {sources.map((s) => {
            const on = route.name === "source" && route.id === s.id;
            return (
              <ButtonBase key={s.id} data-nav data-testid="side-source" onClick={() => go({ name: "source", id: s.id })} aria-current={on ? "page" : undefined}
                sx={{ width: "100%", justifyContent: "flex-start", gap: 1.25, px: 2.5, py: 0.8, fontSize: 14.5, color: on ? "#fff" : "rgba(255,255,255,0.62)",
                  "&:hover, &:focus-visible": { color: "#fff", bgcolor: "rgba(255,255,255,0.1)", outline: "2px solid #fff", outlineOffset: -2 } }}>
                <Typography noWrap component="span" sx={{ fontSize: "inherit", flex: 1, textAlign: "left" }}>{s.label}</Typography>
                <Typography component="span" sx={{ fontSize: 12.5, color: "rgba(255,255,255,0.4)" }}>{s.titles.length}</Typography>
              </ButtonBase>
            );
          })}
        </Box>
      )}
      <Box sx={{ mt: "auto", pt: 2, pb: 2 }}>{items.filter((n) => n.label === "Settings").map((n) => item(n))}</Box>
    </Box>
  );
}
