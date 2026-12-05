/**
 * Versions: a movie or episode stored more than once (1080p and 4K, a re-upload). On its page,
 * every copy with what it is ("4K · HDR · Blu-ray · HEVC"), which one plays on this device (the best
 * one it can play, or the one picked here) and removing a copy you don't need; and a page listing
 * them all, where byte-for-byte copies can be removed in one go.
 */
import { LayersRounded } from "@mui/icons-material";
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import { deleteForever, isShared, saveWatchProgress, useLibrary } from "@core/library";
import { useOffline } from "@core/offline";
import type { CloudFile } from "@core/types";
import { useMemo, useState } from "react";
import { useTitles } from "./data";
import { allVideos, copiesOf, episodeLabel, fmtDuration, ownProgress, versionKey, type Title, type Video } from "./model";
import { go, replace, useNav } from "./nav";
import { clearLocalProgress, saveLocalProgress } from "./progress";
import { activeId } from "./profiles";
import { moveMatch } from "./tmdb";
import { GUTTER } from "./ui";
import { chooseVersion, useVersionChoice } from "./versionChoice";
import { sameBytes, versionInfo } from "./versions";

const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

/**
 * Files that go with these copies: the videos, their subtitle files and artwork; never what any
 * other video in the library still uses (a subtitle file can match more than one video by name).
 */
export function copyFiles(going: Video[], titles: Title[], allFiles: CloudFile[]): CloudFile[] {
  const gone = new Set(going.map((v) => v.file.key));
  const staying = titles.flatMap(allVideos).filter((v) => !gone.has(v.file.key));
  const keepRefs = new Set(staying.flatMap((o) => [o.ref, o.file.key]));
  const keepSubs = new Set(staying.flatMap((o) => o.sidecars.map((s) => s.file.key)));
  const refs = new Set(going.flatMap((v) => [v.ref, v.file.key]).filter((r) => !keepRefs.has(r)));
  const out = [
    ...going.map((v) => v.file),
    ...going.flatMap((v) => v.sidecars.map((s) => s.file)).filter((f) => !keepSubs.has(f.key)),
    ...allFiles.filter((f) => f.parts[0]?.meta?.as && refs.has(f.parts[0].meta.as.of)),
  ];
  return [...new Map(out.map((f) => [f.key, f])).values()];
}

/** Byte-for-byte copies of another copy (uploaded twice): safe to remove without asking which. Keeps the one that plays, else the oldest. */
export function exactExtras(main: Video): Video[] {
  const out: Video[] = [];
  // Only your own copies count: one shared with you can go any time, so it never stands in for yours.
  const left = copiesOf(main).filter((v) => !isShared(v.file));
  while (left.length) {
    const a = left.shift()!;
    const same = left.filter((b) => sameBytes(a.file, b.file));
    if (!same.length) continue;
    for (const b of same) left.splice(left.indexOf(b), 1);
    const group = [a, ...same];
    // sameBytes: all complete. The one that plays here stays, else the oldest.
    const keep = group.find((v) => v.file.key === main.file.key) || [...group].sort((x, y) => x.file.date - y.file.date || x.file.key.localeCompare(y.file.key))[0];
    out.push(...group.filter((v) => v !== keep));
  }
  return out;
}

/**
 * Remove copies of movies and episodes. Watching belongs to the movie: if the newest position was
 * kept with a copy that goes, it moves to the ones left. A movie known by a copy that goes takes the
 * id of the oldest one left (its match and this device's choice go with it).
 */
export async function removeCopies(items: { t: Title; main: Video; copy: Video }[], titles: Title[], allFiles: CloudFile[]) {
  items = items.filter((x) => !isShared(x.copy.file)); // shared with you: not yours to remove
  const going = new Set(items.map((x) => x.copy.file.key));
  const removing: Video[] = [];
  const moves: [string, string][] = [];
  for (const { t, main } of new Map(items.map((x) => [x.main.file.key + "|" + x.t.id, x])).values()) {
    const left = copiesOf(main).filter((c) => !going.has(c.file.key));
    if (!left.length) continue; // never the last copy here
    removing.push(...copiesOf(main).filter((c) => going.has(c.file.key)));
    // The newest position (of any copy): if only a copy that goes had it, it moves to the ones left.
    const p = main.progress;
    if (p && !left.some((o) => { const q = ownProgress(o); return q && (q.at || 0) >= (p.at || 0); })) {
      for (const o of left) saveLocalProgress(o.file.key, p.t, p.d);
      await saveWatchProgress(left[0].file, [p.t, p.d, Date.now()], activeId()).catch(() => {});
    }
    const key = versionKey(t, main);
    const chosen = useVersionChoice.getState().chosen[key];
    if (chosen && going.has(chosen)) chooseVersion(key, null);
    if (t.kind === "movie" && t.copyIds) {
      const oldest = [...left].sort((a, b) => a.file.date - b.file.date || a.file.key.localeCompare(b.file.key))[0];
      const to = t.copyIds[oldest.file.key];
      if (to && to !== t.id) moves.push([t.id, to]);
    }
  }
  if (!removing.length) return;
  const files = copyFiles(removing, titles, allFiles);
  for (const v of removing) clearLocalProgress(v.file.key);
  for (const [from, to] of moves) {
    await moveMatch(from, to);
    const chosen = useVersionChoice.getState().chosen[from];
    if (chosen) {
      chooseVersion(to, chosen);
      chooseVersion(from, null);
    }
  }
  await deleteForever(files);
  // On that movie's page: stay there under its new id.
  const top = useNav.getState().stack.at(-1);
  const move = top?.name === "title" ? moves.find(([from]) => from === top.id) : undefined;
  if (move) replace({ name: "title", id: move[1] });
}

function VersionRow({ t, main, v, onRemove, autofocus }: { t: Title; main: Video; v: Video; onRemove: () => void; autofocus?: boolean }) {
  const info = versionInfo(v.file);
  const key = versionKey(t, main);
  const picked = useVersionChoice((s) => s.chosen[key]);
  const downloaded = useOffline((s) => s.keys.has(v.file.key));
  const here = v.file.key === main.file.key;
  const dur = v.file.media?.dur;
  return (
    <Box data-testid="version" data-key={v.file.key} data-here={here ? "1" : "0"}
      sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.5, py: 1.5, borderBottom: "1px solid", borderColor: "divider" }}>
      <Box sx={{ flex: "1 1 260px", minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          <Typography sx={{ fontWeight: 700 }} data-testid="version-label">{info.label || "Video"}</Typography>
          {here && <Chip size="small" color="primary" data-testid="version-here" label={picked === v.file.key ? "Plays here · your pick" : "Plays here"} />}
        </Box>
        <Typography variant="body2" color="text.secondary">{[size(v.file.size), dur ? fmtDuration(dur) : "", downloaded ? "Downloaded" : ""].filter(Boolean).join(" · ")}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap title={v.file.name} sx={{ fontSize: 13 }}>{v.file.name}</Typography>
      </Box>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        <Button data-nav data-nav-autofocus={autofocus || undefined} data-testid="version-play" variant="outlined" onClick={() => go({ name: "player", titleId: t.id, key: v.file.key })}>Play</Button>
        {!here && <Button data-nav data-testid="version-pick" onClick={() => chooseVersion(key, v.file.key)}>Play this one here</Button>}
        {here && picked === v.file.key && <Button data-nav data-testid="version-auto" onClick={() => chooseVersion(key, null)}>Choose automatically</Button>}
        {isShared(v.file) ? <Chip size="small" variant="outlined" label="Shared with you" sx={{ alignSelf: "center" }} />
          : <Button data-nav data-testid="version-remove" color="error" onClick={onRemove}>Remove</Button>}
      </Box>
    </Box>
  );
}

/** Every copy of one movie or episode. */
export function VersionList({ t, main, autofocus }: { t: Title; main: Video; autofocus?: boolean }) {
  const allFiles = useLibrary((s) => s.files);
  const titles = useTitles();
  const [removing, setRemoving] = useState<Video | null>(null);
  const [error, setError] = useState("");
  const copies = copiesOf(main);
  const others = copies.length - 1;
  return (
    <Box data-testid="versions">
      {copies.map((v, i) => <VersionRow key={v.file.key} t={t} main={main} v={v} autofocus={autofocus && i === 0} onRemove={() => setRemoving(v)} />)}
      {error && <Typography color="warning.main" sx={{ mt: 1 }}>{error}</Typography>}
      <Dialog open={!!removing} onClose={() => setRemoving(null)} PaperProps={{ "data-nav-layer": true } as any}>
        <DialogTitle>Remove this version?</DialogTitle>
        <DialogContent>
          <Typography data-testid="remove-version-name" sx={{ fontWeight: 700, wordBreak: "break-all", mb: 1 }}>{removing?.file.name}</Typography>
          <Typography color="text.secondary">
            {removing ? [versionInfo(removing.file).label, size(removing.file.size)].filter(Boolean).join(" · ") : ""}. It's deleted from your Telegram with its own subtitles and
            artwork; the other {others === 1 ? "version stays" : `${others} versions stay`}, and so does where you are in it. This can't be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button data-nav data-nav-autofocus onClick={() => setRemoving(null)}>Cancel</Button>
          <Button data-nav data-testid="remove-version-confirm" color="error" variant="contained" onClick={async () => {
            const copy = removing!;
            setRemoving(null);
            setError("");
            try {
              await removeCopies([{ t, main, copy }], titles, allFiles);
            } catch (e: any) {
              setError(`Couldn't remove it: ${e?.message || e}`);
            }
          }}>Remove</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** A movie's page: its versions, when it has more than one. */
export function VersionsSection({ t }: { t: Title }) {
  const main = t.videos[0];
  if (t.kind !== "movie" || !main?.versions?.length) return null;
  return (
    <Box sx={{ mt: 3, maxWidth: 900 }} data-testid="versions-section">
      <Typography variant="h6">{copiesOf(main).length} versions</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>This device plays the best one it can, unless you pick one. Each device chooses for itself.</Typography>
      <VersionList t={t} main={main} />
    </Box>
  );
}

/** An episode stored more than once: a chip on its row that opens its versions. */
export function EpisodeVersions({ t, v }: { t: Title; v: Video }) {
  const [open, setOpen] = useState(false);
  if (!v.versions?.length) return null;
  return (
    <>
      <Chip data-nav clickable data-testid="episode-versions" icon={<LayersRounded />} label={`${copiesOf(v).length} versions`} onClick={() => setOpen(true)}
        sx={{ flexShrink: 0, "&:focus-visible": { outline: "3px solid #fff" } }} />
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="md" PaperProps={{ "data-nav-layer": true } as any}>
        <DialogTitle>{episodeLabel(v)} · {v.name}</DialogTitle>
        <DialogContent>
          <VersionList t={t} main={v} autofocus />
        </DialogContent>
        <DialogActions><Button data-nav onClick={() => setOpen(false)}>Close</Button></DialogActions>
      </Dialog>
    </>
  );
}

/** Every movie and episode with more than one copy. */
export function useVersioned() {
  const titles = useTitles();
  return useMemo(() => titles.flatMap((t) => t.videos.filter((v) => v.versions?.length).map((main) => ({ t, main }))), [titles]);
}

export function VersionsPage() {
  const slots = useVersioned();
  const titles = useTitles();
  const allFiles = useLibrary((s) => s.files);
  const exact = useMemo(() => slots.flatMap(({ t, main }) => exactExtras(main).map((copy) => ({ t, main, copy }))), [slots]);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState("");
  const freed = exact.reduce((n, x) => n + x.copy.file.size, 0);
  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10, maxWidth: 1000 }} data-testid="versions-page">
      <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 }, mb: 1 }}>Versions</Typography>
      <Typography sx={{ color: "text.secondary", mb: 3 }}>
        Movies and episodes you have more than one copy of. They show up once in your library; each device plays the best copy it can, or the one you pick.
      </Typography>
      {exact.length > 0 && (
        <Box data-testid="exact-copies" sx={{ p: 2.5, mb: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.05)", border: "1px solid", borderColor: "divider" }}>
          <Typography sx={{ fontWeight: 700 }}>{exact.length} exact cop{exact.length === 1 ? "y" : "ies"} · {size(freed)}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>The same file uploaded more than once. One of each stays.</Typography>
          <Button data-nav data-nav-autofocus data-testid="remove-exact" variant="contained" color="error" onClick={() => setConfirm(true)}>Remove exact copies</Button>
        </Box>
      )}
      {msg && <Typography sx={{ mb: 2 }} color="text.secondary" data-testid="versions-msg">{msg}</Typography>}
      {!slots.length ? (
        <Typography color="text.secondary" data-testid="versions-empty">Nothing stored twice.</Typography>
      ) : (
        slots.map(({ t, main }, i) => (
          <Box key={`${t.id}|${main.file.key}`} sx={{ mb: 3 }} data-testid="versions-item">
            <Typography variant="h6">{t.name}{t.kind === "show" ? ` · ${episodeLabel(main)}` : t.year ? ` (${t.year})` : ""}</Typography>
            <VersionList t={t} main={main} autofocus={!exact.length && i === 0} />
          </Box>
        ))
      )}
      <Dialog open={confirm} onClose={() => setConfirm(false)} fullWidth maxWidth="sm" PaperProps={{ "data-nav-layer": true } as any}>
        <DialogTitle>Remove {exact.length} exact cop{exact.length === 1 ? "y" : "ies"}?</DialogTitle>
        <DialogContent>
          <Typography color="text.secondary" sx={{ mb: 1.5 }}>Each is the same file as one that stays. Deleted from your Telegram; this can't be undone.</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {exact.map(({ copy }) => <li key={copy.file.key}><Typography variant="body2" sx={{ wordBreak: "break-all" }}>{copy.file.name} · {size(copy.file.size)}</Typography></li>)}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button data-nav data-nav-autofocus onClick={() => setConfirm(false)}>Cancel</Button>
          <Button data-nav data-testid="remove-exact-confirm" color="error" variant="contained" onClick={async () => {
            setConfirm(false);
            try {
              await removeCopies(exact, titles, allFiles);
              setMsg(`Removed ${exact.length} exact cop${exact.length === 1 ? "y" : "ies"}, ${size(freed)} freed.`);
            } catch (e: any) {
              setMsg(`Couldn't remove them: ${e?.message || e}`);
            }
          }}>Remove</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** Settings: how many things are stored twice, and the page to sort them out. */
export function VersionsCard() {
  const slots = useVersioned();
  return (
    <Box sx={{ mt: 5, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }} data-testid="versions-card">
      <Typography variant="h6">Versions</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
        {slots.length
          ? `${slots.length} movie${slots.length === 1 ? "" : "s and episodes"} stored more than once. Each shows up once; this device plays the best copy it can.`
          : "When you have a movie or episode more than once (1080p and 4K, say), it shows up once and each device plays the best copy it can."}
      </Typography>
      <Button data-nav variant="outlined" onClick={() => go({ name: "versions" })}>See versions</Button>
    </Box>
  );
}
