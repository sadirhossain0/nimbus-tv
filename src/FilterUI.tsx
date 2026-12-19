/** The Filter button and panel on Movies / Series / Anime. Choices are kept per section on this device. */
import { NS } from "@config";
import { FilterListRounded } from "@mui/icons-material";
import { Badge, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Typography } from "@mui/material";
import { useMemo, useState } from "react";
import { sourcesOf } from "./homeRows";
import { type Cat, type Title } from "./model";
import { active, applyFilters, optionsFor, parseFilters, type FilterCtx, type Filters, type Quality, type WatchState } from "./libraryFilters";
import { focusFirst } from "./spatial";
import { useTmdb } from "./tmdb";

const key = (cat: Cat) => `${NS}-filters-${cat}`;

export function useBrowseFilters(cat: Cat, list: Title[]) {
  const [filters, setState] = useState<Filters>(() => {
    try { return parseFilters(localStorage.getItem(key(cat))); } catch { return {}; }
  });
  const setFilters = (f: Filters) => {
    setState(f);
    try { localStorage.setItem(key(cat), JSON.stringify(f)); } catch { /* private mode: kept until the page closes */ }
  };
  const matches = useTmdb((s) => s.matches);
  const info = useTmdb((s) => s.info);
  const sources = useMemo(() => sourcesOf(list), [list]);
  const ctx = useMemo<FilterCtx>(() => {
    const of = (t: Title) => { const m = matches[t.id]; return m ? info[`${m.type}:${m.id}`] : undefined; };
    const bySource = new Map<string, string[]>();
    for (const s of sources) for (const t of s.titles) bySource.set(t.id, [...(bySource.get(t.id) || []), s.id]);
    return { genres: (t) => of(t)?.genres, year: (t) => t.year || of(t)?.year, sources: (t) => bySource.get(t.id) || [] };
  }, [matches, info, sources]);
  const shown = useMemo(() => applyFilters(list, filters, ctx), [list, filters, ctx]);
  const options = useMemo(() => optionsFor(list, ctx), [list, ctx]);
  return { filters, setFilters, shown, options, sources, on: active(filters) };
}

export function FilterButton({ count, compact, onClick }: { count: number; compact?: boolean; onClick: () => void }) {
  const icon = <Badge badgeContent={count} color="secondary" invisible={!count}><FilterListRounded /></Badge>;
  if (compact) {
    return (
      <IconButton data-nav data-testid="browse-filter" aria-label={count ? `Filter (${count} on)` : "Filter"} title="Filter" onClick={onClick}
        sx={{ color: count ? "#fff" : "primary.light", bgcolor: count ? "primary.main" : undefined, "&:hover": { bgcolor: count ? "primary.dark" : undefined }, "&:focus-visible": { outline: "3px solid #fff" } }}>
        {icon}
      </IconButton>
    );
  }
  return (
    <Button data-nav data-testid="browse-filter" onClick={onClick} variant={count ? "contained" : "text"} startIcon={icon}>
      Filter
    </Button>
  );
}

const QUALITY: Record<Quality, string> = { "4k": "4K", "1080": "1080p", "720": "720p or lower" };
const WATCHED: Record<WatchState, string> = { unwatched: "Not watched", progress: "In progress", watched: "Watched" };

export function FilterDialog({ open, onClose, filters, setFilters, options, sources, total, count }: {
  open: boolean; onClose: () => void; filters: Filters; setFilters: (f: Filters) => void;
  options: ReturnType<typeof optionsFor>; sources: { id: string; label: string }[]; total: number; count: number;
}) {
  // Picking a chip again turns it off.
  const pick = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters({ ...filters, [k]: filters[k] === v ? undefined : v });
  let first = true;
  const chip = <K extends keyof Filters>(k: K, v: Filters[K], label: string) => {
    const on = filters[k] === v;
    const auto = first;
    first = false;
    return (
      <Chip key={`${k}:${String(v)}`} data-nav data-nav-autofocus={auto || undefined} data-testid={`filter-${k}`} data-on={on || undefined} clickable label={label}
        onClick={() => pick(k, v)} color={on ? "primary" : "default"} variant={on ? "filled" : "outlined"}
        sx={{ fontSize: 15, py: 2, "&:focus-visible": { outline: "3px solid #fff" } }} />
    );
  };
  const section = (title: string, chips: React.ReactNode[]) => chips.length > 0 && (
    <Box sx={{ mb: 2.5 }}>
      <Typography sx={{ fontWeight: 700, mb: 1 }}>{title}</Typography>
      <Box data-row sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>{chips}</Box>
    </Box>
  );
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" TransitionProps={{ onEntered: () => focusFirst() }} PaperProps={{ "data-nav-layer": true, "data-testid": "filter-dialog" } as any}>
      <DialogTitle>Filter</DialogTitle>
      <DialogContent>
        {/* A choice every title shares filters nothing: those sections stay out (unless it's on). */}
        {(options.watched.length > 1 || filters.watched) && section("Watched", options.watched.map((w) => chip("watched", w, WATCHED[w])))}
        {(options.quality.length > 1 || filters.quality) && section("Quality", options.quality.map((q) => chip("quality", q, QUALITY[q])))}
        {(options.genres.length > 1 || filters.genre) && section("Genre", options.genres.map((g) => chip("genre", g, g)))}
        {(options.decades.length > 1 || filters.decade !== undefined) && section("Year", options.decades.map((d) => chip("decade", d, `${d}s`)))}
        {(options.subs === "some" || filters.subs) && section("Subtitles", [chip("subs", true, "Has subtitles")])}
        {sources.length > 1 && section("From", sources.map((s) => chip("source", s.id, s.label || "Shared with you")))}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Typography data-testid="filter-count" sx={{ flex: 1, color: "text.secondary" }}>{count === total ? `${total} titles` : `${count} of ${total} titles`}</Typography>
        <Button data-nav data-testid="filter-clear" onClick={() => setFilters({})}>Clear</Button>
        <Button data-nav data-testid="filter-done" variant="contained" onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}
