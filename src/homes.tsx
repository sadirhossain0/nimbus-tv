/**
 * Pieces of the new home screens: the Top 10 row with big numbers, posters, new episodes, a row per
 * source, the category pills and the sidebar's search bar. Home (screens.tsx) puts them together for
 * the chosen layout (layouts.tsx).
 */
import { SearchRounded } from "@mui/icons-material";
import { Box, ButtonBase, Typography } from "@mui/material";
import { useMemo } from "react";
import { create } from "zustand";
import { addedAgo, newEpisodes, sourcesOf, type TopTen } from "./homeRows";
import { kidsMay, useKidsRules } from "./kids";
import { episodeLabel, hasWatched, nextUp, type Title } from "./model";
import { go } from "./nav";
import { openTitle } from "./Peek";
import { img, useInfo } from "./tmdb";
import { Card, GUTTER, Img, progressOf, Row, ROW_MAX, SeeAllCard, titleMeta, usePicture } from "./ui";
import { titleVideo } from "./art";
import { useTitles } from "./data";
import { useMyList } from "./mylist";
import { TitleGrid } from "./ui";

const FOCUS = { "&:hover, &:focus-visible": { transform: "scale(1.06)", zIndex: 2, boxShadow: "0 0 0 3px #fff, 0 22px 44px rgba(0,0,0,0.65)" } };
const POSTER_W = { xs: "30vw", sm: "21vw", md: "clamp(140px, 10.5vw, 210px)" };

/** A portrait card: the TMDB poster, else the title's own picture with its name over it. */
export function PosterCard({ title, onClick, width = POSTER_W, autofocus }: { title: Title; onClick: () => void; width?: any; autofocus?: boolean }) {
  const info = useInfo(title);
  const { url, fallback } = usePicture(title, titleVideo(title), false);
  const poster = img(info?.poster, "w300");
  return (
    <ButtonBase data-nav data-nav-autofocus={autofocus || undefined} onClick={onClick} data-testid="poster-card" aria-label={title.name} focusRipple={false}
      sx={{ width, flexShrink: 0, display: "block", borderRadius: 2.5, position: "relative", outline: "none", transition: "transform .18s ease, box-shadow .18s ease", ...FOCUS }}>
      <Box sx={{ position: "relative", aspectRatio: "2 / 3", borderRadius: 2.5, overflow: "hidden", bgcolor: "#1d1a27" }}>
        <Img url={poster || url} fallback={fallback} name={title.name} bare />
        {!poster && (
          <Box sx={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, transparent 50%, rgba(0,0,0,0.85) 100%)", display: "flex", alignItems: "flex-end", p: 1.25 }}>
            <Typography sx={{ fontFamily: '"Bebas Neue", Inter, sans-serif', fontSize: { xs: 20, md: 24 }, lineHeight: 0.95, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{title.name}</Typography>
          </Box>
        )}
      </Box>
    </ButtonBase>
  );
}

export function PosterRow({ title, list, testid, more }: { title: string; list: Title[]; testid: string; more?: () => void }) {
  if (!list.length) return null;
  return (
    <Row title={title} testid={testid}>
      {list.slice(0, ROW_MAX).map((t) => <PosterCard key={t.id} title={t} onClick={() => openTitle(t)} />)}
      {more && list.length > ROW_MAX && <SeeAllCard count={list.length} onClick={more} />}
    </Row>
  );
}

/** Your most watched, each poster behind a big outlined number. */
export function TopTenRow({ top }: { top: TopTen }) {
  if (top.list.length < 3) return null;
  return (
    <Row title={top.thisWeek ? "Top 10 in your library this week" : "Top 10 in your library"} testid="row-top10">
      {top.list.map((t, i) => (
        <Box key={t.id} sx={{ display: "flex", alignItems: "flex-end", flexShrink: 0 }}>
          <Typography aria-hidden sx={{ fontFamily: '"Bebas Neue", Inter, sans-serif', fontSize: { xs: 120, md: "clamp(150px, 13vw, 250px)" }, lineHeight: 0.72, mr: { xs: -1.5, md: -2.5 },
            color: "#0b0a10", WebkitTextStroke: "3px rgba(255,255,255,0.55)", letterSpacing: i === 9 ? "-0.08em" : 0, userSelect: "none" }}>{i + 1}</Typography>
          <PosterCard title={t} onClick={() => openTitle(t)} />
        </Box>
      ))}
    </Row>
  );
}

/** Shows with episodes that came in the last two weeks: "NEW", and when. */
export function NewEpisodesRow({ titles }: { titles: Title[] }) {
  const list = useMemo(() => newEpisodes(titles), [titles]);
  if (!list.length) return null;
  return (
    <Row title="New episodes" testid="row-new-episodes">
      {list.slice(0, ROW_MAX).map(({ title, video, count }) => (
        <Card key={title.id} title={title} video={video} badge="NEW" onClick={() => go({ name: "player", titleId: title.id, key: video.file.key })} label={title.name}
          sub={`${episodeLabel(video)} · ${addedAgo(video.file.date)}${count > 1 ? ` · ${count} new` : ""}`} />
      ))}
    </Row>
  );
}

/** A row for each place videos came from (a chat or channel, Saved Messages), biggest first. */
export function SourceRows({ titles }: { titles: Title[] }) {
  // Libraries shared with you have their own rows ("From Alex").
  const rows = useMemo(() => sourcesOf(titles, undefined, 2).filter((s) => s.kind !== "share").slice(0, 6), [titles]);
  // One source holding everything says nothing about where things came from.
  if (rows.length < 2) return null;
  return (
    <>
      {rows.map((s) => (
        <Row key={s.id} title={`From ${s.label}`} testid="row-source">
          {s.titles.slice(0, ROW_MAX).map((t) => <Card key={t.id} title={t} onClick={() => openTitle(t)} sub={titleMeta(t)} progress={progressOf(nextUp(t).video)} />)}
          {s.titles.length > ROW_MAX && <SeeAllCard count={s.titles.length} onClick={() => go({ name: "source", id: s.id })} />}
        </Row>
      ))}
    </>
  );
}

// ---- Category pills ------------------------------------------------------------------------------

export type Pill = "all" | "movies" | "shows" | "anime" | "kids" | "unwatched";
export const usePill = create<{ pill: Pill }>(() => ({ pill: "all" }));
const PILLS: { key: Pill; label: string }[] = [
  { key: "all", label: "All" }, { key: "movies", label: "Movies" }, { key: "shows", label: "Shows" },
  { key: "anime", label: "Anime" }, { key: "kids", label: "Kids" }, { key: "unwatched", label: "Unwatched" },
];

export function usePillTitles(titles: Title[]) {
  const pill = usePill((s) => s.pill);
  const rules = useKidsRules();
  return useMemo(() => {
    switch (pill) {
      case "movies": return titles.filter((t) => t.cat === "movies");
      case "shows": return titles.filter((t) => t.cat === "series");
      case "anime": return titles.filter((t) => t.cat === "anime");
      case "kids": return titles.filter((t) => kidsMay(t, { ...rules, age: 10 }));
      case "unwatched": return titles.filter((t) => t.cat !== "unsorted" && !t.videos.some((v) => hasWatched(v.progress)));
      default: return titles;
    }
  }, [titles, pill, rules]);
}

export function PillBar({ titles }: { titles: Title[] }) {
  const pill = usePill((s) => s.pill);
  const rules = useKidsRules();
  // Only pills with something behind them.
  const has = useMemo(() => ({
    all: true, movies: titles.some((t) => t.cat === "movies"), shows: titles.some((t) => t.cat === "series"), anime: titles.some((t) => t.cat === "anime"),
    kids: titles.some((t) => kidsMay(t, { ...rules, age: 10 })), unwatched: titles.some((t) => t.cat !== "unsorted" && !t.videos.some((v) => hasWatched(v.progress))),
  }), [titles, rules]);
  return (
    <Box role="tablist" aria-label="Show" data-row sx={{ display: "flex", gap: 1, overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
      {PILLS.filter((p) => has[p.key] || p.key === pill).map((p) => {
        const on = p.key === pill;
        return (
          <ButtonBase key={p.key} role="tab" aria-selected={on} data-nav data-testid={`pill-${p.key}`} onClick={() => { usePill.setState({ pill: p.key }); window.scrollTo({ top: 0 }); }}
            sx={{ px: 2, py: 0.75, borderRadius: 99, flexShrink: 0, fontWeight: 700, fontSize: 15, border: "1.5px solid", transition: "background-color .18s ease, color .18s ease",
              borderColor: on ? "#fff" : "rgba(255,255,255,0.4)", bgcolor: on ? "#fff" : "rgba(11,10,16,0.35)", color: on ? "#000" : "#fff", backdropFilter: "blur(6px)",
              "&:hover, &:focus-visible": { borderColor: "#fff", outline: "2px solid #fff", outlineOffset: 2 } }}>
            {p.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

// ---- Sidebar layout --------------------------------------------------------------------------------

/** The sidebar home's search bar (opens Search). */
export function SearchBar() {
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 3 }, pb: 1 }}>
      <ButtonBase data-nav data-testid="home-search" onClick={() => go({ name: "search" })} aria-label="Search your library"
        sx={{ width: "100%", justifyContent: "flex-start", gap: 1.5, px: 2, py: 1.25, borderRadius: 2.5, bgcolor: "rgba(255,255,255,0.07)", color: "rgba(255,255,255,0.6)",
          "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.12)", outline: "2px solid #fff" } }}>
        <SearchRounded />
        <Typography sx={{ fontSize: 16 }}>Search your library</Typography>
      </ButtonBase>
    </Box>
  );
}

// ---- Grid pages: My List, and everything from one source -------------------------------------------

function GridPage({ heading, list, empty, testid }: { heading: string; list: Title[]; empty: string; testid: string }) {
  return (
    <Box data-testid={testid} sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }}>
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: 3 }}>{heading}</Typography>
      {list.length ? (
        <TitleGrid items={list} xs={2} sm={3} min={260} gap={[12, 20]} guess={230}
          render={(t, i) => <Card key={t.id} title={t} width="100%" autofocus={i === 0} onClick={() => openTitle(t)} sub={titleMeta(t)} progress={progressOf(nextUp(t).video)} />} />
      ) : (
        <Typography color="text.secondary" sx={{ mt: 6 }}>{empty}</Typography>
      )}
    </Box>
  );
}

export function MyListPage() {
  const list = useMyList(useTitles());
  return <GridPage heading="My List" list={list} testid="mylist-page" empty="Nothing on your list yet. Add titles from their page with My List." />;
}

export function SourcePage({ id }: { id: string }) {
  const titles = useTitles();
  const s = useMemo(() => sourcesOf(titles).find((x) => x.id === id), [titles, id]);
  return <GridPage heading={s ? `From ${s.label}` : "Not found"} list={s?.titles || []} testid="source-page" empty="Nothing from here any more." />;
}
