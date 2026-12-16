/**
 * Appearance (Settings): how Home looks. Classic (rows), Spotlight (one title fills the screen, a
 * strip of the library changes it), Library (lists, a poster grid and details) and Tonight (what to
 * watch next first). Each works with a mouse, a TV remote (arrows, OK) and on a phone.
 */
import { InfoOutlined, PlayArrowRounded } from "@mui/icons-material";
import { Box, Button, ButtonBase, Typography } from "@mui/material";
import { NS } from "@config";
import { useOffline } from "@core/offline";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { titleVideo, useVideoPicture } from "./art";
import { downloadedOf } from "./downloads";
import { infoLine } from "./info";
import { allVideos, CATS, copiesOf, type Title, type Video, continueWatching, episodeLabel, fmtDuration, isFinished, nextUp, runtimeOf, titleWatched } from "./model";
import { useMyList } from "./mylist";
import { useSharedRows } from "./ShareCards";
import { useBecauseYouWatched } from "./recommend";
import { go } from "./nav";
import { openTitle as peekOrOpen } from "./Peek";
import { playTitle, playVideo } from "./screens";
import { ACCENT } from "./theme";
import { usePreloadShown } from "./preload";
import { img, useInfo, useTmdb } from "./tmdb";
import { Card, GUTTER, Img, ProgressLine, progressOf, playLabel, ROW_MAX, SeeAllCard, TitleGrid, titleMeta, usePicture, useWide, WatchedBadge } from "./ui";

export type Layout = "classic" | "spotlight" | "library" | "tonight";
const KEY = `${NS}-layout`;
const read = (): Layout => {
  try {
    const v = localStorage.getItem(KEY);
    return v === "spotlight" || v === "library" || v === "tonight" ? v : "classic";
  } catch {
    return "classic";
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

const openTitle = (t: Title) => go({ name: "title", id: t.id });
// Posters: on a phone or tablet the gist sheet first (see Peek.tsx); "More info" buttons open the page.
const pickTitle = peekOrOpen;
const timeLeft = (v: Video) => (v.progress?.d ? `${fmtDuration(Math.max(60, v.progress.d - v.progress.t))} left` : "");

/** What the next play does, in words ("Resume · 48 min left", "Next: S1:E3 · The Bus"). */
function upLine(t: Title) {
  const up = nextUp(t);
  if (up.how === "resume") return t.kind === "show" ? `${episodeLabel(up.video)} · ${timeLeft(up.video)}` : timeLeft(up.video);
  if (up.how === "next") return `Next: ${episodeLabel(up.video)} · ${up.video.name}`;
  return "";
}

function PlayButtons({ t, info = true }: { t: Title; info?: boolean }) {
  usePreloadShown(nextUp(t).video);
  return (
    <Box sx={{ display: "flex", gap: 1.25, flexWrap: "wrap" }}>
      <Button data-nav data-nav-autofocus data-testid="hero-play" onClick={() => playTitle(t)} startIcon={<PlayArrowRounded sx={{ fontSize: "28px !important" }} />}
        sx={{ bgcolor: "#fff", color: "#000", px: { xs: 2.25, md: 3 }, py: { xs: 0.9, md: 1.2 }, fontSize: { xs: 15, md: 18 }, "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.82)" } }}>
        {playLabel(t)}
      </Button>
      {info && (
        <Button data-nav data-testid="hero-info" onClick={() => openTitle(t)} startIcon={<InfoOutlined />}
          sx={{ bgcolor: "rgba(109,109,120,0.55)", color: "#fff", px: { xs: 2.25, md: 3 }, py: { xs: 0.9, md: 1.2 }, fontSize: { xs: 15, md: 18 }, backdropFilter: "blur(8px)", "&:hover, &:focus-visible": { bgcolor: "rgba(109,109,120,0.4)" } }}>
          More info
        </Button>
      )}
    </Box>
  );
}

function Chips<K extends string>({ items, value, onChange, testid }: { items: { key: K; label: string }[]; value: K; onChange: (k: K) => void; testid: string }) {
  return (
    <Box sx={{ display: "flex", gap: 1, overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" }, py: 0.5 }}>
      {items.map((c) => (
        <ButtonBase key={c.key} data-nav data-testid={`${testid}-${c.key}`} aria-pressed={c.key === value} onClick={() => onChange(c.key)}
          sx={{ flex: "0 0 auto", px: 1.75, py: 0.75, borderRadius: 999, fontWeight: 700, fontSize: 14, whiteSpace: "nowrap",
            bgcolor: c.key === value ? "#f4f2fb" : "rgba(255,255,255,0.1)", color: c.key === value ? "#0b0a10" : "#fff",
            "&:hover, &:focus-visible": { outline: "3px solid #fff", outlineOffset: 2 } }}>
          {c.label}
        </ButtonBase>
      ))}
    </Box>
  );
}

// ---- Spotlight ----------------------------------------------------------------------------------

type SpotFilter = "all" | "continue" | "mylist" | "foryou" | "new" | "movies" | "series" | "anime" | "downloaded" | `share:${string}`;

export function SpotlightHome({ titles }: { titles: Title[] }) {
  const cont = useMemo(() => continueWatching(titles), [titles]);
  const keys = useOffline((s) => s.keys);
  const mine = useMyList(titles);
  const forYou = useForYou(titles);
  const shared = useSharedRows(titles);
  const [filter, setFilter] = useState<SpotFilter>(cont.length ? "continue" : "all");
  const list = useMemo(() => {
    if (filter.startsWith("share:")) return shared.find((r) => `share:${r.id}` === filter)?.titles || [];
    if (filter === "continue") return cont.map((c) => c.title);
    if (filter === "mylist") return mine;
    if (filter === "foryou") return forYou;
    if (filter === "new") return [...titles].sort((a, b) => b.added - a.added).slice(0, 30);
    if (filter === "downloaded") return downloadedOf(titles, keys).map((d) => d.title);
    if (filter === "movies" || filter === "series" || filter === "anime") return titles.filter((t) => t.cat === filter);
    return titles;
  }, [filter, titles, cont, keys, mine, forYou, shared]);
  const [selId, setSelId] = useState<string>(() => (cont[0]?.title || titles[0]).id);
  const sel = titles.find((t) => t.id === selId) || list[0] || titles[0];
  const { url, fallback, info } = usePicture(sel, nextUp(sel).video, true);
  const chips: { key: SpotFilter; label: string }[] = [
    ...(cont.length ? [{ key: "continue" as const, label: `Continue ${cont.length}` }] : []),
    ...(mine.length || filter === "mylist" ? [{ key: "mylist" as const, label: `My List ${mine.length}` }] : []),
    ...(forYou.length || filter === "foryou" ? [{ key: "foryou" as const, label: "For you" }] : []),
    ...shared.map((r) => ({ key: `share:${r.id}` as SpotFilter, label: `${r.label} ${r.titles.length}` })),
    { key: "all", label: `All ${titles.length}` },
    { key: "new", label: "New" },
    ...CATS.filter((c) => titles.some((t) => t.cat === c.key)).map((c) => ({ key: c.key as SpotFilter, label: c.label })),
    ...(keys.size ? [{ key: "downloaded" as const, label: "Downloaded" }] : []),
  ];
  const line = upLine(sel);
  return (
    <Box data-testid="home-spotlight" sx={{ position: "relative", minHeight: { xs: "auto", md: "100vh" }, overflow: "hidden", pb: { xs: 4, md: 0 } }}>
      <Box sx={{ position: { xs: "relative", md: "absolute" }, inset: { md: 0 }, height: { xs: "62vw", md: "auto" } }}>
        <Img url={url} fallback={fallback} name={sel.name} big />
        <Box sx={{ position: "absolute", inset: 0, background: { xs: "linear-gradient(0deg, #0b0a10 2%, transparent 55%)", md: "linear-gradient(90deg, rgba(11,10,16,0.94) 0%, rgba(11,10,16,0.55) 42%, transparent 72%), linear-gradient(0deg, #0b0a10 22%, transparent 58%)" } }} />
      </Box>
      <Box sx={{ position: "relative", px: GUTTER, pt: { xs: 0, md: "13vh" }, mt: { xs: -6, md: 0 }, maxWidth: 780, display: "flex", flexDirection: "column", gap: 1.25 }}>
        {line && <Typography data-testid="spot-line" sx={{ fontSize: 13, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "#ffd36e" }}>{nextUp(sel).how === "resume" ? `Continue · ${line}` : line}</Typography>}
        <Typography component="h1" data-testid="spot-title" sx={{ fontWeight: 900, letterSpacing: "-0.035em", lineHeight: 0.95, fontSize: { xs: 34, sm: 46, md: "clamp(52px, 6vw, 104px)" }, textShadow: "0 4px 30px rgba(0,0,0,0.5)" }}>{sel.name}</Typography>
        <Typography sx={{ color: "rgba(255,255,255,0.84)", fontWeight: 600, fontSize: { xs: 14, md: 18 } }}>{infoLine(sel, info)}</Typography>
        {info?.overview && (
          <Typography sx={{ color: "rgba(255,255,255,0.8)", fontSize: { xs: 14, md: 17 }, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", maxWidth: 640 }}>{info.overview}</Typography>
        )}
        <Box sx={{ mt: 1 }}><PlayButtons t={sel} /></Box>
      </Box>
      <Box sx={{ position: { xs: "relative", md: "absolute" }, left: 0, right: 0, bottom: { md: "3vh" }, mt: { xs: 3, md: 0 } }}>
        <Box sx={{ px: GUTTER, mb: 1 }}><Chips items={chips} value={filter} onChange={(k) => setFilter(k as SpotFilter)} testid="spot-filter" /></Box>
        <Box data-row data-testid="spot-strip" sx={{ display: "flex", gap: { xs: 1.25, md: 1.75 }, overflowX: "auto", px: GUTTER, py: 1.5, scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
          {list.slice(0, ROW_MAX * 2).map((t) => (
            <StripItem key={t.id} onSelect={() => setSelId(t.id)} selected={t.id === sel.id}>
              <Card title={t} onClick={() => pickTitle(t)} sub={titleMeta(t)} progress={progressOf(nextUp(t).video)}
                width={{ xs: "42vw", sm: "28vw", md: "clamp(200px, 15vw, 300px)" }} />
            </StripItem>
          ))}
          {list.length > ROW_MAX * 2 && (filter === "movies" || filter === "series" || filter === "anime") && <SeeAllCard count={list.length} onClick={() => go({ name: "browse", cat: filter })} />}
          {!list.length && <Typography color="text.secondary" sx={{ py: 3 }}>Nothing here yet.</Typography>}
        </Box>
      </Box>
    </Box>
  );
}

/** Everything "Because you watched…" offers, in one list (Spotlight's and Library's "For you"). */
function useForYou(titles: Title[]): Title[] {
  const rows = useBecauseYouWatched(titles, 3);
  return useMemo(() => rows.flatMap((r) => r.list), [rows]);
}

// ---- Library ------------------------------------------------------------------------------------

type ListKey = string; // "all" | "movies" | "series" | "anime" | "unsorted" | "continue" | "new" | "notstarted" | "downloaded" | "g:<genre>"

function useGenres(titles: Title[]) {
  const matches = useTmdb((s) => s.matches);
  const info = useTmdb((s) => s.info);
  return useMemo(() => {
    const by = new Map<string, Set<string>>();
    for (const t of titles) {
      const m = matches[t.id];
      const i = m ? info[`${m.type}:${m.id}`] : undefined;
      for (const g of i?.genres || []) {
        if (!by.has(g)) by.set(g, new Set());
        by.get(g)!.add(t.id);
      }
    }
    return [...by.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 10);
  }, [titles, matches, info]);
}

/**
 * Select on hover only once the pointer rests (a quarter second), so moving the mouse across other
 * posters on the way to the details pane doesn't change what's shown.
 */
function useHoverIntent(fn: () => void, ms = 250) {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    onMouseEnter: () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(fn, ms);
    },
    onMouseLeave: () => clearTimeout(timer.current),
  };
}

function StripItem({ onSelect, selected, children }: { onSelect: () => void; selected: boolean; children: ReactNode }) {
  const hover = useHoverIntent(onSelect, 150);
  return <Box onFocus={onSelect} {...hover} data-selected={selected || undefined}>{children}</Box>;
}

function Poster({ t, selected, onSelect }: { t: Title; selected: boolean; onSelect: () => void }) {
  const v = titleVideo(t);
  const own = useVideoPicture(v, false);
  const info = useInfo(t);
  const p = progressOf(nextUp(t).video);
  const done = titleWatched(t);
  const hover = useHoverIntent(onSelect);
  return (
    <ButtonBase data-nav data-testid="lib-poster" aria-label={t.name} aria-pressed={selected} onClick={() => pickTitle(t)} onFocus={onSelect} {...hover}
      sx={{ display: "block", textAlign: "left", borderRadius: 2, "&:hover .pic, &:focus-visible .pic": { boxShadow: "0 0 0 3px #fff, 0 16px 34px rgba(0,0,0,0.6)" } }}>
      <Box className="pic" sx={{ position: "relative", aspectRatio: "2 / 3", borderRadius: 2, overflow: "hidden", bgcolor: "#1d1a27", boxShadow: selected ? "0 0 0 3px #fff" : "none", transition: "box-shadow .15s" }}>
        <Img url={info?.poster ? img(info.poster, "w300") : own} fallback={own} name={t.name} />
        {done && <WatchedBadge />}
        {p !== undefined && <ProgressLine value={p} />}
      </Box>
      <Typography noWrap sx={{ mt: 0.75, fontWeight: 700, fontSize: 14 }}>{t.name}</Typography>
      <Typography noWrap sx={{ fontSize: 12, color: "text.secondary" }}>{t.year || titleMeta(t)}</Typography>
    </ButtonBase>
  );
}

function Details({ t }: { t: Title }) {
  const { url, fallback, info } = usePicture(t, titleVideo(t), false);
  const size = allVideos(t).reduce((s, v) => s + v.file.size, 0);
  const keys = useOffline((s) => s.keys);
  const offline = t.videos.filter((v) => copiesOf(v).some((c) => keys.has(c.file.key))).length;
  const first = t.videos[0]?.file;
  const ext = first?.name.split(".").pop()?.toUpperCase();
  return (
    <Box data-testid="lib-details" sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
      <Box sx={{ position: "relative", aspectRatio: "16 / 9", borderRadius: 2.5, overflow: "hidden", bgcolor: "#1d1a27" }}><Img url={url} fallback={fallback} name={t.name} /></Box>
      <Typography sx={{ fontWeight: 900, fontSize: 26, letterSpacing: "-0.02em", lineHeight: 1.1 }}>{t.name}</Typography>
      <Typography sx={{ color: "text.secondary", fontWeight: 600, fontSize: 14 }}>{infoLine(t, info)}</Typography>
      <PlayButtons t={t} info={false} />
      {info?.overview && <Typography sx={{ fontSize: 14, color: "rgba(255,255,255,0.8)", display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{info.overview}</Typography>}
      <Box component="dl" sx={{ m: 0, display: "grid", gridTemplateColumns: "92px 1fr", gap: "6px 10px", fontSize: 13, "& dt": { color: "text.secondary" }, "& dd": { m: 0, overflowWrap: "anywhere" } }}>
        {t.kind === "show" && <><dt>Episodes</dt><dd>{t.videos.length}{t.seasons.length > 1 ? ` in ${t.seasons.length} seasons` : ""}</dd></>}
        <dt>Size</dt><dd>{size >= 1e9 ? `${(size / 1e9).toFixed(1)} GB` : `${Math.round(size / 1e6)} MB`}{ext ? ` · ${ext}` : ""}</dd>
        {offline > 0 && <><dt>Offline</dt><dd>{offline === t.videos.length ? "Downloaded" : `${offline} of ${t.videos.length} downloaded`}</dd></>}
        <dt>Added</dt><dd>{new Date(t.added).toLocaleDateString()}</dd>
        {t.kind === "movie" && first && <><dt>File</dt><dd>{first.name}</dd></>}
      </Box>
      <Button data-nav onClick={() => openTitle(t)} sx={{ alignSelf: "flex-start" }}>All details</Button>
    </Box>
  );
}

export function LibraryHome({ titles }: { titles: Title[] }) {
  const wide = useWide();
  const keys = useOffline((s) => s.keys);
  const genres = useGenres(titles);
  const cont = useMemo(() => new Set(continueWatching(titles).map((c) => c.title.id)), [titles]);
  const mine = useMyList(titles);
  const forYou = useForYou(titles);
  const shared = useSharedRows(titles);
  const [list, setList] = useState<ListKey>("all");
  const [sort, setSort] = useState<"added" | "az" | "year">("added");
  const lists: { key: ListKey; label: string; n: number }[] = [
    { key: "all", label: "Everything", n: titles.length },
    ...CATS.map((c) => ({ key: c.key as ListKey, label: c.label, n: titles.filter((t) => t.cat === c.key).length })).filter((x) => x.n),
    ...(titles.some((t) => t.cat === "unsorted") ? [{ key: "unsorted", label: "Unsorted", n: titles.filter((t) => t.cat === "unsorted").length }] : []),
    { key: "continue", label: "Continue watching", n: cont.size },
    { key: "mylist", label: "My List", n: mine.length },
    ...(forYou.length ? [{ key: "foryou", label: "For you", n: forYou.length }] : []),
    ...shared.map((r) => ({ key: `share:${r.id}`, label: r.label, n: r.titles.length })),
    { key: "notstarted", label: "Not started", n: titles.filter((t) => !t.lastWatched).length },
    { key: "downloaded", label: "Downloaded", n: downloadedOf(titles, keys).length },
    ...genres.map(([g, ids]) => ({ key: `g:${g}`, label: g, n: ids.size })),
  ];
  const shown = useMemo(() => {
    let l = titles;
    if (list === "continue") l = titles.filter((t) => cont.has(t.id));
    else if (list === "mylist") l = mine;
    else if (list === "foryou") l = forYou;
    else if (list.startsWith("share:")) l = shared.find((r) => `share:${r.id}` === list)?.titles || [];
    else if (list === "notstarted") l = titles.filter((t) => !t.lastWatched);
    else if (list === "downloaded") l = downloadedOf(titles, keys).map((d) => d.title);
    else if (list.startsWith("g:")) l = titles.filter((t) => genres.find(([g]) => `g:${g}` === list)?.[1].has(t.id));
    else if (list !== "all") l = titles.filter((t) => t.cat === list);
    const s = [...l];
    // My List keeps its own order (the last added first) unless sorted otherwise.
    if ((list === "mylist" || list === "foryou") && sort === "added") return s;
    if (sort === "az") s.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "year") s.sort((a, b) => (b.year || 0) - (a.year || 0));
    else s.sort((a, b) => b.added - a.added);
    return s;
  }, [titles, list, sort, cont, keys, genres, mine, forYou, shared]);
  const [selId, setSelId] = useState<string>(titles[0].id);
  const sel = shown.find((t) => t.id === selId) || shown[0];
  const label = lists.find((l) => l.key === list)?.label || "";
  const sortChips = [{ key: "added" as const, label: "Recently added" }, { key: "az" as const, label: "A–Z" }, { key: "year" as const, label: "Year" }];

  const side = (
    <Box component="nav" aria-label="Lists" data-testid="lib-lists" data-nav-right="[data-testid=lib-poster]" sx={{ width: 230, flex: "0 0 auto", display: "flex", flexDirection: "column", gap: 0.25, pr: 1.5, borderRight: "1px solid rgba(255,255,255,0.08)", maxHeight: "calc(100vh - 120px)", overflowY: "auto", position: "sticky", top: 24 }}>
      {lists.map((l, i) => (
        <Box key={l.key}>
          {(i === 1 + lists.filter((x) => CATS.some((c) => c.key === x.key) || x.key === "unsorted").length || (l.key.startsWith("g:") && !lists[i - 1].key.startsWith("g:"))) && <Box sx={{ height: 14 }} />}
          <ButtonBase data-nav data-testid="lib-list" aria-pressed={l.key === list} onClick={() => setList(l.key)}
            sx={{ width: "100%", justifyContent: "flex-start", gap: 1, px: 1.25, py: 0.9, borderRadius: 1.5, fontSize: 14, fontWeight: l.key === list ? 800 : 600,
              bgcolor: l.key === list ? "rgba(255,255,255,0.12)" : "transparent", color: l.key === list ? "#fff" : "rgba(244,242,251,0.8)",
              "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.1)", outline: "2px solid #fff" } }}>
            <Box component="span" sx={{ flex: 1, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.label}</Box>
            <Box component="span" sx={{ color: "text.secondary", fontWeight: 600 }}>{l.n}</Box>
          </ButtonBase>
        </Box>
      ))}
    </Box>
  );

  return (
    <Box data-testid="home-library" sx={{ px: GUTTER, pt: { xs: 2, md: 4 }, pb: 8, display: "flex", gap: 3, alignItems: "flex-start" }}>
      {wide && side}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", mb: 2 }}>
          <Typography variant="h4" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 900 }}>{label}</Typography>
          <Typography color="text.secondary" sx={{ fontWeight: 600 }}>{shown.length}</Typography>
          <Box sx={{ flex: 1 }} />
          <Chips items={sortChips} value={sort} onChange={(k) => setSort(k as "added" | "az" | "year")} testid="lib-sort" />
        </Box>
        {!wide && <Box sx={{ mb: 2 }}><Chips items={lists.map((l) => ({ key: l.key, label: l.label }))} value={list} onChange={setList} testid="lib-chip" /></Box>}
        <TitleGrid items={shown} xs={3} sm={4} min={150} gap={[10, 16]} guess={270} key={`${list}:${sort}`}
          render={(t) => <Poster key={t.id} t={t} selected={wide && t.id === sel?.id} onSelect={() => setSelId(t.id)} />} />
        {!shown.length && <Typography color="text.secondary" sx={{ py: 6 }}>Nothing in this list yet.</Typography>}
      </Box>
      {wide && sel && <Box sx={{ width: 340, flex: "0 0 auto", position: "sticky", top: 24 }}><Details t={sel} /></Box>}
    </Box>
  );
}

// ---- Tonight ------------------------------------------------------------------------------------

function Section({ title, children, testid }: { title: string; children: ReactNode; testid: string }) {
  return (
    <Box data-testid={testid} sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3, bgcolor: "#15131d", display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Typography sx={{ fontWeight: 800, fontSize: 17 }}>{title}</Typography>
      {children}
    </Box>
  );
}

function QueueRow({ t, v, sub }: { t: Title; v: Video; sub: string }) {
  const pic = useVideoPicture(v, false);
  const { url } = usePicture(t, v, false);
  const p = progressOf(v);
  return (
    <ButtonBase data-nav data-testid="tonight-row" onClick={() => playVideo(t, v)} aria-label={`Play ${t.name}`}
      sx={{ width: "100%", justifyContent: "flex-start", gap: 2, p: 1, borderRadius: 2, textAlign: "left", bgcolor: "rgba(255,255,255,0.03)", "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.1)", outline: "2px solid #fff" } }}>
      <Box sx={{ position: "relative", width: { xs: 112, md: 136 }, aspectRatio: "16 / 9", borderRadius: 1.5, overflow: "hidden", flex: "0 0 auto", bgcolor: "#1d1a27" }}>
        <Img url={pic || url} fallback={url} name={t.name} />
        {p !== undefined && <ProgressLine value={p} />}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography noWrap sx={{ fontWeight: 700 }}>{t.name}</Typography>
        <Typography sx={{ fontSize: 13, color: "text.secondary", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{sub}</Typography>
      </Box>
      <Box sx={{ width: 40, height: 40, borderRadius: "50%", bgcolor: "#fff", color: "#000", display: "grid", placeItems: "center", flex: "0 0 auto" }}><PlayArrowRounded /></Box>
    </ButtonBase>
  );
}

export function TonightHome({ titles }: { titles: Title[] }) {
  const wide = useWide();
  const keys = useOffline((s) => s.keys);
  const cont = useMemo(() => continueWatching(titles), [titles]);
  const fresh = useMemo(() => [...titles].sort((a, b) => b.added - a.added).slice(0, 5), [titles]);
  const lead = cont[0]?.title || fresh[0];
  const up = nextUp(lead);
  const pic = useVideoPicture(up.video, true);
  const { url, info } = usePicture(lead, up.video, true);
  const seasons = useMemo(() => titles.filter((t) => t.kind === "show" && t.lastWatched).map((t) => {
    const s = nextUp(t).video.season ?? 1;
    const eps = t.videos.filter((v) => (v.season ?? 1) === s);
    const left = eps.filter((v) => !(v.progress && isFinished(v.progress)));
    const secs = left.reduce((n, v) => n + runtimeOf(v), 0);
    return { t, s, left: left.length, all: eps.length, secs };
  }).filter((x) => x.left > 0 && x.left < x.all).slice(0, 4), [titles]);
  const down = downloadedOf(titles, keys);
  const downSize = down.reduce((n, d) => n + d.videos.reduce((m, v) => m + v.file.size, 0), 0);
  const queue = cont.slice(1, 7);
  // From My List: what hasn't been started yet.
  const listed = useMyList(titles).filter((t) => !t.lastWatched).slice(0, wide ? 4 : 3);
  // From libraries shared with you: what's newest there and not started.
  const sharedNew = useSharedRows(titles).flatMap((r) => [...r.titles].filter((t) => !t.lastWatched).sort((a, b) => b.added - a.added).slice(0, 3).map((t) => ({ t, label: r.label })));
  const because = useBecauseYouWatched(titles, 1)[0];
  const how = cont.length ? (up.how === "resume" ? "Continue" : "Up next") : "Start something new";

  return (
    <Box data-testid="home-tonight" sx={{ px: GUTTER, pt: { xs: 2, md: 4 }, pb: 8 }}>
      <Typography sx={{ color: "text.secondary", fontWeight: 600, mb: 2 }} data-testid="tonight-hello">
        {new Date().getHours() < 12 ? "Good morning." : new Date().getHours() < 18 ? "Good afternoon." : "Good evening."}
        {cont.length ? ` ${cont.length} thing${cont.length === 1 ? "" : "s"} to finish.` : " Nothing in progress: here's something new."}
      </Typography>
      <Box sx={{ display: "flex", gap: 3, alignItems: "flex-start", flexDirection: wide ? "row" : "column" }}>
        <Box sx={{ flex: 1, minWidth: 0, width: "100%", display: "flex", flexDirection: "column", gap: 3 }}>
          <Box data-testid="tonight-up" sx={{ position: "relative", height: { xs: "56vw", md: "min(46vh, 440px)" }, minHeight: 240, borderRadius: 4, overflow: "hidden", bgcolor: "#1d1a27" }}>
            <Img url={url || pic} fallback={pic} name={lead.name} big />
            <Box sx={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, rgba(11,10,16,0.9), rgba(11,10,16,0.15) 70%), linear-gradient(0deg, rgba(11,10,16,0.7), transparent 50%)" }} />
            <Box sx={{ position: "absolute", left: { xs: 16, md: 36 }, bottom: { xs: 16, md: 32 }, right: 16, display: "flex", flexDirection: "column", gap: 1 }}>
              <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase", color: "#6ff2d6" }}>{how}</Typography>
              <Typography sx={{ fontWeight: 900, fontSize: { xs: 28, md: 46 }, letterSpacing: "-0.03em", lineHeight: 1 }}>{lead.name}</Typography>
              <Typography sx={{ fontWeight: 600, color: "rgba(255,255,255,0.85)", fontSize: { xs: 13, md: 16 } }}>
                {lead.kind === "show" ? `${episodeLabel(up.video)} · ${up.video.name}${up.how === "resume" ? ` · ${timeLeft(up.video)}` : ""}` : up.how === "resume" ? timeLeft(up.video) : infoLine(lead, info)}
              </Typography>
              <Box sx={{ mt: 1 }}><PlayButtons t={lead} info /></Box>
            </Box>
          </Box>
          {queue.length > 0 && (
            <Section title="Pick up where you left off" testid="tonight-queue">
              {queue.map(({ title, up: u }) => (
                <QueueRow key={title.id} t={title} v={u.video} sub={title.kind === "show" ? `${u.how === "next" ? "Next: " : ""}${episodeLabel(u.video)} · ${u.video.name}` : timeLeft(u.video)} />
              ))}
            </Section>
          )}
        </Box>
        <Box sx={{ width: wide ? 380 : "100%", flex: "0 0 auto", display: "flex", flexDirection: "column", gap: 2 }}>
          {seasons.length > 0 && (
            <Section title="Finish a season" testid="tonight-seasons">
              {seasons.map((x) => (
                <QueueRow key={x.t.id} t={x.t} v={nextUp(x.t).video} sub={`Season ${x.s} · ${x.left} episode${x.left === 1 ? "" : "s"} left${x.secs ? ` · ${fmtDuration(x.secs)}` : ""}`} />
              ))}
            </Section>
          )}
          {listed.length > 0 && (
            <Section title="From My List" testid="tonight-mylist">
              {listed.map((t) => (
                <QueueRow key={t.id} t={t} v={nextUp(t).video} sub={titleMeta(t)} />
              ))}
            </Section>
          )}
          {sharedNew.length > 0 && (
            <Section title="Shared with you" testid="tonight-shared">
              {sharedNew.slice(0, wide ? 4 : 3).map(({ t, label }) => (
                <QueueRow key={t.id} t={t} v={nextUp(t).video} sub={`${label} · ${titleMeta(t)}`} />
              ))}
            </Section>
          )}
          {because && (
            <Section title={`Because you watched ${because.seed.name}`} testid="tonight-because">
              {because.list.slice(0, 3).map((t) => (
                <QueueRow key={t.id} t={t} v={nextUp(t).video} sub={titleMeta(t)} />
              ))}
            </Section>
          )}
          <Section title="New in your library" testid="tonight-new">
            {fresh.map((t) => (
              <Box key={t.id} sx={{ width: "100%" }}>
                <Card title={t} onClick={() => pickTitle(t)} sub={`Added ${new Date(t.added).toLocaleDateString()} · ${titleMeta(t)}`} width="100%" />
              </Box>
            )).slice(0, wide ? 3 : 2)}
          </Section>
          {down.length > 0 && (
            <Section title="Ready offline" testid="tonight-offline">
              <Typography sx={{ fontSize: 14, color: "rgba(255,255,255,0.75)" }}>
                {down.reduce((n, d) => n + d.videos.length, 0)} video{down.reduce((n, d) => n + d.videos.length, 0) === 1 ? "" : "s"} on this device · {(downSize / 1e9).toFixed(1)} GB
              </Typography>
              <Button data-nav onClick={() => go({ name: "downloads" })} sx={{ alignSelf: "flex-start" }}>Open Downloads</Button>
            </Section>
          )}
        </Box>
      </Box>
    </Box>
  );
}

// ---- Settings → Appearance -----------------------------------------------------------------------

const OPTIONS: { key: Layout; name: string; text: string; sketch: ReactNode }[] = [
  { key: "classic", name: "Classic", text: "A big banner, then rows: continue watching, recently added, movies, shows.",
    sketch: <><Box sx={{ height: "42%", bgcolor: "#5b4b8a", borderRadius: 0.5 }} />{[0, 1].map((i) => <Box key={i} sx={{ display: "flex", gap: 0.5, mt: 0.75 }}>{[0, 1, 2, 3].map((j) => <Box key={j} sx={{ flex: 1, height: 12, bgcolor: "rgba(255,255,255,0.25)", borderRadius: 0.5 }} />)}</Box>)}</> },
  { key: "spotlight", name: "Spotlight", text: "One title fills the screen; a strip of your library along the bottom changes it.",
    sketch: <><Box sx={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, #ff9b5e, #ea4d78 55%, #2a1846)" }} /><Box sx={{ position: "absolute", left: 8, top: 14, width: "45%", height: 8, bgcolor: "#fff", borderRadius: 0.5 }} /><Box sx={{ position: "absolute", left: 8, right: 8, bottom: 8, display: "flex", gap: 0.5 }}>{[0, 1, 2, 3].map((j) => <Box key={j} sx={{ flex: 1, height: 14, bgcolor: j === 0 ? "#fff" : "rgba(255,255,255,0.4)", borderRadius: 0.5 }} />)}</Box></> },
  { key: "library", name: "Library", text: "Lists and genres on the side, a poster grid, and details of the selected title.",
    sketch: <Box sx={{ display: "flex", gap: 0.75, height: "100%" }}><Box sx={{ width: "18%", display: "flex", flexDirection: "column", gap: 0.5 }}>{[0, 1, 2, 3, 4].map((j) => <Box key={j} sx={{ height: 5, bgcolor: "rgba(255,255,255,0.3)", borderRadius: 0.5 }} />)}</Box><Box sx={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 0.5 }}>{[...Array(8)].map((_, j) => <Box key={j} sx={{ bgcolor: j === 0 ? "#fff" : "rgba(255,255,255,0.25)", borderRadius: 0.5 }} />)}</Box><Box sx={{ width: "24%", bgcolor: "rgba(255,255,255,0.15)", borderRadius: 0.5 }} /></Box> },
  { key: "tonight", name: "Tonight", text: "What to watch next first: up next, your queue, seasons to finish, new arrivals.",
    sketch: <Box sx={{ display: "flex", gap: 0.75, height: "100%" }}><Box sx={{ flex: 1, display: "flex", flexDirection: "column", gap: 0.5 }}><Box sx={{ height: "55%", background: "linear-gradient(160deg, #103045, #1fd1b2)", borderRadius: 0.5 }} />{[0, 1].map((j) => <Box key={j} sx={{ height: 9, bgcolor: "rgba(255,255,255,0.25)", borderRadius: 0.5 }} />)}</Box><Box sx={{ width: "32%", display: "flex", flexDirection: "column", gap: 0.5 }}>{[0, 1, 2].map((j) => <Box key={j} sx={{ flex: 1, bgcolor: "rgba(255,255,255,0.15)", borderRadius: 0.5 }} />)}</Box></Box> },
];

export function AppearanceCard() {
  const layout = useLayout((s) => s.layout);
  return (
    <Box data-testid="appearance-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Appearance</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>How Home looks on this device.</Typography>
      <Box sx={{ mt: 2, display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(4, minmax(0, 1fr))" }, gap: 1.5 }}>
        {OPTIONS.map((o) => {
          const on = o.key === layout;
          return (
            <ButtonBase key={o.key} data-nav data-testid={`layout-${o.key}`} aria-pressed={on} onClick={() => setLayout(o.key)}
              sx={{ display: "flex", flexDirection: "column", alignItems: "stretch", textAlign: "left", gap: 1, p: 1.25, borderRadius: 2.5,
                border: "2px solid", borderColor: on ? "transparent" : "rgba(255,255,255,0.12)", background: on ? ACCENT : "rgba(255,255,255,0.03)",
                "&:hover, &:focus-visible": { outline: "3px solid #fff", outlineOffset: 2 } }}>
              <Box sx={{ position: "relative", aspectRatio: "16 / 10", borderRadius: 1.5, overflow: "hidden", bgcolor: "#0b0a10", p: 1 }}>{o.sketch}</Box>
              <Typography sx={{ fontWeight: 800 }}>{o.name}</Typography>
              <Typography variant="body2" sx={{ opacity: 0.8, lineHeight: 1.35 }}>{o.text}</Typography>
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
