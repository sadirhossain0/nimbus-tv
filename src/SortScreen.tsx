/** "Sort downloads": what's waiting with the best guess for each, and what was sorted automatically (Undo). */
import { plainText } from "@core/plainError";
import { CheckBoxOutlineBlankRounded, CheckBoxRounded, DriveFileMoveRounded, ExpandLessRounded, ExpandMoreRounded, IndeterminateCheckBoxRounded, MovieRounded, StopRounded, TvRounded, UndoRounded } from "@mui/icons-material";
import { Box, Button, Dialog, DialogTitle, LinearProgress, List, ListItemButton, ListItemText, Typography } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTitles } from "./data";
import { CATS, type Title, type Video } from "./model";
import { go } from "./nav";
import { fileMany, fileVideo, guessNow, leaveIt, leaveMany, setSortPref, settle, sortedAutomatically, stopMany, undoMany, undoSort, useBatch, useGuesses, useSortPref, waiting, type Guess, type SortCat } from "./organize";
import { parseName } from "./parse";
import { groupWaiting, memberGuess, planSuggested, skippedText, type Group } from "./sortBatch";
import { img, loadSeasons, useTmdb } from "./tmdb";
import { GUTTER } from "./ui";

const catLabel = (c: SortCat) => CATS.find((x) => x.key === c)!.label;
const seasonText = (g: Guess) => (g.seasonAsk ? `Season ?${g.part ? ` (“${g.part}”)` : ""}` : g.seasonName && !/^season \d+$/i.test(g.seasonName) ? `Season ${g.season ?? 1} · ${g.seasonName}` : `Season ${g.season ?? 1}`);
const describe = (g: Guess) =>
  g.kind === "show"
    ? `${g.title} · ${seasonText(g)}${g.episode !== undefined ? `, episode ${g.episode}` : ""}`
    : `${g.title}${g.year ? ` (${g.year})` : ""}`;

/** The guess for a video filed as `cat` by hand (keeping what the name says). */
function asCat(v: Video, g: Guess | null | undefined, cat: SortCat): Guess {
  const p = parseName(v.file.name);
  const sameKind = g && (g.kind === "movie") === (cat === "movies");
  const base = sameKind ? g! : undefined;
  if (cat === "movies") return { kind: "movie", cat, title: base?.title || p.title || v.file.name, year: base?.year ?? p.year, tm: base?.tm, sure: true };
  return { kind: "show", cat, title: base?.title || p.title || v.file.name, year: base?.year, season: p.season ?? 1, episode: p.episode, episodeName: p.episodeName, tm: base?.tm, sure: true };
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <Button data-nav data-testid="pref-auto-sort" aria-pressed={on} onClick={onClick} startIcon={on ? <CheckBoxRounded /> : <CheckBoxOutlineBlankRounded />}
      sx={{ display: "flex", justifyContent: "flex-start", alignItems: "flex-start", textAlign: "left", width: "100%", color: "text.primary", py: 1.25, px: 1.5, borderRadius: 2,
        "& .MuiButton-startIcon": { mt: "2px", color: on ? "primary.main" : "text.secondary" } }}>
      <Box>
        <Typography sx={{ fontWeight: 700 }}>Sort downloads automatically</Typography>
        <Typography variant="body2" color="text.secondary">
          Videos that arrive in the top folder or /Downloads (the downloader bot, Telegram chats, Nimbus) go into Movies, TV Series or Anime
          when their name and TMDB clearly agree. The rest wait here.
        </Typography>
      </Box>
    </Button>
  );
}

const btn = { bgcolor: "rgba(255,255,255,0.08)", color: "#fff" } as const;

/** A checkbox the remote can reach. `state`: "all", "some" or "none". */
function Check({ state, onClick, label, testid }: { state: "all" | "some" | "none"; onClick: () => void; label: string; testid: string }) {
  const Icon = state === "all" ? CheckBoxRounded : state === "some" ? IndeterminateCheckBoxRounded : CheckBoxOutlineBlankRounded;
  return (
    <Button data-nav data-testid={testid} aria-pressed={state === "all"} aria-label={label} onClick={onClick}
      sx={{ minWidth: 0, p: 0.75, borderRadius: 1.5, color: state === "none" ? "text.secondary" : "primary.main", flexShrink: 0, alignSelf: "center" }}>
      <Icon sx={{ transition: "transform var(--go-fast)", ".Mui-focusVisible &": { transform: "scale(1.12)" } }} />
    </Button>
  );
}

/** Which season: TMDB's list when the show is known, else 1 to 30. */
function SeasonDialog({ open, tm, part, onPick, onClose }: { open: boolean; tm?: number; part?: string; onPick: (n: number) => void; onClose: () => void }) {
  const [list, setList] = useState<{ n: number; name: string; episodes: number }[] | null>(null);
  useEffect(() => {
    if (!open || !tm) return;
    loadSeasons(tm).then((l) => setList(l.filter((x) => x.n > 0))).catch(() => setList(null));
  }, [open, tm]);
  const rows = list?.length ? list : Array.from({ length: 30 }, (_, i) => ({ n: i + 1, name: "", episodes: 0 }));
  return (
    <Dialog open={open} onClose={onClose} PaperProps={{ "data-nav-layer": true, sx: { maxHeight: "80vh" } } as any}>
      <DialogTitle>Which season{part ? ` is “${part}”` : ""}?</DialogTitle>
      <List sx={{ overflowY: "auto" }}>
        {rows.map((x, i) => (
          <ListItemButton key={x.n} data-nav data-nav-autofocus={i === 0 || undefined} data-testid={`sort-season-${x.n}`} onClick={() => onPick(x.n)}>
            <ListItemText primary={`Season ${x.n}${x.name && !/^season \d+$/i.test(x.name) ? ` · ${x.name}` : ""}`} secondary={x.episodes ? `${x.episodes} episodes` : undefined} />
          </ListItemButton>
        ))}
      </List>
    </Dialog>
  );
}

/** Movie / TV series / Anime for `videos`, then (a show whose season is in question) which season. */
function FileAsDialog({ open, videos, guesses, onDone, onClose }: {
  open: boolean; videos: Video[]; guesses: Record<string, Guess | null | undefined>; onDone: (items: { v: Video; g: Guess }[]) => void; onClose: () => void;
}) {
  const [cat, setCat] = useState<SortCat | null>(null);
  useEffect(() => { if (open) setCat(null); }, [open]);
  const first = videos[0] && guesses[videos[0].file.key];
  const asked = videos.filter((v) => guesses[v.file.key]?.seasonAsk);
  const finish = (c: SortCat, season?: number) => {
    onDone(videos.map((v) => {
      const g = asCat(v, guesses[v.file.key], c);
      return { v, g: season !== undefined && guesses[v.file.key]?.seasonAsk ? memberGuess(g, v, guesses[v.file.key], season) : g };
    }));
  };
  return (
    <>
      <Dialog open={open && !cat} onClose={onClose} PaperProps={{ "data-nav-layer": true } as any}>
        <DialogTitle>{videos.length === 1 ? `What is “${videos[0].file.name}”?` : `File ${videos.length} videos as…`}</DialogTitle>
        <List>
          {CATS.map((c, i) => (
            <ListItemButton key={c.key} data-nav data-nav-autofocus={i === 0 || undefined} data-testid={`sort-as-${c.key}`} onClick={() => {
              if (c.key !== "movies" && asked.length) setCat(c.key);
              else finish(c.key);
            }}>
              <ListItemText primary={c.label} secondary={videos.length === 1 ? describe(asCat(videos[0], first, c.key)) : undefined} />
            </ListItemButton>
          ))}
        </List>
      </Dialog>
      <SeasonDialog open={open && !!cat} tm={asked[0] && guesses[asked[0].file.key]?.tm} part={asked[0] && guesses[asked[0].file.key]?.part}
        onPick={(n) => finish(cat!, n)} onClose={onClose} />
    </>
  );
}

function Poster({ g, size = 64 }: { g: Guess | null | undefined; size?: number }) {
  return (
    <Box sx={{ width: size, flexShrink: 0, aspectRatio: "2/3", borderRadius: 1.5, overflow: "hidden", bgcolor: "rgba(255,255,255,0.06)", display: "grid", placeItems: "center", color: "text.secondary" }}>
      {g?.poster ? <Box component="img" src={img(g.poster, "w185")} alt="" loading="lazy" sx={{ width: "100%", height: "100%", objectFit: "cover", animation: "sortFade var(--go-mid)" }} /> : g?.kind === "show" ? <TvRounded /> : <MovieRounded />}
    </Box>
  );
}

interface RowProps {
  v: Video; g: Guess | null | undefined; titles: Title[]; autofocus?: boolean;
  selecting: boolean; selected: boolean; onSelect: () => void; failed?: string; locked: boolean;
}

function WaitingRow({ v, g, titles, autofocus, selecting, selected, onSelect, failed, locked }: RowProps) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [picking, setPicking] = useState(false);
  const [season, setSeason] = useState(false);
  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setErr("");
    try {
      await fn();
    } catch (e: any) {
      setErr(plainText(e));
      setBusy("");
    }
  };
  const file = (guess: Guess) => run("Filing…", () => fileVideo(v, guess, titles, useTmdb.getState().matches));
  // The first row's "File it" takes the remote's focus once its guess is ready (unless you've moved on).
  const yes = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const a = document.activeElement;
    // (Not when you've moved on: only from nowhere, or from a row that has no "File it".)
    const inRow = a?.closest("[data-testid=sort-item]"); // (no :has(): older TV browsers lack it)
    const idle = !a || a === document.body || row.current?.contains(a) || (!!inRow && !inRow.querySelector("[data-testid=sort-yes]"));
    if (autofocus && g && idle) yes.current?.focus();
  }, [autofocus, !!g]);
  const off = !!busy || locked;
  return (
    <Box ref={row} data-testid="sort-item" data-file={v.file.name} sx={{ display: "flex", gap: 2, py: 2, borderBottom: "1px solid", borderColor: "divider", alignItems: "flex-start", animation: "sortIn var(--go-mid) both" }}>
      {selecting && <Check state={selected ? "all" : "none"} onClick={onSelect} label={`Select ${v.file.name}`} testid="sort-check" />}
      <Poster g={g} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography data-testid="sort-guess" sx={{ fontWeight: 800, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", wordBreak: "break-word" }}>
          {g === undefined ? "Working it out…" : g ? describe(g) : "Not sure what this is"}
        </Typography>
        {g && (
          <Typography variant="body2" sx={{ mt: 0.25 }}>
            → {catLabel(g.cat)}
            {g.via && <Box component="span" sx={{ color: "text.secondary" }} data-testid="sort-via"> · Found from {g.via}</Box>}
            {g.why && <Box component="span" sx={{ color: "text.secondary" }}> · {g.why}</Box>}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary" noWrap title={v.file.name} sx={{ mt: 0.25 }}>{v.file.name}</Typography>
        {(err || failed) && <Typography variant="body2" data-testid="sort-failed" sx={{ color: "#ff8a80", mt: 0.5 }}>{err || `Couldn't file it: ${failed}`}</Typography>}
        {!selecting && (
          <Box sx={{ display: "flex", gap: 1, mt: 1.25, flexWrap: "wrap" }}>
            {g && !g.seasonAsk && (
              <Button ref={yes} data-nav data-nav-autofocus={autofocus || undefined} data-testid="sort-yes" disabled={off} variant="contained" onClick={() => file({ ...g, sure: true })}>
                {busy || `File it in ${catLabel(g.cat)}`}
              </Button>
            )}
            {g?.seasonAsk && (
              <Button data-nav data-nav-autofocus={autofocus || undefined} data-testid="sort-pick-season" disabled={off} variant="contained" onClick={() => setSeason(true)}>
                {busy || "Choose season…"}
              </Button>
            )}
            <Button data-nav data-nav-autofocus={(autofocus && !g) || undefined} data-testid="sort-other" disabled={off} startIcon={<DriveFileMoveRounded />} onClick={() => setPicking(true)} sx={btn}>
              {g ? "Something else…" : "Movie / Series / Anime…"}
            </Button>
            <Button data-nav data-testid="sort-leave" disabled={off} onClick={() => run("…", () => leaveIt(v))} sx={btn}>Leave it here</Button>
          </Box>
        )}
      </Box>
      <FileAsDialog open={picking} videos={[v]} guesses={{ [v.file.key]: g }} onClose={() => setPicking(false)}
        onDone={([it]) => { setPicking(false); file(it.g); }} />
      {g && <SeasonDialog open={season} tm={g.tm} part={g.part} onClose={() => setSeason(false)}
        onPick={(n) => { setSeason(false); file(memberGuess(g, v, g, n)); }} />}
    </Box>
  );
}

/** One show and season: "Pokémon · Season 12 · DP: Galactic Battles", 53 episodes, acted on together. */
function GroupRow({ grp, titles, guesses, selecting, sel, toggle, failed, locked, autofocus }: {
  grp: Group; titles: Title[]; guesses: Record<string, Guess | null | undefined>; selecting: boolean; sel: Set<string>;
  toggle: (keys: string[], on: boolean) => void; failed: Record<string, string>; locked: boolean; autofocus?: boolean;
}) {
  const g = grp.guess!;
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [season, setSeason] = useState(false);
  const keys = grp.videos.map((v) => v.file.key);
  const n = keys.filter((k) => sel.has(k)).length;
  const state = n === 0 ? "none" : n === keys.length ? "all" : "some";
  const eps = grp.videos.map((v) => guesses[v.file.key]?.episode).filter((e): e is number => e !== undefined).sort((a, b) => a - b);
  const range = eps.length ? (eps[0] === eps[eps.length - 1] ? `episode ${eps[0]}` : `episodes ${eps[0]}–${eps[eps.length - 1]}`) : "";
  const fileAll = (items: { v: Video; g: Guess }[]) => fileMany(items, titles);
  const asGroup = (seasonN?: number) => grp.videos.map((v) => ({ v, g: memberGuess(g, v, guesses[v.file.key], seasonN) }));
  const nFailed = keys.filter((k) => failed[k]).length;
  return (
    <Box data-testid="sort-group" data-show={g.title} sx={{ py: 2, borderBottom: "1px solid", borderColor: "divider", animation: "sortIn var(--go-mid) both" }}>
      <Box sx={{ display: "flex", gap: 2, alignItems: "flex-start" }}>
        {selecting && <Check state={state} onClick={() => toggle(keys, state !== "all")} label={`Select all ${keys.length} episodes of ${g.title}`} testid="sort-group-check" />}
        <Poster g={g} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography data-testid="sort-group-title" sx={{ fontWeight: 800, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", wordBreak: "break-word" }}>{g.title} · {seasonText(g)}</Typography>
          <Typography variant="body2" sx={{ mt: 0.25 }}>
            {grp.videos.length} episodes{range ? ` (${range})` : ""} → {catLabel(g.cat)}
            {g.why && <Box component="span" sx={{ color: "text.secondary" }}> · {g.why}</Box>}
          </Typography>
          {nFailed > 0 && <Typography variant="body2" sx={{ color: "#ff8a80", mt: 0.5 }}>{nFailed} couldn't be filed: open the list to see why</Typography>}
          {!selecting && (
            <Box sx={{ display: "flex", gap: 1, mt: 1.25, flexWrap: "wrap" }}>
              {!g.seasonAsk ? (
                <Button data-nav data-nav-autofocus={autofocus || undefined} data-testid="sort-group-yes" disabled={locked} variant="contained" onClick={() => fileAll(asGroup())}>
                  File all {grp.videos.length} in {catLabel(g.cat)}
                </Button>
              ) : (
                <Button data-nav data-nav-autofocus={autofocus || undefined} data-testid="sort-group-season" disabled={locked} variant="contained" onClick={() => setSeason(true)}>Choose season…</Button>
              )}
              <Button data-nav data-testid="sort-group-other" disabled={locked} startIcon={<DriveFileMoveRounded />} onClick={() => setPicking(true)} sx={btn}>Something else…</Button>
              <Button data-nav data-testid="sort-group-leave" disabled={locked} onClick={() => leaveMany(grp.videos)} sx={btn}>Leave them here</Button>
            </Box>
          )}
          <Button data-nav data-testid="sort-group-open" aria-expanded={open} onClick={() => setOpen(!open)} endIcon={open ? <ExpandLessRounded /> : <ExpandMoreRounded />}
            sx={{ mt: 1, px: 1, color: "text.secondary" }}>{open ? "Hide episodes" : "Show episodes"}</Button>
        </Box>
      </Box>
      {open && (
        <Box sx={{ pl: { xs: 0, md: selecting ? 13 : 10 }, mt: 0.5, animation: "sortFade var(--go-mid)" }}>
          {grp.videos.map((v) => {
            const eg = guesses[v.file.key];
            return (
              <Box key={v.file.key} data-testid="sort-ep" data-file={v.file.name} sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.5 }}>
                {selecting && <Check state={sel.has(v.file.key) ? "all" : "none"} onClick={() => toggle([v.file.key], !sel.has(v.file.key))} label={`Select ${v.file.name}`} testid="sort-ep-check" />}
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" noWrap title={v.file.name}>
                    {eg?.episode !== undefined ? `Episode ${eg.episode} · ` : ""}<Box component="span" sx={{ color: "text.secondary" }}>{v.file.name}</Box>
                  </Typography>
                  {failed[v.file.key] && <Typography variant="caption" sx={{ color: "#ff8a80" }}>Couldn't file it: {failed[v.file.key]}</Typography>}
                </Box>
              </Box>
            );
          })}
        </Box>
      )}
      <FileAsDialog open={picking} videos={grp.videos} guesses={guesses} onClose={() => setPicking(false)}
        onDone={(items) => { setPicking(false); fileAll(items); }} />
      <SeasonDialog open={season} tm={g.tm} part={g.part} onClose={() => setSeason(false)}
        onPick={(s) => { setSeason(false); fileAll(asGroup(s)); }} />
    </Box>
  );
}

/** "Filing 37 of 233" with Stop; then what happened, with one Undo for the whole batch. */
function BatchPanel() {
  const b = useBatch();
  const stop = useRef<HTMLButtonElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const wasRunning = useRef(false);
  // Rows vanish as they're filed: the remote's focus waits on Stop, then on Undo (never lost).
  useEffect(() => {
    if (b.running && !wasRunning.current) stop.current?.focus();
    if (!b.running && wasRunning.current) (undo.current || stop.current)?.focus();
    wasRunning.current = b.running;
  }, [b.running]);
  const [hidden, setHidden] = useState(false);
  useEffect(() => { if (b.running) setHidden(false); }, [b.running]);
  if (!b.total || hidden) return null;
  const verb = b.undoing ? "Putting back" : "Filing";
  const filedN = b.filed.length;
  const failedN = b.failed.length;
  return (
    <Box data-testid="sort-batch" role="status" aria-live="polite"
      sx={{ position: "sticky", top: "calc(var(--chrome-top, 0px) + 12px)", zIndex: 3, my: 2, p: 2, borderRadius: 3, bgcolor: "rgba(28,28,34,0.92)", backdropFilter: "blur(12px)", border: "1px solid", borderColor: "divider", animation: "sortIn var(--go-mid) both" }}>
      {b.running ? (
        <>
          <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
            <Typography sx={{ flex: 1, fontWeight: 700 }} data-testid="sort-batch-text">
              {b.waiting ? `Telegram asked to wait: ${b.waiting} s` : b.stopping ? "Stopping after this one…" : `${verb} ${Math.min(b.done + 1, b.total)} of ${b.total}`}
            </Typography>
            <Button ref={stop} data-nav data-testid="sort-stop" startIcon={<StopRounded />} disabled={b.stopping} onClick={stopMany} sx={btn}>Stop</Button>
          </Box>
          <LinearProgress variant="determinate" value={(b.done / b.total) * 100} sx={{ mt: 1.5, height: 4, borderRadius: 2, "& .MuiLinearProgress-bar": { transition: "transform var(--go-mid)" } }} />
        </>
      ) : (
        <Box sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
          <Box sx={{ flex: 1, minWidth: 200 }}>
            <Typography sx={{ fontWeight: 700 }} data-testid="sort-batch-text">
              {b.kind === "undo" ? `Put back ${b.done - failedN} of ${b.total}` : b.kind === "leave" ? `Left ${b.done - failedN} where they are` : `Filed ${filedN} of ${b.total}`}
              {failedN ? ` · ${failedN} couldn't be filed` : ""}
            </Typography>
            {b.stopped && <Typography variant="body2" sx={{ color: "#ff8a80" }}>Stopped: {b.stopped}</Typography>}
            {b.skipped && <Typography variant="body2" color="text.secondary" data-testid="sort-skipped">{b.skipped}</Typography>}
          </Box>
          {filedN > 0 && <Button ref={undo} data-nav data-testid="sort-undo-all" startIcon={<UndoRounded />} onClick={undoMany} sx={btn}>Undo all {filedN}</Button>}
          <Button data-nav data-testid="sort-batch-close" onClick={() => setHidden(true)} sx={{ color: "text.secondary" }}>Close</Button>
        </Box>
      )}
    </Box>
  );
}

export function SortDownloads() {
  const titles = useTitles();
  const raw = useGuesses((s) => s.guesses);
  const matches = useTmdb((s) => s.matches);
  const auto = useSortPref((s) => s.on);
  const running = useBatch((s) => s.running);
  const failedList = useBatch((s) => s.failed);
  const list = useMemo(() => waiting(titles), [titles]);
  const sorted = useMemo(() => sortedAutomatically(titles).slice(0, 60), [titles]);
  // Sure or not, given what's in the library now (a new show, without TMDB, asks).
  const guesses = useMemo(() => {
    const out: Record<string, Guess | null> = {};
    for (const [k, g] of Object.entries(raw)) out[k] = g && settle(g, titles, matches);
    return out;
  }, [raw, titles, matches]);
  const groups = useMemo(() => groupWaiting(list, guesses), [list, guesses]);
  const failed = useMemo(() => Object.fromEntries(failedList.map((f) => [f.key, f.why])), [failedList]);
  // The remote starts on the first group with a guess (else the first).
  const focusKey = (groups.find((g) => g.guess) || groups[0])?.key;
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [fileAs, setFileAs] = useState(false);
  const [note, setNote] = useState("");
  // What's selected and still here (filed videos drop out by themselves).
  const sel = useMemo(() => new Set(list.map((v) => v.file.key).filter((k) => picked.has(k))), [list, picked]);
  const selVideos = useMemo(() => list.filter((v) => sel.has(v.file.key)), [list, sel]);
  const toggle = (keys: string[], on: boolean) => setPicked((p) => {
    const n = new Set(p);
    for (const k of keys) on ? n.add(k) : n.delete(k);
    return n;
  });
  const allOn = list.length > 0 && sel.size === list.length;
  // Don't wait for the background: work out what's on screen now.
  const keys = list.map((v) => v.file.key).join("|");
  useEffect(() => {
    guessNow(list);
  }, [keys]);
  const fileSuggested = async () => {
    let plan = planSuggested(selVideos, guesses);
    if (plan.pending) {
      // Still being worked out: finish those first, rather than count them as "no guess".
      setNote(`Working out ${plan.pending} first…`);
      await guessNow(selVideos);
      const now = useGuesses.getState().guesses;
      const latest: Record<string, Guess | null | undefined> = {};
      for (const v of selVideos) { const g = now[v.file.key]; latest[v.file.key] = g && settle(g, titles, useTmdb.getState().matches); }
      plan = planSuggested(selVideos, latest);
      setNote("");
    }
    await fileMany(plan.items, titles, skippedText({ noGuess: plan.noGuess + plan.pending, needSeason: plan.needSeason }));
  };
  return (
    <Box data-testid="sort-screen" sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10, maxWidth: 980,
      "@keyframes sortIn": { from: { opacity: 0, transform: "translateY(6px)" }, to: { opacity: 1, transform: "none" } },
      "@keyframes sortFade": { from: { opacity: 0 }, to: { opacity: 1 } },
      "@media (prefers-reduced-motion: reduce)": { "& *": { animation: "none !important", transition: "none !important" } } }}>
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: 2 }}>Sort downloads</Typography>
      <Toggle on={auto} onClick={() => setSortPref(!auto)} />
      <BatchPanel />
      <Box sx={{ display: "flex", alignItems: "center", gap: 2, mt: 4, mb: 1, flexWrap: "wrap" }}>
        <Typography variant="h6" sx={{ flex: 1 }} data-testid="sort-waiting-count">
          {list.length ? `Waiting for a look (${list.length})` : "Nothing waiting"}
        </Typography>
        {list.length > 1 && (
          <Button data-nav data-testid="sort-select" variant={selecting ? "contained" : "outlined"} disabled={running}
            onClick={() => { setSelecting(!selecting); if (selecting) setPicked(new Set()); }}>
            {selecting ? "Done" : "Select"}
          </Button>
        )}
      </Box>
      {list.length === 0 && (
        <Typography color="text.secondary">Downloads that can't be sorted automatically show up here.</Typography>
      )}
      {groups.map((grp) =>
        grp.videos.length > 1 && grp.guess
          ? <GroupRow key={grp.key} grp={grp} titles={titles} guesses={guesses} selecting={selecting} sel={sel} toggle={toggle} failed={failed} locked={running} autofocus={grp.key === focusKey} />
          : <WaitingRow key={grp.key} v={grp.videos[0]} g={guesses[grp.videos[0].file.key]} titles={titles} autofocus={grp.key === focusKey}
              selecting={selecting} selected={sel.has(grp.videos[0].file.key)} onSelect={() => toggle([grp.videos[0].file.key], !sel.has(grp.videos[0].file.key))}
              failed={failed[grp.videos[0].file.key]} locked={running} />,
      )}
      {selecting && (
        <Box data-testid="sort-bar" role="toolbar" aria-label="Selected videos"
          sx={{ position: "sticky", bottom: { xs: "calc(76px + env(safe-area-inset-bottom))", md: 24 }, zIndex: 5, mt: 2,
            display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", p: 1.5, borderRadius: 3,
            bgcolor: "rgba(28,28,34,0.94)", backdropFilter: "blur(14px)", border: "1px solid", borderColor: "divider", boxShadow: "0 12px 40px rgba(0,0,0,0.5)",
            animation: "sortIn var(--go-mid) both" }}>
          <Typography sx={{ fontWeight: 700, px: 1, mr: "auto" }} data-testid="sort-selected-count">{note || `${sel.size} selected`}</Typography>
          <Button data-nav data-testid="sort-select-all" onClick={() => setPicked(allOn ? new Set() : new Set(list.map((v) => v.file.key)))} sx={btn}>
            {allOn ? "Select none" : `Select all ${list.length}`}
          </Button>
          <Button data-nav data-testid="sort-file-suggested" variant="contained" disabled={!sel.size || running || !!note} onClick={fileSuggested}>File as suggested</Button>
          <Button data-nav data-testid="sort-file-as" disabled={!sel.size || running} onClick={() => setFileAs(true)} sx={btn}>File as…</Button>
          <Button data-nav data-testid="sort-leave-selected" disabled={!sel.size || running} onClick={() => leaveMany(selVideos)} sx={btn}>Leave here</Button>
        </Box>
      )}
      <FileAsDialog open={fileAs} videos={selVideos} guesses={guesses} onClose={() => setFileAs(false)}
        onDone={(items) => { setFileAs(false); fileMany(items, titles); }} />
      {sorted.length > 0 && (
        <>
          <Typography variant="h6" sx={{ mt: 5, mb: 1 }}>Sorted automatically</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Undo puts a video back where it arrived and leaves it there.</Typography>
          {sorted.map(({ t, v }) => <SortedRow key={v.file.key} t={t} v={v} />)}
        </>
      )}
    </Box>
  );
}

function SortedRow({ t, v }: { t: Title; v: Video }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <Box data-testid="sorted-item" data-file={v.file.name} sx={{ display: "flex", gap: 2, py: 1.5, borderBottom: "1px solid", borderColor: "divider", alignItems: "center" }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 700 }} noWrap>{t.name}{t.kind === "show" && v.episode !== undefined ? ` · S${v.season ?? 1} E${v.episode}` : t.year ? ` (${t.year})` : ""}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap title={v.file.name}>{v.file.name} → {v.file.folder}</Typography>
        {err && <Typography variant="body2" sx={{ color: "#ff8a80" }}>{err}</Typography>}
      </Box>
      <Button data-nav data-testid="sort-undo" disabled={busy} startIcon={<UndoRounded />} sx={btn} onClick={async () => {
        setBusy(true);
        setErr("");
        try {
          await undoSort(v);
        } catch (e: any) {
          setErr(plainText(e));
          setBusy(false);
        }
      }}>Undo</Button>
    </Box>
  );
}

/** Settings: the switch, and the way to the list. */
export function SortCard() {
  const titles = useTitles();
  const auto = useSortPref((s) => s.on);
  const n = useMemo(() => waiting(titles).length, [titles]);
  return (
    <Box data-testid="sort-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Sorting downloads</Typography>
      <Toggle on={auto} onClick={() => setSortPref(!auto)} />
      <Button data-nav data-testid="open-sort" sx={{ mt: 1 }} onClick={() => go({ name: "sort" })}>
        {n ? `Sort downloads (${n} waiting)` : "Sort downloads"}
      </Button>
    </Box>
  );
}

/** Home and Unsorted: how many downloads are waiting, and the way to sort them. */
export function SortBanner() {
  const titles = useTitles();
  const n = useMemo(() => waiting(titles).length, [titles]);
  if (!n) return null;
  return (
    <Box sx={{ px: GUTTER, mb: 2 }}>
      <Button data-nav data-testid="sort-banner" startIcon={<DriveFileMoveRounded />} onClick={() => go({ name: "sort" })}
        sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff", px: 2, py: 1, borderRadius: 2 }}>
        {n === 1 ? "1 download to sort" : `${n} downloads to sort`}
      </Button>
    </Box>
  );
}
