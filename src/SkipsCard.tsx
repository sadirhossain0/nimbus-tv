/** Settings → Skip intro & credits: what's been found, and the three switches. */
import { CheckBoxOutlineBlankRounded, CheckBoxRounded } from "@mui/icons-material";
import { Box, Button, Typography } from "@mui/material";
import { useMemo } from "react";
import { useTitles } from "./data";
import { setSkipPref, useSkipPrefs } from "./skips";
import { STILL_AFTER } from "./watchPrefs";

export function Toggle({ on, label, sub, testid, onClick }: { on: boolean; label: string; sub: string; testid: string; onClick: () => void }) {
  return (
    <Button data-nav data-testid={testid} aria-pressed={on} onClick={onClick} startIcon={on ? <CheckBoxRounded /> : <CheckBoxOutlineBlankRounded />}
      sx={{ display: "flex", justifyContent: "flex-start", alignItems: "flex-start", textAlign: "left", width: "100%", color: "text.primary", py: 1.25, px: 1.5, borderRadius: 2,
        "& .MuiButton-startIcon": { mt: "2px", color: on ? "primary.main" : "text.secondary" } }}>
      <Box>
        <Typography sx={{ fontWeight: 700 }}>{label}</Typography>
        <Typography variant="body2" color="text.secondary">{sub}</Typography>
      </Box>
    </Button>
  );
}

export function SkipsCard() {
  const prefs = useSkipPrefs();
  const titles = useTitles();
  const counts = useMemo(() => {
    let eps = 0, intros = 0, vids = 0, credits = 0;
    for (const t of titles) {
      for (const v of t.videos) {
        const md = (v.file.parts[0]?.meta?.md || {}) as any;
        vids++;
        if (md.oc || md.sk?.c) credits++;
        if (t.kind === "show") {
          eps++;
          if (md.ii || md.sk?.i) intros++;
        }
      }
    }
    return { eps, intros, vids, credits };
  }, [titles]);
  return (
    <Box data-testid="skips-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Skip intro & credits</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 1.5 }}>
        Intros and credits are found by themselves: from the file's chapters, and by comparing the picture of a show's episodes (the
        way Plex does). Mark them by hand in the player (subtitles button) when they're missed.
        {counts.vids > 0 && (
          <Box component="span" data-testid="skips-found" sx={{ display: "block", mt: 1, color: "text.primary", fontWeight: 600 }}>
            {counts.eps > 0 && `Intro found in ${counts.intros} of ${counts.eps} episode${counts.eps === 1 ? "" : "s"} · `}
            credits in {counts.credits} of {counts.vids} video{counts.vids === 1 ? "" : "s"}.
          </Box>
        )}
      </Typography>
      <Toggle testid="pref-autoplay" on={prefs.autoplay} onClick={() => setSkipPref("autoplay", !prefs.autoplay)}
        label="Play the next episode automatically" sub="A 10-second countdown when the credits start (or near the end)." />
      <Toggle testid="pref-still-watching" on={prefs.ask} onClick={() => setSkipPref("ask", !prefs.ask)}
        label="Ask “Are you still watching?”" sub={`After ${STILL_AFTER} episodes in a row with no one touching the remote, ask before playing the next one (so it doesn't play all night).`} />
      <Toggle testid="pref-auto-skip" on={prefs.autoSkip} onClick={() => setSkipPref("autoSkip", !prefs.autoSkip)}
        label="Skip intros without asking" sub="Jumps over the intro once per episode; seek back to watch it." />
      <Toggle testid="pref-find-skips" on={prefs.find} onClick={() => setSkipPref("find", !prefs.find)}
        label="Look for intros and credits"
        sub="Videos added here are checked while they upload, at no cost. Others (downloader bot, Nimbus, chats) are checked only for the next few episodes of shows you're watching and the first two of new shows: about the first 10 and last 8 minutes of each are streamed once, while the app is idle." />
    </Box>
  );
}
