/**
 * New & coming up: the latest and next episode of each of your shows (from TMDB), on a page of its
 * own, as a row on Home, and as a line on a show's page.
 */
import { Box, Button, Typography } from "@mui/material";
import { useEffect, useMemo } from "react";
import { useTitles } from "./data";
import type { Title } from "./model";
import { go } from "./nav";
import { openTitle } from "./Peek";
import { playVideo } from "./screens";
import { refreshAiring, useInfo, useTmdb } from "./tmdb";
import { Card, GUTTER, Row } from "./ui";
import { gapsText, missingEpisodes, seasonsText } from "./missingEpisodes";
import { useKid } from "./kids";
import { type AirEntry, airLabel, localToday, upcoming } from "./airing";

/** Shows with episodes missing from a season that's in the library, by name. */
function useMissing(titles: Title[]) {
  const matches = useTmdb((s) => s.matches);
  const infos = useTmdb((s) => s.info);
  const on = useTmdb((s) => s.status !== "off" && s.status !== "badkey");
  const kid = useKid();
  return useMemo(() => {
    if (!on || kid) return [];
    const today = localToday();
    return titles.flatMap((t) => {
      const m = matches[t.id];
      const info = t.kind === "show" && m?.type === "tv" ? infos[`tv:${m.id}`] : undefined;
      const sub = info ? gapsText(missingEpisodes(t, info, today), 2) : "";
      return sub ? [{ title: t, sub }] : [];
    }).sort((a, b) => a.title.name.localeCompare(b.title.name));
  }, [titles, matches, infos, on, kid]);
}

export function useUpcoming(titles: Title[]) {
  const matches = useTmdb((s) => s.matches);
  const infos = useTmdb((s) => s.info);
  const on = useTmdb((s) => s.status !== "off" && s.status !== "badkey");
  return useMemo(() => {
    if (!on) return { out: [], soon: [], returning: [] };
    const shows = titles.flatMap((t) => {
      const m = matches[t.id];
      const info = t.kind === "show" && m?.type === "tv" ? infos[`tv:${m.id}`] : undefined;
      return info ? [{ title: t, status: info.status, last: info.last, next: info.next }] : [];
    });
    return upcoming(shows, localToday());
  }, [titles, matches, infos, on]);
}

const outSub = (x: AirEntry) =>
  [airLabel(x.air), x.when, x.have ? "In your library" : x.missing ? "Not in your library yet" : "New episode"].join(" · ");
const soonSub = (x: AirEntry) => `${airLabel(x.air)} · ${x.when}`;
/** Out and in the library: play it; otherwise the show. */
const openEntry = (x: AirEntry) => (x.have ? playVideo(x.title, x.have) : openTitle(x.title));

export function UpcomingPage() {
  const titles = useTitles();
  const on = useTmdb((s) => s.status !== "off" && s.status !== "badkey");
  const { out, soon, returning } = useUpcoming(titles);
  const missing = useMissing(titles);
  // Air dates change: shows still being made are looked up again when they're due.
  useEffect(() => {
    refreshAiring(titles);
  }, []);
  const grid = { display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))", md: "repeat(auto-fill, minmax(260px, 1fr))" }, gap: { xs: 1.5, md: 2.5 }, mb: 4 };
  const anyShows = titles.some((t) => t.kind === "show");
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }} data-testid="upcoming-page">
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: 1 }}>New & coming up</Typography>
      <Typography sx={{ color: "text.secondary", mb: 3 }}>The latest and the next episode of each of your shows, from TMDB.</Typography>
      {!on ? (
        <Box data-testid="upcoming-empty">
          <Typography color="text.secondary" sx={{ mb: 2 }}>Episode dates come from TMDB: turn on movie & show info in Settings to see them.</Typography>
          <Button data-nav data-nav-autofocus variant="contained" onClick={() => go({ name: "settings", focus: "tmdb" })}>Open Settings</Button>
        </Box>
      ) : !out.length && !soon.length && !returning.length && !missing.length ? (
        <Typography color="text.secondary" data-testid="upcoming-empty">
          {anyShows ? "Nothing new or coming up for your shows right now." : "Add a show and its new episodes show up here."}
        </Typography>
      ) : (
        <>
          {out.length > 0 && (
            <Box data-testid="upcoming-out">
              <Typography variant="h6" sx={{ mb: 1.5 }}>Out now</Typography>
              <Box sx={grid}>
                {out.map((x, i) => (
                  <Card key={x.title.id} title={x.title} video={x.have} width="100%" autofocus={i === 0} label={x.title.name} sub={outSub(x)} onClick={() => openEntry(x)} />
                ))}
              </Box>
            </Box>
          )}
          {soon.length > 0 && (
            <Box data-testid="upcoming-soon">
              <Typography variant="h6" sx={{ mb: 1.5 }}>Coming up</Typography>
              <Box sx={grid}>
                {soon.map((x, i) => (
                  <Card key={x.title.id} title={x.title} width="100%" autofocus={!out.length && i === 0} label={x.title.name} sub={soonSub(x)} onClick={() => openTitle(x.title)} />
                ))}
              </Box>
            </Box>
          )}
          {returning.length > 0 && (
            <Box data-testid="upcoming-returning">
              <Typography variant="h6" sx={{ mb: 0.5 }}>Coming back</Typography>
              <Typography sx={{ color: "text.secondary", mb: 1.5, fontSize: 14 }}>Another season is planned; no date yet.</Typography>
              <Box sx={grid}>
                {returning.map((t, i) => (
                  <Card key={t.id} title={t} width="100%" autofocus={!out.length && !soon.length && i === 0} label={t.name} sub="Date not announced" onClick={() => openTitle(t)} />
                ))}
              </Box>
            </Box>
          )}
          {missing.length > 0 && (
            <Box data-testid="upcoming-missing">
              <Typography variant="h6" sx={{ mb: 0.5 }}>Missing episodes</Typography>
              <Typography sx={{ color: "text.secondary", mb: 1.5, fontSize: 14 }}>Already out, but not in your library.</Typography>
              <Box sx={grid}>
                {missing.map((x, i) => (
                  <Card key={x.title.id} title={x.title} width="100%" autofocus={!out.length && !soon.length && !returning.length && i === 0} label={x.title.name} sub={x.sub} onClick={() => openTitle(x.title)} />
                ))}
              </Box>
            </Box>
          )}
        </>
      )}
    </Box>
  );
}

/** Home: out this week and coming in the next two weeks. */
export function UpcomingRow({ titles }: { titles: Title[] }) {
  const { out, soon } = useUpcoming(titles);
  const items = [...out.filter((x) => x.days >= -7).map((x) => ({ x, sub: outSub(x) })), ...soon.filter((x) => x.days <= 14).map((x) => ({ x, sub: soonSub(x) }))];
  if (!items.length) return null;
  return (
    <Row title="New & coming up" testid="row-upcoming">
      {items.map(({ x, sub }) => (
        <Card key={`${x.title.id}:${x.air.s}:${x.air.e}`} title={x.title} video={x.have} label={x.title.name} sub={sub} onClick={() => (x.days <= 0 ? openEntry(x) : openTitle(x.title))} />
      ))}
      <Box sx={{ flexShrink: 0, display: "grid", alignItems: "center" }}>
        <Button data-nav data-testid="upcoming-all" onClick={() => go({ name: "upcoming" })} sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.08)", px: 2.5, py: 1.5 }}>See all</Button>
      </Box>
    </Row>
  );
}

/** A show's page: when its next episode comes, or that it has ended. */
export function AiringLine({ title }: { title: Title }) {
  const info = useInfo(title);
  if (!info || info.type !== "tv") return null;
  const today = localToday();
  const { soon, out } = upcoming([{ title, status: info.status, last: info.last, next: info.next }], today);
  let text = "";
  if (soon[0]) text = `Next episode: ${airLabel(soon[0].air)}${soon[0].air.name && !/^Episode \d+$/.test(soon[0].air.name) ? ` “${soon[0].air.name}”` : ""} · ${soon[0].when}`;
  else if (out[0] && out[0].days >= -7) text = `New episode ${airLabel(out[0].air)} · ${out[0].when}${out[0].missing ? " · not in your library yet" : ""}`;
  else if (info.status === "Ended" || info.status === "Canceled") text = info.status === "Ended" ? "This show has ended." : "This show was cancelled.";
  else if (info.status === "Returning Series") text = "Another season is planned; no date yet.";
  if (!text) return null;
  return <Typography data-testid="airing-line" sx={{ mb: 2, color: "#ffd479", fontWeight: 600 }}>{text}</Typography>;
}

/** A show's page: which episodes that are out aren't in the library. */
export function MissingLine({ title }: { title: Title }) {
  const info = useInfo(title);
  const kid = useKid();
  if (kid || info?.type !== "tv") return null;
  const m = missingEpisodes(title, info, localToday());
  const text = [gapsText(m), seasonsText(m)].filter(Boolean).join(" · ");
  if (!text) return null;
  return <Typography data-testid="missing-line" sx={{ mb: 2, color: "text.secondary" }}>{text}</Typography>;
}
