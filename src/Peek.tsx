/**
 * The gist of a title, like Netflix: tap a poster on a phone and a sheet slides up with its picture,
 * what it's about, who's in it, and Play. Titles that aren't in your library (on a person's page)
 * open it on every screen. Back closes it, on a phone too.
 */
import { CloseRounded, InfoOutlined, PlayArrowRounded } from "@mui/icons-material";
import { TextShapes } from "./Shapes";
import { titleType } from "./ui";
import { Box, Button, CircularProgress, Dialog, IconButton, Slide, Typography } from "@mui/material";
import type { TransitionProps } from "@mui/material/transitions";
import { type ReactElement, type ReactNode, type Ref, forwardRef, useEffect, useState } from "react";
import { create } from "zustand";
import { titleVideo } from "./art";
import { infoLine } from "./info";
import { type Title, fmtDuration } from "./model";
import { go } from "./nav";
import { isBackKey, keyOf } from "./remote";
import { playTitle } from "./screens";
import { MyListButton } from "./MyListUI";
import { type Credit, type Info, img, loadInfo, tmdbOn, useTmdb } from "./tmdb";
import { Img, playLabel, usePicture, useWide } from "./ui";
import { WIDE } from "./theme";

type Target = { title: Title } | { credit: Credit; person?: string };
const usePeek = create<{ target: Target | null }>(() => ({ target: null }));

// Opening adds a step to the browser history, so Back (a phone's Back button too) closes the sheet
// instead of leaving the page under it.
let pushed = false;
let after: (() => void) | null = null;
window.addEventListener("popstate", () => {
  if (after) {
    const f = after;
    after = null;
    setTimeout(f, 0); // after the app's own history handler has seen this step
  } else if (pushed) {
    pushed = false;
    usePeek.setState({ target: null });
  }
});

function open(target: Target) {
  usePeek.setState({ target });
  if (!pushed) {
    history.pushState({ ...history.state, peek: true }, "");
    pushed = true;
  }
}

/** Close the sheet, then (once its history step is gone) do `then`. */
export function closePeek(then?: () => void) {
  if (!usePeek.getState().target) return;
  usePeek.setState({ target: null });
  if (pushed) {
    pushed = false;
    after = then || null;
    history.back();
  } else then?.();
}

export const peekTitle = (title: Title) => open({ title });
export const peekCredit = (credit: Credit, person?: string) => open({ credit, person });

/**
 * A library title was picked: phones and tablets show the gist first; TVs and computers open its
 * page (so do unsorted videos, whose page is where they get sorted).
 */
export function openTitle(t: Title) {
  if (t.cat === "unsorted" || matchMedia(`(min-width: ${WIDE}px)`).matches) go({ name: "title", id: t.id });
  else peekTitle(t);
}

const SlideUp = forwardRef(function SlideUp(props: TransitionProps & { children: ReactElement }, ref: Ref<unknown>) {
  return <Slide direction="up" ref={ref} {...props} />;
});

export function PeekSheet() {
  const target = usePeek((s) => s.target);
  const wide = useWide();
  // Keep showing the last title while the sheet closes.
  const [shown, setShown] = useState<Target | null>(target);
  useEffect(() => {
    if (target) setShown(target);
  }, [target]);
  const view = target || shown;
  return (
    <Dialog open={!!target} onClose={() => closePeek()} fullWidth maxWidth="sm"
      TransitionComponent={wide ? undefined : SlideUp}
      sx={wide ? undefined : { "& .MuiDialog-container": { alignItems: "flex-end" } }}
      onKeyDown={(e: React.KeyboardEvent) => {
        const k = keyOf(e.nativeEvent);
        const typing = (e.target as HTMLElement).tagName === "INPUT";
        if (isBackKey(k) || (k === "Backspace" && !typing)) {
          e.preventDefault();
          e.stopPropagation();
          closePeek();
        }
      }}
      PaperProps={{
        "data-nav-layer": true, "data-testid": "peek",
        sx: wide ? { borderRadius: 3, bgcolor: "#16141d", backgroundImage: "none" } : {
          m: 0, width: "100%", maxWidth: "100%", maxHeight: "92dvh", borderRadius: "18px 18px 0 0", bgcolor: "#16141d", backgroundImage: "none",
          pb: "env(safe-area-inset-bottom)",
        },
      } as any}>
      {view && ("title" in view ? <TitlePeek t={view.title} /> : <CreditPeek c={view.credit} person={view.person} />)}
    </Dialog>
  );
}

/** "Starring: …" and "Director: …" / "Creators: …", like the line under a Netflix synopsis. */
function whoLines(info?: Info | null): [string, string][] {
  if (!info) return [];
  const out: [string, string][] = [];
  if (info.cast.length) out.push(["Starring", info.cast.slice(0, 3).map((p) => p.name).join(", ")]);
  const by = (job: string) => (info.crew || []).filter((p) => p.job?.split(", ").includes(job)).map((p) => p.name);
  const creators = by("Creator");
  const directors = by("Director");
  if (creators.length) out.push([creators.length > 1 ? "Creators" : "Creator", creators.slice(0, 3).join(", ")]);
  else if (directors.length) out.push([directors.length > 1 ? "Directors" : "Director", directors.slice(0, 2).join(", ")]);
  return out;
}

function Body({ pic, id, name, meta, overview, loading, who, note, children }: {
  id?: string;
  pic: ReactNode; name: string; meta?: string; overview?: string; loading?: boolean; who: [string, string][]; note?: string; children?: ReactNode;
}) {
  return (
    <>
      <Box data-title={id} sx={{ position: "relative", aspectRatio: "16 / 9", bgcolor: "#1d1a27", overflow: "hidden" }}>
        {pic}
        <Box sx={{ position: "absolute", inset: 0, background: "linear-gradient(0deg, #16141d 0%, transparent 45%)" }} />
        <IconButton data-nav data-nav-autofocus={!children || undefined} autoFocus={!children} data-testid="peek-close" aria-label="Close" onClick={() => closePeek()}
          sx={{ position: "absolute", top: 10, right: 10, bgcolor: "rgba(0,0,0,0.6)", color: "#fff", "&:hover, &:focus-visible": { bgcolor: "rgba(0,0,0,0.8)", outline: "2px solid #fff" } }}>
          <CloseRounded />
        </IconButton>
      </Box>
      <Box sx={{ px: { xs: 2, sm: 3 }, pb: { xs: 3, sm: 3.5 }, mt: { xs: -1, sm: -2 }, position: "relative" }}>
        <Typography component="h2" data-testid="peek-title" sx={{ ...titleType(name), fontSize: { xs: 34, sm: 42 } }}>{name}</Typography>
        {meta && <Typography data-testid="peek-meta" sx={{ mt: 0.75, color: "rgba(255,255,255,0.7)", fontWeight: 600, fontSize: 14 }}>{meta}</Typography>}
        {note && <Typography data-testid="peek-note" sx={{ mt: 0.5, color: "#ffd36e", fontWeight: 700, fontSize: 13 }}>{note}</Typography>}
        {children && <Box sx={{ display: "flex", gap: 1.25, mt: 2, flexWrap: "wrap" }}>{children}</Box>}
        {overview ? (
          <Typography data-testid="peek-overview" sx={{ mt: 2, fontSize: { xs: 15, sm: 16 }, lineHeight: 1.55, color: "rgba(255,255,255,0.9)" }}>{overview}</Typography>
        ) : loading ? (
          <TextShapes label="Loading the story" />
        ) : null}
        {who.map(([label, names]) => (
          <Typography key={label} sx={{ mt: 1, fontSize: 13.5, color: "rgba(255,255,255,0.65)" }}>
            <Box component="span" sx={{ color: "rgba(255,255,255,0.45)" }}>{label}: </Box>{names}
          </Typography>
        ))}
      </Box>
    </>
  );
}

function TitlePeek({ t }: { t: Title }) {
  const { url, fallback, info } = usePicture(t, titleVideo(t), false);
  const looking = useTmdb((s) => s.status !== "off" && s.status !== "badkey" && !(t.id in s.matches));
  return (
    <Body id={t.id} pic={<Img url={url} fallback={fallback} name={t.name} big bare />} name={t.name} meta={infoLine(t, info)} overview={info?.overview}
      loading={tmdbOn() && looking && t.cat !== "unsorted"} who={whoLines(info)}>
      <Button data-nav data-nav-autofocus autoFocus data-testid="peek-play" onClick={() => closePeek(() => playTitle(t))} startIcon={<PlayArrowRounded sx={{ fontSize: "26px !important" }} />}
        sx={{ flex: { xs: "1 1 100%", sm: "0 0 auto" }, px: 3, py: 1.1, fontSize: 16, bgcolor: "#fff", color: "#000", "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.82)" } }}>
        {playLabel(t)}
      </Button>
      <Button data-nav data-testid="peek-more" onClick={() => closePeek(() => go({ name: "title", id: t.id }))} startIcon={<InfoOutlined />}
        sx={{ flex: { xs: "1 1 100%", sm: "0 0 auto" }, px: 3, py: 1.1, fontSize: 16, bgcolor: "rgba(255,255,255,0.1)", color: "#fff", "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.18)", outline: "2px solid #fff" } }}>
        {t.kind === "show" ? "Episodes & info" : "More info"}
      </Button>
      <MyListButton title={t} testid="peek-mylist" sx={{ flex: { xs: "1 1 100%", sm: "0 0 auto" }, px: 3, py: 1.1, fontSize: 16, bgcolor: "rgba(255,255,255,0.1)", "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.18)", outline: "2px solid #fff" } }} />
    </Body>
  );
}

/** Something that isn't in the library (from a person's page): its info from TMDB. */
function CreditPeek({ c, person }: { c: Credit; person?: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setInfo(null);
    setFailed(false);
    loadInfo({ type: c.type, id: c.id }).then((i) => live && setInfo(i), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [c.type, c.id]);
  const pic = img(info?.backdrop || c.backdrop, "w780") || img(c.poster, "w500");
  const meta = [
    info?.year ?? c.year,
    info?.rating && `★ ${info.rating.toFixed(1)}`,
    info?.genres.slice(0, 2).join(", ") || undefined,
    c.type === "movie" ? info?.runtime && fmtDuration(info.runtime * 60) : info?.seasons && `${info.seasons} season${info.seasons === 1 ? "" : "s"}`,
    c.type === "movie" ? "Movie" : "TV series",
  ].filter(Boolean).join(" · ");
  return (
    <Body pic={<Img url={pic} name={c.title} big bare />} name={info?.title || c.title} meta={meta} loading={!info && !failed}
      overview={info?.overview || (failed ? "Couldn't load the description." : undefined)} who={whoLines(info)}
      note={[person && c.role ? `${person}: ${c.role}` : c.role, "Not in your library"].filter(Boolean).join(" · ")} />
  );
}
