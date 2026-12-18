// Downloads → "Download next episodes": the switch for autoDownload.ts.
import { Box, Chip, Switch, Typography } from "@mui/material";
import { setAutoDownload, useAutoDownload } from "./autoDownload";

export function AutoDownloadCard() {
  const { on, count } = useAutoDownload();
  return (
    <Box data-testid="autodl-card" sx={{ display: "flex", alignItems: "flex-start", gap: 2, p: 2, mb: 3, borderRadius: 2, bgcolor: "rgba(255,255,255,0.05)", maxWidth: 720 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 600 }}>Download next episodes</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
          When you finish an episode, the next {count === 1 ? "one downloads" : "two download"} on Wi-Fi, ready to watch offline. Watched ones are removed to save space.
        </Typography>
        {on && (
          <Box sx={{ display: "flex", gap: 1, mt: 1.25 }} role="group" aria-label="How many episodes ahead">
            {([1, 2] as const).map((n) => (
              <Chip key={n} data-nav data-testid={`autodl-${n}`} label={n === 1 ? "1 episode" : "2 episodes"} onClick={() => setAutoDownload({ count: n })}
                color={count === n ? "primary" : "default"} variant={count === n ? "filled" : "outlined"} aria-pressed={count === n} />
            ))}
          </Box>
        )}
      </Box>
      <Switch checked={on} onChange={(e) => setAutoDownload({ on: e.target.checked })}
        inputProps={{ "data-nav": true, "aria-label": "Download next episodes", "data-testid": "autodl-switch" } as any} />
    </Box>
  );
}
