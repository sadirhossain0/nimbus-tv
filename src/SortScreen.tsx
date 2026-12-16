/** "Sort downloads": what's waiting with the best guess for each, and what was sorted automatically (Undo). */
import { plainText } from "@core/plainError";
import { CheckBoxOutlineBlankRounded, CheckBoxRounded, DriveFileMoveRounded, MovieRounded, TvRounded, UndoRounded } from "@mui/icons-material";
import { Box, Button, Dialog, DialogTitle, List, ListItemButton, ListItemText, Typography } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTitles } from "./data";
import { CATS, type Title, type Video } from "./model";
import { go } from "./nav";
import { fileVideo, guessNow, leaveIt, setSortPref, settle, sortedAutomatically, undoSort, useGuesses, useSortPref, waiting, type Guess, type SortCat } from "./organize";
import { parseName } from "./parse";
import { img, useTmdb } from "./tmdb";
import { GUTTER } from "./ui";

const catLabel = (c: SortCat) => CATS.find((x) => x.key === c)!.label;
const describe = (g: Guess) =>
  g.kind === "show"
    ? `${g.title} · Season ${g.season ?? 1}${g.episode !== undefined ? `, episode ${g.episode}` : ""}`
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

function WaitingRow({ v, g, titles, autofocus }: { v: Video; g: Guess | null | undefined; titles: Title[]; autofocus?: boolean }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [picking, setPicking] = useState(false);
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
  return (
    <Box ref={row} data-testid="sort-item" data-file={v.file.name} sx={{ display: "flex", gap: 2, py: 2, borderBottom: "1px solid", borderColor: "divider", alignItems: "flex-start" }}>
      <Box sx={{ position: "relative", width: 64, flexShrink: 0, aspectRatio: "2/3", borderRadius: 1.5, overflow: "hidden", bgcolor: "rgba(255,255,255,0.06)", display: "grid", placeItems: "center", color: "text.secondary" }}>
        {g?.poster ? <Box component="img" src={img(g.poster, "w185")} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} /> : g?.kind === "show" ? <TvRounded /> : <MovieRounded />}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography data-testid="sort-guess" sx={{ fontWeight: 800 }}>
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
        {err && <Typography variant="body2" sx={{ color: "#ff8a80", mt: 0.5 }}>{err}</Typography>}
        <Box sx={{ display: "flex", gap: 1, mt: 1.25, flexWrap: "wrap" }}>
          {g && (
            <Button ref={yes} data-nav data-nav-autofocus={autofocus || undefined} data-testid="sort-yes" disabled={!!busy} variant="contained" onClick={() => file({ ...g, sure: true })}>
              {busy || `File it in ${catLabel(g.cat)}`}
            </Button>
          )}
          <Button data-nav data-nav-autofocus={(autofocus && !g) || undefined} data-testid="sort-other" disabled={!!busy} startIcon={<DriveFileMoveRounded />} onClick={() => setPicking(true)} sx={btn}>
            {g ? "Something else…" : "Movie / Series / Anime…"}
          </Button>
          <Button data-nav data-testid="sort-leave" disabled={!!busy} onClick={() => run("…", () => leaveIt(v))} sx={btn}>Leave it here</Button>
        </Box>
      </Box>
      <Dialog open={picking} onClose={() => setPicking(false)} PaperProps={{ "data-nav-layer": true } as any}>
        <DialogTitle>What is “{v.file.name}”?</DialogTitle>
        <List>
          {CATS.map((c, i) => {
            const as = asCat(v, g, c.key);
            return (
              <ListItemButton key={c.key} data-nav data-nav-autofocus={i === 0 || undefined} data-testid={`sort-as-${c.key}`} onClick={() => {
                setPicking(false);
                file(as);
              }}>
                <ListItemText primary={c.label} secondary={describe(as)} />
              </ListItemButton>
            );
          })}
        </List>
      </Dialog>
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

export function SortDownloads() {
  const titles = useTitles();
  const raw = useGuesses((s) => s.guesses);
  const matches = useTmdb((s) => s.matches);
  const auto = useSortPref((s) => s.on);
  const list = useMemo(() => waiting(titles), [titles]);
  const sorted = useMemo(() => sortedAutomatically(titles).slice(0, 60), [titles]);
  // Sure or not, given what's in the library now (a new show, without TMDB, asks).
  const guesses = useMemo(() => {
    const out: Record<string, Guess | null> = {};
    for (const [k, g] of Object.entries(raw)) out[k] = g && settle(g, titles, matches);
    return out;
  }, [raw, titles, matches]);
  const ready = list.filter((v) => guesses[v.file.key]?.sure);
  // The remote starts on the first row with a guess (else the first row).
  const focusKey = (list.find((v) => guesses[v.file.key]) || list[0])?.file.key;
  const [filing, setFiling] = useState(false);
  // Don't wait for the background: work out what's on screen now.
  const keys = list.map((v) => v.file.key).join("|");
  useEffect(() => {
    guessNow(list);
  }, [keys]);
  return (
    <Box data-testid="sort-screen" sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10, maxWidth: 980 }}>
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: 2 }}>Sort downloads</Typography>
      <Toggle on={auto} onClick={() => setSortPref(!auto)} />
      <Box sx={{ display: "flex", alignItems: "center", gap: 2, mt: 4, mb: 1, flexWrap: "wrap" }}>
        <Typography variant="h6" sx={{ flex: 1 }} data-testid="sort-waiting-count">
          {list.length ? `Waiting for a look (${list.length})` : "Nothing waiting"}
        </Typography>
        {!auto && ready.length > 1 && (
          <Button data-nav data-testid="sort-all" variant="outlined" disabled={filing} onClick={async () => {
            setFiling(true);
            for (const v of ready) await fileVideo(v, guesses[v.file.key]!, titles, matches).catch(() => {});
            setFiling(false);
          }}>{filing ? "Filing…" : `File the ${ready.length} sure ones`}</Button>
        )}
      </Box>
      {list.length === 0 && (
        <Typography color="text.secondary">Downloads that can't be sorted automatically show up here.</Typography>
      )}
      {list.map((v) => <WaitingRow key={v.file.key} v={v} g={guesses[v.file.key]} titles={titles} autofocus={v.file.key === focusKey} />)}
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
