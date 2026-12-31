import { InfoOutlined, PlayArrowRounded } from "@mui/icons-material";
import { Box, ButtonBase, Button, Typography, useMediaQuery } from "@mui/material";
import { useRef, useState, type ReactNode } from "react";
import { MID, MOTION_CSS } from "../nimbus/src/core/motion";
import { Chunks, useWidth } from "../nimbus/src/ui/Chunks";
import { img, useInfo } from "./tmdb";
import { infoLine } from "./info";
import { titleVideo, useVideoPicture } from "./art";
import { episodeLabel, fmtDuration, isFinished, nextUp, runtimeOf, titleWatched, type Title, type Video } from "./model";
import { ACCENT, WIDE } from "./theme";
import { dwellProps, usePreloadShown } from "./preload";

export const useWide = () => useMediaQuery(`(min-width: ${WIDE}px)`, { noSsr: true });
export const GUTTER = { xs: 2, md: "4vw" };

/**
 * How a title's name is set wherever it's shown big: the tall, narrow banner type. It only has Latin
 * letters and numbers; other scripts get the app's own type, bold and with room for their taller marks.
 */
export const titleType = (name: string, lineHeight = 0.92) => (/[A-Za-z\u00c0-\u024f0-9]/.test(name)
  ? { fontFamily: '"Bebas Neue", Inter, sans-serif', fontWeight: 400, letterSpacing: "0.01em", lineHeight }
  : { fontWeight: 800, letterSpacing: 0, lineHeight: 1.2 });

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Artwork for titles without pictures: a colour field with the title set in big type. */
export function TitleArt({ name, big, bare }: { name: string; big?: boolean; bare?: boolean }) {
  const h = hash(name) % 360;
  return (
    <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "flex-end", p: big ? 4 : 1.5,
      background: `radial-gradient(120% 90% at 85% 10%, hsl(${(h + 40) % 360} 70% 32%) 0%, transparent 60%), linear-gradient(145deg, hsl(${h} 55% 20%), hsl(${(h + 300) % 360} 45% 9%))` }}>
      {!bare && <Typography sx={{ ...titleType(name), fontSize: big ? "clamp(40px, 7vw, 104px)" : 26, color: "rgba(255,255,255,0.92)",
        display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere", textShadow: "0 2px 18px rgba(0,0,0,0.4)" }}>
        {name}
      </Typography>}
    </Box>
  );
}

export function Img({ url, fallback, name, big, bare }: { url: string | null | undefined; fallback?: string | null; name: string; big?: boolean;
  /** Without the name on the colour field (it's shown elsewhere). */
  bare?: boolean }) {
  // A picture from the web (TMDB) may not load offline: use the app's own picture instead.
  const [bad, setBad] = useState<string | null>(null);
  const src = url && url !== bad ? url : fallback;
  // Fades in once loaded, over the card's dark background, instead of popping in.
  if (src) return <img className="tv-img" src={src} alt="" loading="lazy" draggable={false} onError={() => url && setBad(url)}
    onLoad={(e) => e.currentTarget.classList.add("on")} ref={(el) => { if (el?.complete && el.naturalWidth) el.classList.add("on"); }} />;
  return <TitleArt name={name} big={big} bare={bare} />;
}

/** A title's picture: the TMDB backdrop when there is one, else the app's own (made from the video). */
export function usePicture(title: Title, v: Video | undefined, wide: boolean) {
  const own = useVideoPicture(v, wide);
  const info = useInfo(title);
  return { url: info?.backdrop ? img(info.backdrop, wide ? "w1280" : "w780") : own, fallback: own, info };
}

export function ProgressLine({ value }: { value: number }) {
  return (
    <div className="tvc-prog">
      <div style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
    </div>
  );
}

export const CARD_W = { xs: "44vw", sm: "30vw", md: "clamp(220px, 17vw, 340px)" };

interface CardProps {
  title: Title;
  video?: Video;
  label?: string;
  sub?: string;
  progress?: number;
  onClick: () => void;
  autofocus?: boolean;
  width?: any;
  /** Show the watched tick (default: the episode shown, else the whole title). */
  watched?: boolean;
  /** Fetch this video's start ahead when the card is rested on (Continue watching). */
  preload?: Video;
  /** A small tag in the top corner ("NEW"). */
  badge?: string;
}

/** A landscape card (16:9) like on streaming services; grows and gets a ring when focused. */
/**
 * How a focused card lifts: it grows a little and gets a ring and shadow. The shadow sits on its
 * own layer that only fades in, because repainting a big blurred shadow on every frame of the zoom
 * stutters on TV chips.
 */
export const LIFT = {
  transition: "transform var(--go-fast)",
  "&::after": { content: '""', position: "absolute", inset: 0, borderRadius: "inherit", pointerEvents: "none",
    boxShadow: "0 0 0 3px #fff, 0 22px 44px rgba(0,0,0,0.65)", opacity: 0, transition: "opacity var(--go-fast)" },
  "&:hover, &:focus-visible": { transform: "scale(1.06)", zIndex: 2, transitionDuration: `${MID}ms`, "&::after": { opacity: 1 } },
};

// Cards are drawn by the hundred, so their look is one shared stylesheet (with the menus' icon bounce) rather than per-card
// style objects (those were most of the time it took a big library screen to open).
// "button.tvc" outranks the button's own default style.
const CARD_CSS = `
${MOTION_CSS}
button.tvc{width:44vw;flex-shrink:0;display:block;text-align:left;border-radius:30px;position:relative;outline:none;transition:transform var(--go-fast)}
@media (min-width:600px){button.tvc{width:30vw}}
@media (min-width:${WIDE}px){button.tvc{width:clamp(200px,17vw,340px)}}
button.tvc::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:0 0 0 3px #fff,0 22px 44px rgba(0,0,0,.65);opacity:0;transition:opacity var(--go-fast)}
button.tvc:hover,button.tvc:focus-visible{transform:scale(1.06);z-index:2;transition-duration:${MID}ms}
button.tvc:hover::after,button.tvc:focus-visible::after{opacity:1}
.tvc-pic{position:relative;aspect-ratio:16/9;border-radius:30px;overflow:hidden;background:#1d1a27}
.tvc-shade{position:absolute;inset:0;background:linear-gradient(180deg,transparent 40%,rgba(0,0,0,.85) 100%);display:flex;flex-direction:column;justify-content:flex-end;padding:10px}
.tvc-shade.tvc-p{padding-bottom:14px}
.tvc-name{margin:0;font-family:"Bebas Neue",Inter,sans-serif;font-size:21px;line-height:1;letter-spacing:.01em;text-shadow:0 1px 6px rgba(0,0,0,.6);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (min-width:900px){.tvc-name{font-size:25px}}
.tvc-sub{margin:0;font-size:12.5px;line-height:1.5;letter-spacing:.00938em;color:rgba(255,255,255,.78);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tvc-badge{position:absolute;top:8px;left:8px;padding:2px 6px;border-radius:12px;background:#ffb020;color:#000;font-size:11px;font-weight:900;letter-spacing:.04em}
.tvc-prog{position:absolute;left:0;right:0;bottom:0;height:4px;background:rgba(255,255,255,.22)}
.tvc-prog>div{height:100%;background:${ACCENT}}
.tvc-done{position:absolute;top:8px;right:8px;width:22px;height:22px;border-radius:50%;background:#fff;color:#000;display:grid;place-items:center;font-size:13px;font-weight:900;box-shadow:0 1px 4px rgba(0,0,0,.5)}
.tv-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity var(--go-slow)}
.tv-img.on{opacity:1}
.tv-ghost{position:fixed;z-index:1400;pointer-events:none;overflow:hidden}
.tv-ghost img{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover}
@keyframes tvNavPop{0%{transform:scale(1)}35%{transform:scale(.84)}70%{transform:scale(1.1)}100%{transform:scale(1)}}
nav [aria-current=page] svg{animation:tvNavPop var(--go-slow)}
nav button svg{transition:transform var(--go-fast)}
nav button:active svg{transform:scale(.88)}
@media (prefers-reduced-motion:reduce){nav [aria-current=page] svg{animation:none}.tv-img{transition:none}button.tvc,button.tvc::after{transition:none}button.tvc:hover,button.tvc:focus-visible{transform:none}}
`;
if (typeof document !== "undefined" && !document.getElementById("tv-card-css")) {
  const el = document.createElement("style");
  el.id = "tv-card-css";
  el.textContent = CARD_CSS;
  document.head.appendChild(el);
}

export function Card({ title, video, label, sub, progress, onClick, autofocus, width, watched, preload, badge }: CardProps) {
  const v = video || titleVideo(title);
  const { url, fallback } = usePicture(title, v, false);
  const done = watched ?? (video ? isFinished(video.progress) : titleWatched(title));
  return (
    <ButtonBase data-nav data-nav-autofocus={autofocus || undefined} onClick={onClick} data-testid="tv-card" aria-label={label || title.name}
      focusRipple={false} {...dwellProps(preload)} className="tvc" style={width ? { width } : undefined}>
      <div className="tvc-pic" data-title={title.id}>
        <Img url={url} fallback={fallback} name={title.name} bare />
        <div className={progress !== undefined ? "tvc-shade tvc-p" : "tvc-shade"}>
          <p className="tvc-name">{label || title.name}</p>
          {sub && <p className="tvc-sub">{sub}</p>}
        </div>
        {done && <WatchedBadge />}
        {badge && <div data-testid="card-badge" className="tvc-badge">{badge}</div>}
        {progress !== undefined && <ProgressLine value={progress} />}
      </div>
    </ButtonBase>
  );
}

/** The tick in the corner of a watched title's picture. */
export function WatchedBadge() {
  return <div aria-label="Watched" data-testid="watched-badge" className="tvc-done">✓</div>;
}

export function Row({ title, children, testid }: { title: string; children: ReactNode; testid?: string }) {
  return (
    <Box data-row data-testid={testid} sx={{ mb: { xs: 2, md: 3 } }}>
      <Typography variant="h6" sx={{ px: GUTTER, fontSize: { xs: 18, md: 22 } }}>{title}</Typography>
      <Box sx={{ display: "flex", gap: { xs: 1.25, md: 1.75 }, overflowX: "auto", px: GUTTER, py: 1.5, scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" }, scrollPaddingInline: "4vw" }}>
        {children}
      </Box>
    </Box>
  );
}

/** Home rows show this many titles; the rest are one "See all" away. */
export const ROW_MAX = 30;

/** The last card of a long row: opens the full list. */
export function SeeAllCard({ count, onClick, testid }: { count: number; onClick: () => void; testid?: string }) {
  return (
    <ButtonBase data-nav data-lift onClick={onClick} data-testid={testid || "see-all"} aria-label={`See all ${count}`} focusRipple={false}
      sx={{ width: CARD_W, flexShrink: 0, aspectRatio: "16 / 9", alignSelf: "flex-start", borderRadius: 2.5, bgcolor: "rgba(255,255,255,0.06)",
        border: "1px solid rgba(255,255,255,0.14)", display: "grid", placeItems: "center", outline: "none", position: "relative", ...LIFT }}>
      <Box sx={{ textAlign: "center" }}>
        <Typography sx={{ fontWeight: 800, fontSize: { xs: 18, md: 22 } }}>See all</Typography>
        <Typography color="text.secondary">{count} titles</Typography>
      </Box>
    </ButtonBase>
  );
}

/**
 * A grid of titles that stays fast with thousands of them: only the rows near the screen are drawn
 * (a screen or two either side, so the remote always has a neighbour to move to).
 * Columns follow the same rules as the plain grids: `xs` and `sm` fixed, wider screens as many as fit `min`.
 */
export function TitleGrid<T>({ items, xs, sm, min, gap, guess, render }: {
  items: T[]; xs: number; sm: number; min: number;
  /** Gap in px on phones and on wider screens. */
  gap: [number, number];
  /** About how tall one row is, before it's measured. */
  guess: number;
  render: (item: T, index: number) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const w = useWidth(box);
  const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
  const g = vw < 900 ? gap[0] : gap[1];
  const cols = vw < 600 ? xs : vw < 900 ? sm : Math.max(1, Math.floor((w + g) / (min + g)));
  return (
    <div ref={box} data-testid="title-grid">
      {w > 0 && (
        <Chunks items={items} size={60} cols={cols} guess={guess / cols} render={(part, start) => (
          <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: `${g}px`, pb: `${g}px` }}>
            {part.map((x, i) => render(x, start + i))}
          </Box>
        )} />
      )}
    </div>
  );
}

export function titleMeta(t: Title) {
  const bits: string[] = [];
  if (t.year) bits.push(String(t.year));
  if (t.kind === "show") {
    const n = t.seasons.length;
    bits.push(n > 1 ? `${n} seasons` : `${t.videos.length} episode${t.videos.length === 1 ? "" : "s"}`);
  } else {
    const d = t.videos[0] ? runtimeOf(t.videos[0]) : 0;
    if (d) bits.push(fmtDuration(d));
  }
  bits.push({ movies: "Movie", series: "TV series", anime: "Anime", unsorted: "Unsorted" }[t.cat]);
  return bits.join(" · ");
}

export function playLabel(t: Title) {
  const up = nextUp(t);
  if (up.how === "resume") return t.kind === "show" ? `Resume ${episodeLabel(up.video)}` : "Resume";
  if (up.how === "next") return `Play ${episodeLabel(up.video)}`;
  return "Play";
}

/** The big banner on Home and title pages. */
export function Hero({ title, onPlay, onInfo, compact, kicker, condensed }: {
  title: Title; onPlay: () => void; onInfo?: () => void; compact?: boolean;
  /** A short line above the name ("Continue watching", "Top 10 · #1 in your library"). */
  kicker?: ReactNode;
  /** The name in the tall, narrow banner type (the new looks). */
  condensed?: boolean;
}) {
  const up = nextUp(title);
  const v = titleVideo(title);
  const { url, fallback, info } = usePicture(title, v, true);
  // What Play would start, fetched ahead (a title page means you picked it: it goes first).
  usePreloadShown(up.video, compact ? "focus" : "shown");
  const p = up.video.progress;
  return (
    <Box data-testid="tv-hero" sx={condensed
      // The new looks: at least this tall, taller when the text needs it, and the text never under the top bar.
      ? { position: "relative", minHeight: { xs: "86vw", sm: "56vw", md: "68vh" }, display: "flex", flexDirection: "column", justifyContent: "flex-end", overflow: "hidden",
        pt: "calc(var(--chrome-top, 0px) + 24px)", pb: { xs: "8%", md: "13vh" }, "@media (max-height: 640px)": { pb: "9vh" } }
      : { position: "relative", height: compact ? { xs: "52vw", md: "62vh" } : { xs: "70vw", sm: "56vw", md: "78vh" }, minHeight: 300, maxHeight: 900, overflow: "hidden" }}>
      <Img url={url} fallback={fallback} name={title.name} big bare={condensed} />
      <Box sx={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, rgba(11,10,16,0.92) 0%, rgba(11,10,16,0.55) 38%, transparent 70%), linear-gradient(0deg, #0b0a10 0%, transparent 38%)" }} />
      <Box sx={condensed ? { position: "relative", px: GUTTER, maxWidth: 820 } : { position: "absolute", left: 0, right: 0, bottom: { xs: "8%", md: "14%" }, px: GUTTER, maxWidth: 760 }}>
        {kicker && <Box data-testid="hero-kicker" sx={{ mb: 1, display: "flex", alignItems: "center", gap: 1, fontWeight: 700, fontSize: { xs: 13, md: 15 }, color: "rgba(255,255,255,0.88)" }}>{kicker}</Box>}
        <Typography component="h1" sx={condensed
          ? { ...titleType(title.name), fontSize: title.name.length > 26 ? { xs: 38, sm: 52, md: "clamp(52px, 5.4vw, 96px)" } : { xs: 46, sm: 64, md: "clamp(64px, 7.4vw, 132px)" }, textShadow: "0 4px 30px rgba(0,0,0,0.5)",
            display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }
          : { fontWeight: 900, letterSpacing: "-0.03em", lineHeight: 0.98, fontSize: { xs: 34, sm: 48, md: "clamp(48px, 5.4vw, 96px)" }, textShadow: "0 4px 30px rgba(0,0,0,0.5)" }}>
          {title.name}
        </Typography>
        <Typography sx={{ mt: 1.25, color: "rgba(255,255,255,0.82)", fontWeight: 600, fontSize: { xs: 14, md: 18 } }} data-testid="hero-meta">{infoLine(title, info)}</Typography>
        {!compact && info?.overview && (
          <Typography sx={{ mt: 1.25, color: "rgba(255,255,255,0.8)", fontSize: { xs: 14, md: 17 }, display: { xs: "none", sm: "-webkit-box" }, WebkitLineClamp: condensed ? 2 : 3, WebkitBoxOrient: "vertical", overflow: "hidden", maxWidth: 640 }}>
            {info.overview}
          </Typography>
        )}
        {up.how === "resume" && p && (
          <Box sx={{ mt: 1.5, display: "flex", alignItems: "center", gap: 1.5, maxWidth: 360 }}>
            <Box sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.25)", overflow: "hidden" }}>
              <Box sx={{ height: "100%", width: `${(p.t / p.d) * 100}%`, background: ACCENT }} />
            </Box>
            <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.8)" }}>{fmtDuration(Math.max(60, p.d - p.t))} left</Typography>
          </Box>
        )}
        <Box sx={{ display: "flex", gap: 1.5, mt: 2.5, flexWrap: "wrap" }}>
          <Button data-nav data-nav-autofocus data-testid="hero-play" onClick={onPlay} startIcon={<PlayArrowRounded sx={{ fontSize: "30px !important" }} />}
            sx={{ bgcolor: "#fff", color: "#000", px: { xs: 2.5, md: 3.5 }, py: { xs: 1, md: 1.4 }, fontSize: { xs: 16, md: 20 }, "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.82)" } }}>
            {playLabel(title)}
          </Button>
          {onInfo && (
            <Button data-nav data-testid="hero-info" onClick={onInfo} startIcon={<InfoOutlined />}
              sx={{ bgcolor: "rgba(109,109,120,0.55)", color: "#fff", px: { xs: 2.5, md: 3.5 }, py: { xs: 1, md: 1.4 }, fontSize: { xs: 16, md: 20 }, backdropFilter: "blur(8px)", "&:hover, &:focus-visible": { bgcolor: "rgba(109,109,120,0.4)" } }}>
              More info
            </Button>
          )}
        </Box>
      </Box>
    </Box>
  );
}

export function progressOf(v: Video) {
  const p = v.progress;
  if (!p || !p.d || isFinished(p)) return undefined;
  return p.t / p.d;
}
