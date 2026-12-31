/**
 * The top of a title page: the poster on the left; on the right the name, quality badges, the facts
 * row, Play and the main buttons, the story and who made it. Phones: the same, in one column.
 */
import { PlayArrowRounded, ReplayRounded, ShuffleRounded, StarRounded } from "@mui/icons-material";
import { Box, Button, ButtonBase, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { titleVideo } from "./art";
import { episodeLabel, fmtDuration, nextUp, runtimeOf, type Title } from "./model";
import { go } from "./nav";
import { usePreloadShown } from "./preload";
import { ACCENT } from "./theme";
import { crewGroups, factBits, qualityBadges } from "./titleFacts";
import { img } from "./tmdb";
import { GUTTER, Img, playLabel, usePicture } from "./ui";

const BTN = { bgcolor: "rgba(255,255,255,0.1)", color: "#fff", "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.2)" } };

export function TitleHeader({ t, onPlay, onStartOver, onShuffle, subs, download, actions, more }: {
  t: Title;
  onPlay: () => void;
  onStartOver?: () => void;
  onShuffle?: () => void;
  /** Some video has subtitles (a badge). */
  subs?: boolean;
  /** The Download button: full width on phones, under Play. */
  download?: ReactNode;
  /** My List, Watched…: beside the others. */
  actions?: ReactNode;
  /** Less used (Trailer, Watch together, Remove…): a row of smaller buttons under the story. */
  more?: ReactNode;
}) {
  const up = nextUp(t);
  usePreloadShown(up.video, "focus");
  const { url, fallback, info } = usePicture(t, titleVideo(t), true);
  const poster = img(info?.poster, "w500");
  const badges = qualityBadges(t.kind === "movie" ? t.videos : [up.video]);
  const facts = factBits(t, info, runtimeOf, fmtDuration);
  const crew = crewGroups(info);
  const p = up.video.progress;
  const left = up.how === "resume" && p && p.d ? p : undefined;

  return (
    <Box data-testid="title-header" sx={{ position: "relative", overflow: "hidden" }}>
      {/* The backdrop, faint, behind everything. */}
      <Box aria-hidden sx={{ position: "absolute", inset: 0, opacity: 0.45 }}>
        <Img url={url} fallback={fallback} name={t.name} bare />
      </Box>
      <Box aria-hidden sx={{ position: "absolute", inset: 0, background: "linear-gradient(0deg, #0b0a10 0%, rgba(11,10,16,0.75) 45%, rgba(11,10,16,0.55) 100%), linear-gradient(90deg, rgba(11,10,16,0.7) 0%, transparent 70%)" }} />

      <Box sx={{ position: "relative", px: GUTTER, pt: { xs: "calc(var(--chrome-top, 0px) + 20px)", md: "calc(var(--chrome-top, 0px) + 48px)" }, pb: { xs: 3, md: 4 },
        display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: { xs: 2.5, sm: 3, md: 5 }, alignItems: { xs: "stretch", sm: "flex-start" } }}>
        <Box data-testid="title-poster" sx={{ position: "relative", alignSelf: { xs: "center", sm: "flex-start" }, width: { xs: 160, sm: 190, md: "clamp(220px, 18vw, 320px)" }, aspectRatio: "2 / 3",
          borderRadius: 3, overflow: "hidden", flexShrink: 0, bgcolor: "#1d1a27", boxShadow: "0 20px 50px rgba(0,0,0,0.55)" }}>
          <Img url={poster || fallback} fallback={fallback} name={t.name} />
        </Box>

        <Box data-arrives sx={{ minWidth: 0, flex: 1, maxWidth: 920 }}>
          <Typography component="h1" sx={{ fontWeight: 900, letterSpacing: "-0.02em", lineHeight: 1.02, fontSize: { xs: 30, sm: 38, md: "clamp(40px, 3.6vw, 68px)" } }}>{t.name}</Typography>

          {(badges.length > 0 || subs) && (
            <Box sx={{ display: "flex", gap: 0.75, mt: 1.5, flexWrap: "wrap" }}>
              {badges.map((b) => <Badge key={b} text={b} />)}
              {subs && <Badge text="CC" title="Subtitles" />}
            </Box>
          )}

          <Box data-testid="hero-meta" sx={{ mt: 1.25, display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 1.25, rowGap: 0.5, color: "rgba(255,255,255,0.82)", fontWeight: 600, fontSize: { xs: 14, md: 17 } }}>
            {/* The dot goes after each fact, so a wrapped line never starts with one. */}
            {info?.rating ? <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.4 }}><StarRounded sx={{ fontSize: 18, color: "#f5c542" }} />{info.rating.toFixed(1)}{facts.length > 0 && <Dot />}</Box> : null}
            {facts.map((f, i) => <Box component="span" key={i}>{f}{i < facts.length - 1 && <Dot />}</Box>)}
          </Box>

          {t.kind === "show" && up.how !== "done" && (
            <Typography sx={{ mt: 1.25, color: "rgba(255,255,255,0.9)", fontWeight: 700 }} data-testid="show-next">
              {up.how === "resume" ? "Resume" : "Up next"}: {episodeLabel(up.video)} · {up.video.name}
            </Typography>
          )}
          {left && (
            <Box sx={{ mt: 1.25, display: "flex", alignItems: "center", gap: 1.5, maxWidth: 360 }}>
              <Box sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.25)", overflow: "hidden" }}>
                <Box sx={{ height: "100%", width: `${(left.t / left.d) * 100}%`, background: ACCENT }} />
              </Box>
              <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.8)" }}>{fmtDuration(Math.max(60, left.d - left.t))} left</Typography>
            </Box>
          )}

          <Box sx={{ display: "flex", gap: 1.25, mt: 2.25, flexWrap: "wrap", alignItems: "center" }}>
            <Button data-nav data-nav-autofocus data-testid="hero-play" onClick={onPlay} startIcon={<PlayArrowRounded sx={{ fontSize: "28px !important" }} />}
              sx={{ bgcolor: "#fff", color: "#000", px: 3.5, py: 1.2, fontSize: 18, flex: { xs: "1 1 100%", sm: "0 0 auto" }, "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.82)" } }}>
              {playLabel(t)}
            </Button>
            {download && <Box sx={{ flex: { xs: "1 1 100%", sm: "0 0 auto" }, "& > .MuiButton-root": { width: { xs: "100%", sm: "auto" }, py: { xs: 1.1, sm: undefined } } }}>{download}</Box>}
            {onStartOver && <Button data-nav data-testid="start-over" startIcon={<ReplayRounded />} onClick={onStartOver} sx={BTN}>Start over</Button>}
            {onShuffle && <Button data-nav data-testid="show-shuffle" startIcon={<ShuffleRounded />} onClick={onShuffle} sx={BTN}>Shuffle</Button>}
            {actions}
          </Box>

          {info?.overview && (
            <Typography data-testid="tmdb-overview" sx={{ mt: 2.5, fontSize: { xs: 15, md: 18 }, lineHeight: 1.55, color: "rgba(255,255,255,0.88)", maxWidth: 820 }}>{info.overview}</Typography>
          )}

          {crew.length > 0 && (
            <Box data-testid="title-crew" sx={{ mt: 2, display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 2, rowGap: 0.5, alignItems: "baseline", maxWidth: 820 }}>
              {crew.map(([label, people]) => [
                <Typography key={`l${label}`} sx={{ color: "text.secondary", fontWeight: 600 }}>{label}</Typography>,
                <Box key={`p${label}`} sx={{ display: "flex", flexWrap: "wrap", columnGap: 0.5 }}>
                  {people.map((p, i) => (
                    <ButtonBase key={p.id ?? p.name} data-nav data-testid="crew-name" disabled={!p.id} onClick={() => p.id && go({ name: "person", id: p.id, label: p.name })}
                      sx={{ fontSize: 16, fontWeight: 700, color: "#fff", borderRadius: 1, px: 0.25, "&:hover, &:focus-visible": { textDecoration: "underline", outline: "2px solid #fff", outlineOffset: 1 } }}>
                      {p.name}{i < people.length - 1 ? "," : ""}
                    </ButtonBase>
                  ))}
                </Box>,
              ])}
            </Box>
          )}

          {more && (
            <Box data-testid="title-more-actions" sx={{ display: "flex", gap: 1, flexWrap: "wrap", mt: 2.5, alignItems: "center", "&:empty": { display: "none" },
              "& .MuiButton-root": { fontSize: 14, py: 0.6 } }}>
              {more}
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
}

const Dot = () => <Box component="span" aria-hidden sx={{ ml: 1.25, opacity: 0.5 }}>·</Box>;

function Badge({ text, title }: { text: string; title?: string }) {
  return (
    <Box component="span" data-testid="quality-badge" title={title} sx={{ px: 0.9, py: 0.2, borderRadius: 1, border: "1.5px solid rgba(255,255,255,0.55)", fontSize: 12.5, fontWeight: 800, letterSpacing: "0.04em", color: "rgba(255,255,255,0.92)", lineHeight: 1.5 }}>
      {text}
    </Box>
  );
}
