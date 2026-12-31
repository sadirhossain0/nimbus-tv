/**
 * Appearance (Settings): how the app looks on this device.
 * - Top 10 (the default): a top bar, a big banner, your Top 10, then rows.
 * - Billboard: the same without the Top 10.
 * - Sidebar: a sidebar with your sections and where videos came from; shows get a sidebar-style page.
 * - Category pills: All / Movies / Shows / Anime / Kids / Unwatched in the top bar; the banner and rows follow.
 * Each works with a TV remote, a mouse and on a phone (phones keep the tabs at the bottom).
 */
import { NS } from "@config";
import { Box, ButtonBase, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { create } from "zustand";
import { ACCENT } from "./theme";

export type Layout = "top10" | "billboard" | "sidebar" | "pills";
export const LAYOUTS: Layout[] = ["top10", "billboard", "sidebar", "pills"];
const KEY = `${NS}-layout`;
/** Anything else (an old Classic, Spotlight, Library or Tonight, or a backup from another version): Top 10. */
export const asLayout = (v: unknown): Layout => (LAYOUTS.includes(v as Layout) ? (v as Layout) : "top10");
const read = (): Layout => {
  try {
    return asLayout(localStorage.getItem(KEY));
  } catch {
    return "top10";
  }
};
export const useLayout = create<{ layout: Layout }>(() => ({ layout: read() }));
export function setLayout(layout: Layout) {
  try {
    localStorage.setItem(KEY, layout);
  } catch {
    /* storage blocked: for this visit only */
  }
  useLayout.setState({ layout });
}

// ---- Settings → Appearance -----------------------------------------------------------------------

const bar = (w: string, o = 0.35) => <Box sx={{ width: w, height: 4, bgcolor: `rgba(255,255,255,${o})`, borderRadius: 0.5 }} />;
const topBar = <Box sx={{ position: "absolute", left: 8, right: 8, top: 7, display: "flex", gap: 0.5 }}>{bar("14%", 0.9)}{bar("10%")}{bar("10%")}{bar("10%")}</Box>;
const banner = <><Box sx={{ position: "absolute", inset: 0, background: "linear-gradient(160deg, #1f4e6b, #c27a3c 70%, #0b0a10)" }} /><Box sx={{ position: "absolute", inset: 0, background: "linear-gradient(0deg, #0b0a10 35%, transparent 70%)" }} /></>;
const title = <Box sx={{ position: "absolute", left: 8, top: 18, width: "42%", height: 9, bgcolor: "#fff", borderRadius: 0.5 }} />;
const cards = (top: string, n = 4, h = 12) => <Box sx={{ position: "absolute", left: 8, right: 8, top, display: "flex", gap: 0.5 }}>{[...Array(n)].map((_, j) => <Box key={j} sx={{ flex: 1, height: h, bgcolor: "rgba(255,255,255,0.28)", borderRadius: 0.5 }} />)}</Box>;

const OPTIONS: { key: Layout; name: string; text: string; sketch: ReactNode }[] = [
  { key: "top10", name: "Top 10", text: "A big banner, your most watched with big numbers, then rows.",
    sketch: <>{banner}{topBar}{title}<Box sx={{ position: "absolute", left: 8, right: 8, top: "52%", display: "flex", gap: 0.75, alignItems: "flex-end" }}>{[1, 2, 3, 4].map((j) => <Box key={j} sx={{ display: "flex", alignItems: "flex-end", flex: 1 }}><Typography sx={{ fontSize: 15, fontWeight: 900, lineHeight: 1, color: "transparent", WebkitTextStroke: "1px rgba(255,255,255,0.7)" }}>{j}</Typography><Box sx={{ flex: 1, height: 20, bgcolor: j === 1 ? "#fff" : "rgba(255,255,255,0.3)", borderRadius: 0.5 }} /></Box>)}</Box>{cards("84%")}</> },
  { key: "billboard", name: "Billboard", text: "A big banner with Play, then Continue watching and the rest in rows.",
    sketch: <>{banner}{topBar}{title}<Box sx={{ position: "absolute", left: 8, top: 32, width: 18, height: 6, bgcolor: "#fff", borderRadius: 0.5 }} />{cards("62%")}{cards("82%")}</> },
  { key: "sidebar", name: "Sidebar", text: "Your sections and sources on the side, rows on the right; shows open with seasons and episodes.",
    sketch: <Box sx={{ position: "absolute", inset: 0, display: "flex" }}><Box sx={{ width: "26%", bgcolor: "#1b1a22", p: 0.75, display: "flex", flexDirection: "column", gap: 0.6 }}>{bar("70%", 0.9)}{bar("60%")}{bar("65%")}{bar("50%")}<Box sx={{ mt: 0.5 }} />{bar("70%", 0.2)}{bar("60%", 0.2)}</Box><Box sx={{ flex: 1, position: "relative" }}><Box sx={{ position: "absolute", left: 8, right: 8, top: 7, height: 6, bgcolor: "rgba(255,255,255,0.12)", borderRadius: 0.5 }} />{cards("30%", 3, 16)}{cards("66%", 5, 20)}</Box></Box> },
  { key: "pills", name: "Category pills", text: "All, Movies, Shows, Anime, Kids and Unwatched along the top; everything follows the one you pick.",
    sketch: <>{banner}<Box sx={{ position: "absolute", left: 8, right: 8, top: 6, display: "flex", gap: 0.5 }}>{[0, 1, 2, 3, 4].map((j) => <Box key={j} sx={{ width: 16, height: 7, borderRadius: 9, border: "1px solid rgba(255,255,255,0.6)", bgcolor: j === 3 ? "#fff" : "transparent" }} />)}</Box>{title}{cards("74%")}</> },
];

export function AppearanceCard() {
  const layout = useLayout((s) => s.layout);
  return (
    <Box data-testid="appearance-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Appearance</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>How the app looks on this device.</Typography>
      <Box sx={{ mt: 2, display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(auto-fill, minmax(max(130px, calc(25% - 12px)), 1fr))" }, gap: 1.5 }}>
        {OPTIONS.map((o) => {
          const on = o.key === layout;
          return (
            <ButtonBase key={o.key} data-nav data-testid={`layout-${o.key}`} aria-pressed={on} onClick={() => setLayout(o.key)}
              sx={{ display: "flex", flexDirection: "column", alignItems: "stretch", textAlign: "left", gap: 1, p: 1.25, borderRadius: 2.5,
                border: "2px solid", borderColor: on ? "transparent" : "rgba(255,255,255,0.12)", background: on ? ACCENT : "rgba(255,255,255,0.03)",
                transition: "background-color var(--go-fast), transform var(--go-fast)", "&:hover, &:focus-visible": { outline: "3px solid #fff", outlineOffset: 2 } }}>
              <Box sx={{ position: "relative", aspectRatio: "16 / 10", borderRadius: 1.5, overflow: "hidden", bgcolor: "#0b0a10" }}>{o.sketch}</Box>
              <Typography sx={{ fontWeight: 800 }}>{o.name}{o.key === "top10" ? " (default)" : ""}</Typography>
              <Typography variant="body2" sx={{ opacity: 0.8, lineHeight: 1.35 }}>{o.text}</Typography>
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
