/** The empty library's "We found 23 videos in your Saved Messages, import them?" (see firstFinds.ts). */
import { CheckBoxOutlineBlankRounded, CheckBoxRounded, TravelExploreRounded } from "@mui/icons-material";
import { Alert, Box, Button, ButtonBase, CircularProgress, LinearProgress, Typography } from "@mui/material";
import { useLibrary } from "@core/library";
import { useEffect } from "react";
import { chosenFinds, countOf, dismiss, dismissed, foundLine, importFinds, lookForVideos, toggleSource, useFirstFinds } from "./firstFinds";
import { ACCENT } from "./theme";

/** True while the import offer is copying videos, or showing what didn't come over. */
export const useFirstFindsBusy = () => useFirstFinds((s) => s.phase === "importing" || s.phase === "done");

export function FirstFinds() {
  const s = useFirstFinds();
  const offline = useLibrary((st) => st.offline);
  useEffect(() => {
    if (!offline && !dismissed()) void lookForVideos();
  }, [offline]);
  // The offer arrives after the screen: on a TV, move the remote's focus to it (unless it's been moved).
  const ready = s.phase === "found" && s.finds.length > 0;
  useEffect(() => {
    if (!ready) return;
    const a = document.activeElement as HTMLElement | null;
    if (!a || a === document.body || a.dataset.testid === "welcome-add") (document.querySelector('[data-testid="first-finds-import"]') as HTMLElement | null)?.focus();
  }, [ready]);

  if (s.phase === "idle") return null;
  if (s.phase === "looking") {
    return (
      <Box data-testid="first-finds-looking" sx={{ mt: 3, display: "flex", gap: 1.5, alignItems: "center", justifyContent: "center", color: "text.secondary" }}>
        <CircularProgress size={18} />
        <Typography>Looking for videos you already have in Telegram{s.step ? ` · ${s.step}` : ""}…</Typography>
      </Box>
    );
  }
  if (!s.finds.length && s.phase === "found") return null;

  const chosen = chosenFinds(s);
  const total = countOf(chosen);
  const all = countOf(s.finds);
  return (
    <Box data-testid="first-finds" sx={{ mt: 4, p: { xs: 2, md: 3 }, borderRadius: 4, textAlign: "left", bgcolor: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)" }}>
      <Typography variant="h5" sx={{ display: "flex", gap: 1, alignItems: "center", fontWeight: 800 }}>
        <TravelExploreRounded sx={{ color: "#b393ff" }} /> We found {all} video{all === 1 ? "" : "s"}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }} data-testid="first-finds-line">
        {foundLine(s.finds)}. Bring them in? They're copied, not moved, and sorted into Movies, TV Series and Anime for you.
      </Typography>

      {s.phase === "importing" ? (
        <Box sx={{ mt: 2.5 }} data-testid="first-finds-progress">
          <LinearProgress variant={s.imported ? "determinate" : "indeterminate"} value={s.imported ? Math.min(100, (s.imported / total) * 100) : undefined} sx={{ height: 8, borderRadius: 4 }} />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{s.step || `Importing ${total} video${total === 1 ? "" : "s"}…`}{s.imported ? ` · ${s.imported} of ${total} done` : ""}</Typography>
        </Box>
      ) : s.phase === "done" ? (
        <>
          <Alert severity={s.error ? "warning" : "success"} sx={{ mt: 2, whiteSpace: "pre-line" }} data-testid="first-finds-done">
            {s.imported} imported.{s.error ? `\nSome didn't come over:\n${s.error}` : ""}
          </Alert>
          <Button data-nav data-nav-autofocus sx={{ mt: 1.5 }} onClick={dismiss}>OK</Button>
        </>
      ) : (
        <>
          <Box sx={{ mt: 2, display: "flex", flexDirection: "column", gap: 0.5 }}>
            {s.finds.map((f) => {
              const on = !s.skipped.has(f.source.id);
              const n = f.videos.length;
              return (
                <ButtonBase key={f.source.id} data-nav data-testid="first-find" aria-pressed={on} onClick={() => toggleSource(f.source.id)}
                  sx={{ justifyContent: "flex-start", gap: 1.5, px: 1.5, py: 1, borderRadius: 2, textAlign: "left", "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.08)" }, "&:focus-visible": { outline: "2px solid #fff" } }}>
                  {on ? <CheckBoxRounded sx={{ color: "#b393ff" }} /> : <CheckBoxOutlineBlankRounded sx={{ opacity: 0.6 }} />}
                  <Box>
                    <Typography sx={{ fontWeight: 700 }}>{f.source.label}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {f.more ? `The ${n} newest video${n === 1 ? "" : "s"}` : `${n} video${n === 1 ? "" : "s"}`}{f.source.kind ? ` · ${f.source.kind}` : ""}
                    </Typography>
                  </Box>
                </ButtonBase>
              );
            })}
          </Box>
          <Box sx={{ display: "flex", gap: 1.5, mt: 2, flexWrap: "wrap" }}>
            <Button data-nav data-nav-autofocus data-testid="first-finds-import" size="large" disabled={!total} onClick={() => void importFinds()}
              sx={{ background: ACCENT, color: "#fff", px: 3 }}>
              Import {total} video{total === 1 ? "" : "s"}
            </Button>
            <Button data-nav data-testid="first-finds-later" size="large" onClick={dismiss}>Not now</Button>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>Later: Add movies &amp; shows → Add from Nimbus or a Telegram chat.</Typography>
        </>
      )}
    </Box>
  );
}
