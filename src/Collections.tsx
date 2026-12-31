/**
 * Film collections from TMDB ("The Dark Knight Collection"): a row on a movie's page with every
 * part in release order (what's in your library opens it, the rest show their gist), a page per
 * collection, a page listing your collections, and a row on Home.
 */
import { CheckCircleRounded } from "@mui/icons-material";
import { TextShapes } from "./Shapes";
import { Box, ButtonBase, CircularProgress, Typography } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTitles } from "./data";
import { titleWatched, type Title } from "./model";
import { go } from "./nav";
import { openTitle, peekCredit } from "./Peek";
import { type CollectionInfo, type Info, img, loadCollection, useInfo, useTmdb } from "./tmdb";
import { Card, GUTTER, Row } from "./ui";
import { localToday } from "./airing";

/** Library movies by their TMDB id. */
function useMoviesByTmdb(): Map<number, Title> {
  const titles = useTitles();
  const matches = useTmdb((s) => s.matches);
  return useMemo(() => {
    const m = new Map<number, Title>();
    for (const t of titles) {
      const x = matches[t.id];
      if (x?.type === "movie" && t.cat !== "unsorted") m.set(x.id, t);
    }
    return m;
  }, [titles, matches]);
}

/** Collections your movies belong to (from info already loaded), most of them in your library first. */
export function useMyCollections(): { c: NonNullable<Info["collection"]>; titles: Title[] }[] {
  const byId = useMoviesByTmdb();
  const infos = useTmdb((s) => s.info);
  const on = useTmdb((s) => s.status !== "off" && s.status !== "badkey");
  return useMemo(() => {
    if (!on) return [];
    const groups = new Map<number, { c: NonNullable<Info["collection"]>; titles: Title[] }>();
    for (const [id, t] of byId) {
      const c = infos[`movie:${id}`]?.collection;
      if (!c) continue;
      const g = groups.get(c.id) || { c, titles: [] };
      g.titles.push(t);
      groups.set(c.id, g);
    }
    return [...groups.values()].sort((a, b) => b.titles.length - a.titles.length || a.c.name.localeCompare(b.c.name));
  }, [byId, infos, on]);
}

function useCollection(id: number | undefined) {
  const [c, setC] = useState<CollectionInfo | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setC(null);
    setError("");
    if (!id) return;
    let live = true;
    loadCollection(id).then((x) => live && setC(x), (e) => live && setError(navigator.onLine === false ? "You're offline." : String(e?.message || e)));
    return () => {
      live = false;
    };
  }, [id]);
  return { c, error };
}

/** One film of a collection: in your library (opens it) or not (its gist). */
function PartTile({ part, c, mine, here, autofocus }: { part: CollectionInfo["parts"][number]; c: CollectionInfo; mine?: Title; here?: boolean; autofocus?: boolean }) {
  const url = img(part.poster, "w185");
  const soon = part.date && part.date > localToday();
  const sub = here ? "You're here" : mine ? "In your library" : soon ? `Coming ${part.year || ""}`.trim() : part.year ? String(part.year) : "";
  return (
    <ButtonBase data-nav data-nav-autofocus={autofocus || undefined} data-testid="collection-part" data-mine={mine ? "1" : "0"} aria-label={part.title} focusRipple={false}
      onClick={() => (here ? undefined : mine ? openTitle(mine) : peekCredit({ ...part, role: c.name }))}
      sx={{ display: "block", width: { xs: 118, md: 150 }, flexShrink: 0, minWidth: 0, textAlign: "left", borderRadius: 2, outline: "none",
        "&:focus-visible": { boxShadow: "0 0 0 3px #fff" } }}>
      <Box sx={{ position: "relative", aspectRatio: "2 / 3", borderRadius: 2, overflow: "hidden", bgcolor: "#1d1a27", display: "grid", placeItems: "center", p: url ? 0 : 1,
        outline: here ? "2px solid rgba(255,255,255,0.7)" : "none", outlineOffset: -2 }}>
        {url ? <Box component="img" src={url} alt="" loading="lazy" sx={{ width: "100%", height: "100%", objectFit: "cover", opacity: mine ? 1 : 0.62 }} />
          : <Typography sx={{ fontWeight: 700, textAlign: "center", fontSize: 14 }}>{part.title}</Typography>}
        {mine && <CheckCircleRounded sx={{ position: "absolute", top: 6, right: 6, fontSize: 22, color: "#fff", filter: "drop-shadow(0 1px 3px rgba(0,0,0,0.7))" }} />}
      </Box>
      <Typography noWrap sx={{ mt: 0.75, fontWeight: 700, fontSize: 13.5 }}>{part.title}</Typography>
      <Typography noWrap sx={{ fontSize: 12, color: mine ? "#9fe0b0" : "text.secondary" }}>{sub}</Typography>
    </ButtonBase>
  );
}

const countLine = (c: CollectionInfo, have: number) => `${have} of ${c.parts.length} in your library`;

/** On a movie's page: the rest of its collection. */
export function CollectionRow({ title }: { title: Title }) {
  const info = useInfo(title);
  const byId = useMoviesByTmdb();
  const { c } = useCollection(info?.type === "movie" ? info.collection?.id : undefined);
  if (!c || c.parts.length < 2) return null;
  const have = c.parts.filter((p) => byId.has(p.id)).length;
  return (
    <Box sx={{ mt: 4 }} data-testid="collection-row" data-row>
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 1.5, flexWrap: "wrap", mb: 1 }}>
        <ButtonBase data-nav data-testid="collection-open" onClick={() => go({ name: "collection", id: c.id, label: c.name })}
          sx={{ borderRadius: 1, px: 0.5, mx: -0.5, "&:focus-visible": { boxShadow: "0 0 0 2px #fff" } }}>
          <Typography variant="h6">{c.name}</Typography>
        </ButtonBase>
        <Typography data-testid="collection-count" sx={{ color: "text.secondary", fontSize: 14 }}>{countLine(c, have)}</Typography>
      </Box>
      <Box sx={{ display: "flex", gap: 1.5, overflowX: "auto", py: 1, px: 0.5, mx: -0.5, scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
        {c.parts.map((p) => <PartTile key={p.id} part={p} c={c} mine={byId.get(p.id)} here={byId.get(p.id)?.id === title.id} />)}
      </Box>
    </Box>
  );
}

/** A collection's own page. */
export function CollectionPage({ id, label }: { id: number; label: string }) {
  const byId = useMoviesByTmdb();
  const { c, error } = useCollection(id);
  const have = c ? c.parts.filter((p) => byId.has(p.id)).length : 0;
  const back = img(c?.backdrop, "w1280");
  return (
    <Box sx={{ pb: 10 }} data-testid="collection-page">
      <Box sx={{ position: "relative", minHeight: { xs: 200, md: 320 }, display: "flex", alignItems: "flex-end", px: GUTTER, pt: { xs: 6, md: 10 }, pb: 3,
        background: back ? `linear-gradient(180deg, rgba(11,10,16,0.2), #0b0a10 96%), url(${back}) center / cover` : undefined }}>
        <Box sx={{ maxWidth: 900, minWidth: 0 }}>
          <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 46 } }} data-testid="collection-name">{c?.name || label}</Typography>
          {c && <Typography sx={{ mt: 1, color: "text.secondary" }}>{countLine(c, have)}</Typography>}
          {c?.overview && <Typography sx={{ mt: 1.5, fontSize: { xs: 15, md: 17 }, lineHeight: 1.55, color: "rgba(255,255,255,0.85)" }}>{c.overview}</Typography>}
          {!c && !error && <TextShapes lines={2} label="Loading this collection" />}
          {error && <Typography color="warning.main" sx={{ mt: 2 }}>Couldn't load this collection: {error}</Typography>}
        </Box>
      </Box>
      {c && (
        <Box sx={{ px: GUTTER, display: "flex", flexWrap: "wrap", gap: { xs: 1.5, md: 2.5 } }}>
          {c.parts.map((p, i) => <PartTile key={p.id} part={p} c={c} mine={byId.get(p.id)} autofocus={i === 0} />)}
        </Box>
      )}
    </Box>
  );
}

/** Every collection your movies are part of. */
export function CollectionsPage() {
  const mine = useMyCollections();
  const on = useTmdb((s) => s.status !== "off" && s.status !== "badkey");
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }} data-testid="collections-page">
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: 1 }}>Collections</Typography>
      <Typography sx={{ color: "text.secondary", mb: 3 }}>Film series your movies belong to, from TMDB.</Typography>
      {!on ? (
        <Typography color="text.secondary" data-testid="collections-empty">Collections come from TMDB: turn on movie & show info in Settings to see them.</Typography>
      ) : mine.length ? (
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))", md: "repeat(auto-fill, minmax(260px, 1fr))" }, gap: { xs: 1.5, md: 2.5 } }}>
          {mine.map(({ c, titles }, i) => <CollectionCard key={c.id} c={c} titles={titles} width="100%" autofocus={i === 0} />)}
        </Box>
      ) : (
        <Typography color="text.secondary" data-testid="collections-empty">None yet: when you add a film that's part of a series (Batman Begins, say), its collection shows up here.</Typography>
      )}
    </Box>
  );
}

function CollectionCard({ c, titles, width, autofocus }: { c: NonNullable<Info["collection"]>; titles: Title[]; width?: string; autofocus?: boolean }) {
  return (
    <Box data-testid="collection-card" data-name={c.name} sx={{ display: width ? "block" : "contents", minWidth: 0 }}>
      <Card title={titles[0]} width={width} autofocus={autofocus} label={c.name} sub={`${titles.length} in your library`} watched={titles.every(titleWatched)}
        onClick={() => go({ name: "collection", id: c.id, label: c.name })} />
    </Box>
  );
}

/** Home: collections you have two or more films of. */
export function CollectionsRow() {
  const mine = useMyCollections().filter((g) => g.titles.length >= 2);
  if (!mine.length) return null;
  return (
    <Row title="Collections" testid="row-collections">
      {mine.map(({ c, titles }) => <CollectionCard key={c.id} c={c} titles={titles} />)}
    </Row>
  );
}
