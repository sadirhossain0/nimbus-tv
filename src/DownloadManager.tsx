// Downloads page: space used, the limits, and what's downloading, waiting or failed.
import { DeleteOutlineRounded, PauseRounded, PlayArrowRounded, ReplayRounded } from "@mui/icons-material";
import { Box, Button, Chip, IconButton, LinearProgress, Typography } from "@mui/material";
import { useOffline } from "@core/offline";
import { useMemo } from "react";
import { useTitles } from "./data";
import { fmtGB, GB } from "./downloadRules";
import { removeDownloads, retry, setDownloadPrefs, setPaused, useDownloads } from "./downloads";
import { allVideos, episodeLabel, type Title, type Video } from "./model";

const LIMITS = [0, 5, 10, 20, 50];
const PER_SHOW = [0, 3, 5, 10];
const box = { p: 2, mb: 3, borderRadius: 2, bgcolor: "rgba(255,255,255,0.05)", maxWidth: 720 };

function Choice({ label, on, onClick, testid }: { label: string; on: boolean; onClick: () => void; testid: string }) {
  return <Chip data-nav data-testid={testid} label={label} onClick={onClick} color={on ? "primary" : "default"} variant={on ? "filled" : "outlined"} aria-pressed={on} />;
}

/** Space used against the limit, and the two limits. */
export function DownloadSettingsCard() {
  const sizes = useOffline((s) => s.sizes);
  const { limit, perShow } = useDownloads((s) => s.prefs);
  const used = [...sizes.values()].reduce((a, b) => a + b, 0);
  return (
    <Box sx={box} data-testid="dl-settings">
      <Typography sx={{ fontWeight: 600 }} data-testid="dl-used">
        {limit ? `${fmtGB(used)} of ${fmtGB(limit)} used` : `${fmtGB(used)} used`}
      </Typography>
      {limit > 0 && <LinearProgress variant="determinate" value={Math.min(100, (used / limit) * 100)} sx={{ mt: 1, height: 6, borderRadius: 3 }} />}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2, mb: 1 }}>Storage limit for downloads</Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }} role="group" aria-label="Storage limit">
        {LIMITS.map((g) => <Choice key={g} testid={`dl-limit-${g}`} label={g ? `${g} GB` : "No limit"} on={limit === g * GB} onClick={() => setDownloadPrefs({ limit: g * GB })} />)}
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2, mb: 1 }}>Episodes kept per show (watched ones go first)</Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }} role="group" aria-label="Episodes per show">
        {PER_SHOW.map((n) => <Choice key={n} testid={`dl-pershow-${n}`} label={n ? String(n) : "No limit"} on={perShow === n} onClick={() => setDownloadPrefs({ perShow: n })} />)}
      </Box>
    </Box>
  );
}

function find(titles: Title[], key: string): { title: Title; video: Video } | undefined {
  for (const t of titles) {
    const v = allVideos(t).find((x) => x.file.key === key);
    if (v) return { title: t, video: v };
  }
  return undefined;
}

/** What's downloading, waiting or failed, with Pause, Retry and Remove. */
export function DownloadQueue() {
  const titles = useTitles();
  const { queue, failed, current, held, paused } = useDownloads();
  const pct = useOffline((s) => (current ? s.saving[current] : undefined));
  const rows = useMemo(() => [...queue, ...Object.keys(failed).filter((k) => !queue.includes(k))]
    .map((k) => ({ key: k, hit: find(titles, k) })).filter((r) => r.hit), [queue, failed, titles]);
  if (!rows.length) return null;
  return (
    <Box sx={box} data-testid="dl-queue">
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
        <Typography sx={{ fontWeight: 600, flex: 1 }}>{queue.length ? `Downloading ${queue.length}` : "Couldn't download"}</Typography>
        {queue.length > 0 && (
          <Button data-nav data-testid="dl-pause" size="small" startIcon={paused ? <PlayArrowRounded /> : <PauseRounded />} onClick={() => setPaused(!paused)}>
            {paused ? "Resume" : "Pause"}
          </Button>
        )}
      </Box>
      {held && !paused && <Typography variant="body2" color="warning.main" sx={{ mb: 1 }} data-testid="dl-held">{held}. Downloads wait until there's room.</Typography>}
      {rows.map(({ key, hit }) => {
        const { title, video } = hit!;
        const err = failed[key];
        const state = err ? `Failed: ${err}` : key === current ? `Downloading ${Math.round((pct ?? 0) * 100)}%` : paused ? "Paused" : "Waiting";
        return (
          <Box key={key} sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.75, borderTop: "1px solid rgba(255,255,255,0.06)" }} data-testid="dl-row" data-state={err ? "failed" : key === current ? "saving" : "waiting"}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography noWrap>{title.kind === "show" ? `${title.name} · ${episodeLabel(video)}` : title.name}</Typography>
              <Typography variant="body2" color={err ? "warning.main" : "text.secondary"} noWrap>{state}</Typography>
              {key === current && <LinearProgress variant="determinate" value={(pct ?? 0) * 100} sx={{ mt: 0.5, height: 3, borderRadius: 2 }} />}
            </Box>
            {err && <IconButton data-nav data-testid="dl-retry" aria-label={`Retry ${video.name}`} onClick={() => retry(key)}><ReplayRounded /></IconButton>}
            <IconButton data-nav data-testid="dl-remove" aria-label={`Remove ${video.name}`} onClick={() => removeDownloads([video], titles)}><DeleteOutlineRounded /></IconButton>
          </Box>
        );
      })}
    </Box>
  );
}
