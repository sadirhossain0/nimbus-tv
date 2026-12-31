/** Your year: how long you watched, month by month, and what you watched most. Per profile. */
import { InsightsRounded } from "@mui/icons-material";
import { Box, Button, Typography } from "@mui/material";
import { useMemo, useState } from "react";
import { useTitles } from "./data";
import type { Title } from "./model";
import { keyOf, listHash } from "./mylist";
import { go } from "./nav";
import { openTitle } from "./Peek";
import { useProfiles } from "./profiles";
import { Card, GUTTER, TitleArt } from "./ui";
import { readTime } from "./watchTime";
import { barLabel, dayLabel, howLong, summarize, yearsOf } from "./yearStats";

const TOP = 10;
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const months = Array.from({ length: 12 }, (_, i) => {
  const d = new Date(2026, i, 1);
  return { short: d.toLocaleDateString([], { month: "short" }), one: d.toLocaleDateString([], { month: "narrow" }), long: d.toLocaleDateString([], { month: "long" }) };
});

function useLog() {
  const profile = useProfiles((s) => s.active);
  return useMemo(() => readTime(profile), [profile]);
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Box data-testid="year-stat" sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider", minWidth: 0 }}>
      <Typography color="text.secondary" sx={{ fontSize: 14 }}>{label}</Typography>
      <Typography sx={{ fontSize: { xs: 22, md: 28 }, fontWeight: 700, lineHeight: 1.25 }}>{value}</Typography>
      {sub && <Typography color="text.secondary" sx={{ fontSize: 14 }}>{sub}</Typography>}
    </Box>
  );
}

/** A part to read: a remote can stop on it, so the page scrolls there. */
const stop = { borderRadius: 3, outlineOffset: 8, "&:focus-visible": { outline: "2px solid rgba(255,255,255,0.5)" } };

/** Time per month, each bar with its number above it (a remote can't hover). */
function Months({ secs }: { secs: number[] }) {
  const max = Math.max(...secs);
  return (
    <Box component="ul" data-testid="year-months" sx={{ display: "grid", gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gap: { xs: 0.5, md: 1.5 }, m: 0, p: 0, listStyle: "none", maxWidth: 1100 }}>
      {secs.map((s, i) => (
        <Box component="li" key={i} aria-label={`${months[i].long}: ${s ? howLong(s) : "nothing"}`} title={`${months[i].long}: ${s ? howLong(s) : "nothing"}`} sx={{ textAlign: "center" }}>
          <Box aria-hidden sx={{ height: { xs: 130, md: 180 }, display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.2)" }}>
            {s > 0 && <Typography sx={{ fontSize: { xs: 10.5, md: 14 }, color: "text.secondary", whiteSpace: "nowrap", mb: 0.5 }}>{barLabel(s)}</Typography>}
            {s > 0 && <Box sx={{ width: "100%", maxWidth: 36, height: `${Math.max(2, (s / max) * 82)}%`, bgcolor: "primary.main", borderRadius: "4px 4px 0 0" }} />}
          </Box>
          <Typography aria-hidden sx={{ mt: 0.75, fontSize: { xs: 12, md: 14 }, color: "text.secondary" }}>
            <Box component="span" sx={{ display: { xs: "none", md: "inline" } }}>{months[i].short}</Box>
            <Box component="span" sx={{ display: { md: "none" } }}>{months[i].one}</Box>
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

export function YourYearPage() {
  const log = useLog();
  const titles = useTitles();
  const years = useMemo(() => yearsOf(log), [log]);
  const [pick, setPick] = useState<number | null>(null);
  const y = useMemo(() => summarize(log, pick ?? years[0]), [log, pick, years]);
  const byId = useMemo(() => new Map<string, Title>(titles.map((t) => [listHash(keyOf(t)), t])), [titles]);
  const h3 = { fontSize: { xs: 30, md: 44 }, mb: 1 };
  if (!y) {
    return (
      <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }} data-testid="year-page">
        <Typography variant="h3" sx={h3}>Your year</Typography>
        <Typography color="text.secondary" data-testid="year-empty" sx={{ mb: 3 }}>Nothing counted yet. Watch something, and how long you watched shows up here.</Typography>
        <Button data-nav data-nav-autofocus variant="contained" onClick={() => go({ name: "home" })}>Find something to watch</Button>
      </Box>
    );
  }
  const top = y.top.slice(0, TOP);
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }} data-testid="year-page">
      <Typography variant="h3" sx={h3}>Your {y.year}</Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }} data-testid="year-since">
        {y.since ? `Counted on this device since ${dayLabel(y.year, y.since)}.` : "Counted on this device."}
      </Typography>
      {years.length > 1 && (
        <Box sx={{ display: "flex", gap: 1, mb: 3, flexWrap: "wrap" }}>
          {years.map((n) => (
            <Button key={n} data-nav data-nav-autofocus={n === y.year || undefined} data-testid="year-pick" aria-pressed={n === y.year} variant={n === y.year ? "contained" : "outlined"} onClick={() => setPick(n)}>{n}</Button>
          ))}
        </Box>
      )}
      <Box data-nav data-nav-autofocus={years.length < 2 || undefined} tabIndex={0} role="group" aria-label={`Your ${y.year} in numbers`} data-testid="year-stats"
        sx={{ ...stop, display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(auto-fill, minmax(max(150px, calc(25% - 20px)), 1fr))" }, gap: { xs: 1.5, md: 2.5 }, mb: 5 }}>
        <Stat label="Time watched" value={howLong(y.secs)} sub={[y.movies ? many(y.movies, "movie") : "", y.shows ? many(y.shows, "show") : ""].filter(Boolean).join(", ")} />
        <Stat label="Days you watched" value={String(y.days)} />
        <Stat label="Most in a day" value={howLong(y.best.secs)} sub={dayLabel(y.year, y.best.day)} />
        {y.binge && <Stat label="Longest binge" value={many(y.binge.episodes, "episode")} sub={`${byId.get(y.binge.id)?.name || y.binge.name}, ${howLong(y.binge.secs)}`} />}
      </Box>
      <Box data-nav tabIndex={0} role="group" aria-label="Month by month" data-testid="year-by-month" sx={stop}>
        <Typography variant="h6" sx={{ mb: 1.5 }}>Month by month</Typography>
        <Months secs={y.months} />
      </Box>
      {top.length > 0 && (
        <Box data-testid="year-top" sx={{ mt: 5 }}>
          <Typography variant="h6" sx={{ mb: 1.5 }}>Most watched</Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))", md: "repeat(auto-fill, minmax(260px, 1fr))" }, gap: { xs: 1.5, md: 2.5 } }}>
            {top.map((t) => {
              const title = byId.get(t.id);
              return title ? (
                <Card key={t.id} title={title} width="100%" label={title.name} sub={howLong(t.s)} onClick={() => openTitle(title)} />
              ) : (
                <Box key={t.id} data-testid="year-gone" sx={{ minWidth: 0 }}>
                  <Box sx={{ position: "relative", aspectRatio: "16 / 9", borderRadius: 2, overflow: "hidden", opacity: 0.7 }}><TitleArt name={t.n} /></Box>
                  <Typography color="text.secondary" sx={{ mt: 0.75, fontSize: 14 }}>{howLong(t.s)}, no longer in your library</Typography>
                </Box>
              );
            })}
          </Box>
        </Box>
      )}
    </Box>
  );
}

/** Settings → Watching: how long you watched this year, and the page with the rest. */
export function YourYearCard() {
  const log = useLog();
  const y = useMemo(() => summarize(log, yearsOf(log)[0]), [log]);
  return (
    <Box data-testid="year-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Your year</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        {y ? `${howLong(y.secs)} watched in ${y.year} on this device. See it by month, and what you watched most.` : "How long you watch, by month, and what you watch most. Nothing counted yet."}
      </Typography>
      <Button data-nav data-testid="year-open" variant="outlined" startIcon={<InsightsRounded />} sx={{ mt: 2 }} onClick={() => go({ name: "year" })}>Open your year</Button>
    </Box>
  );
}
