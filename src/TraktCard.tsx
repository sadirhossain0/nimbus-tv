/**
 * Trakt in the app: the Settings card (connect with a code, what's synced, Sync now), the
 * watchlist row on Home and the watchlist button on a title's page.
 */
import { BookmarkAddedRounded, BookmarkAddRounded } from "@mui/icons-material";
import { Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTitles } from "./data";
import type { Title } from "./model";
import { openTitle } from "./Peek";
import { Toggle } from "./SkipsCard";
import { useTmdb } from "./tmdb";
import { type DeviceCode, disconnectTrakt, finishSignIn, setOnWatchlist, setTraktPref, startSignIn, syncTrakt, traktAvailable, useTrakt } from "./trakt";
import { Card, Row } from "./ui";
import { MAIN, useProfiles } from "./profiles";

function SignIn({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  const titles = useTitles();
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!open) return;
    setCode(null);
    setError("");
    setQr("");
    const ac = new AbortController();
    abort.current = ac;
    (async () => {
      try {
        const c = await startSignIn();
        if (ac.signal.aborted) return;
        setCode(c);
        QRCode.toDataURL(`${c.verification_url}`, { margin: 1, width: 320 }).then((u) => !ac.signal.aborted && setQr(u), () => {});
        await finishSignIn(c, ac.signal);
        if (ac.signal.aborted) return;
        onClose();
        syncTrakt(titles);
      } catch (e: any) {
        if (!ac.signal.aborted) setError(navigator.onLine === false ? "You're offline." : String(e?.message || e));
      }
    })();
    return () => ac.abort();
  }, [open, round]);
  const site = code?.verification_url.replace(/^https?:\/\//, "") || "trakt.tv/activate";
  return (
    <Dialog open={open} onClose={onClose} PaperProps={{ "data-nav-layer": true } as any} maxWidth="sm" fullWidth>
      <DialogTitle>Connect Trakt</DialogTitle>
      <DialogContent>
        <Box sx={{ display: "flex", gap: 3, alignItems: "center", flexWrap: "wrap" }}>
          <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
            <Typography color="text.secondary">On your phone or computer, go to</Typography>
            <Typography sx={{ fontWeight: 800, fontSize: 22, mb: 1.5 }} data-testid="trakt-site">{site}</Typography>
            <Typography color="text.secondary">and enter this code:</Typography>
            {code ? (
              <Typography data-testid="trakt-code" sx={{ fontWeight: 800, fontSize: { xs: 34, md: 44 }, letterSpacing: 4, fontFamily: "monospace" }}>{code.user_code}</Typography>
            ) : !error ? <CircularProgress size={28} sx={{ mt: 1 }} /> : null}
            {code && !error && <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, display: "flex", gap: 1, alignItems: "center" }}><CircularProgress size={14} /> Waiting for you to approve it on Trakt…</Typography>}
            {error && <Typography color="warning.main" sx={{ mt: 1.5 }} data-testid="trakt-error">{error}</Typography>}
          </Box>
          {qr && !error && <Box component="img" src={qr} alt={`QR code for ${site}`} sx={{ width: 150, height: 150, borderRadius: 2, bgcolor: "#fff", p: 1 }} />}
        </Box>
      </DialogContent>
      <DialogActions>
        {error && <Button data-nav onClick={() => setRound((n) => n + 1)}>Try again</Button>}
        <Button data-nav data-nav-autofocus onClick={onClose}>Cancel</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Settings → Trakt. */
export function TraktCard() {
  const saved = useTrakt((s) => s.saved);
  const expired = useTrakt((s) => s.expired);
  const syncing = useTrakt((s) => s.syncing);
  const error = useTrakt((s) => s.error);
  const titles = useTitles();
  const [signing, setSigning] = useState(false);
  const active = useProfiles((st) => st.active);
  const first = useProfiles((st) => st.list[0]);
  if (!traktAvailable()) return null;
  if (active !== MAIN) {
    return (
      <Box sx={{ mt: 5, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }} data-testid="trakt-card">
        <Typography variant="h6">Trakt</Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5 }} data-testid="trakt-other-profile">
          Trakt is one account, so it stays with {first.n}'s profile: what's watched in this profile isn't sent to Trakt.
        </Typography>
      </Box>
    );
  }
  return (
    <Box sx={{ mt: 5, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }} data-testid="trakt-card">
      <Typography variant="h6">Trakt</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
        Keep trakt.tv in step: what you watch here is scrobbled, watched marks go both ways, and your Trakt watchlist shows up on Home. Each device connects for itself.
      </Typography>
      {!saved || expired ? (
        <>
          {expired && <Typography color="warning.main" sx={{ mb: 1.5 }} data-testid="trakt-expired">Trakt signed this device out. Connect again to keep syncing.</Typography>}
          <Button data-nav variant="contained" data-testid="trakt-connect" onClick={() => setSigning(true)}>Connect Trakt</Button>
        </>
      ) : (
        <>
          <Typography sx={{ fontWeight: 700, mb: 1 }} data-testid="trakt-user">Connected{saved.user ? ` as ${saved.user}` : ""}</Typography>
          <Toggle testid="trakt-scrobble" on={saved.scrobble} onClick={() => setTraktPref({ scrobble: !saved.scrobble })}
            label="Scrobble what I watch" sub="Trakt shows what's playing, and marks it watched when you finish (80% or more)." />
          <Toggle testid="trakt-history" on={saved.history} onClick={() => setTraktPref({ history: !saved.history })}
            label="Sync watched marks" sub="Watched on Trakt counts as watched here, and what you finish here is added to your Trakt history." />
          <Box sx={{ display: "flex", gap: 1.5, mt: 1.5, flexWrap: "wrap", alignItems: "center" }}>
            <Button data-nav variant="outlined" data-testid="trakt-sync" disabled={syncing} onClick={() => syncTrakt(titles)}>{syncing ? "Syncing…" : "Sync now"}</Button>
            <Button data-nav color="error" data-testid="trakt-disconnect" onClick={() => disconnectTrakt()}>Disconnect</Button>
            <Typography variant="body2" color="text.secondary" data-testid="trakt-last">{saved.lastSync ? `Last synced ${new Date(saved.lastSync).toLocaleString()}` : ""}</Typography>
          </Box>
          {error && <Typography color="warning.main" sx={{ mt: 1 }} data-testid="trakt-sync-error">{error}</Typography>}
        </>
      )}
      <SignIn open={signing} onClose={() => setSigning(false)} />
    </Box>
  );
}

/** Library titles on your Trakt watchlist. */
function useWatchlisted(): Title[] {
  const list = useTrakt((s) => s.watchlist);
  const matches = useTmdb((s) => s.matches);
  const titles = useTitles();
  return useMemo(() => {
    if (!list?.length) return [];
    const want = new Set(list.map((x) => `${x.type}:${x.tmdb}`));
    return titles.filter((t) => {
      const m = matches[t.id];
      return m && t.cat !== "unsorted" && want.has(`${m.type}:${m.id}`);
    });
  }, [list, matches, titles]);
}

/** Home: what's on your Trakt watchlist and in your library. */
export function WatchlistRow() {
  const items = useWatchlisted();
  if (!items.length) return null;
  return (
    <Row title="On your Trakt watchlist" testid="row-watchlist">
      {items.map((t) => <Card key={t.id} title={t} onClick={() => openTitle(t)} />)}
    </Row>
  );
}

/** A title's page: add it to your Trakt watchlist, or take it off. */
export function WatchlistButton({ title }: { title: Title }) {
  const saved = useTrakt((s) => s.saved);
  const list = useTrakt((s) => s.watchlist);
  const m = useTmdb((s) => s.matches[title.id]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  if (!traktAvailable() || !saved || !m || !list || title.cat === "unsorted") return null;
  const on = list.some((x) => x.type === m.type && x.tmdb === m.id);
  return (
    <>
      <Button data-nav data-testid="trakt-watchlist" aria-pressed={on} disabled={busy} startIcon={on ? <BookmarkAddedRounded /> : <BookmarkAddRounded />}
        onClick={async () => {
          setBusy(true);
          setMsg("");
          try {
            await setOnWatchlist(title, !on);
          } catch (e: any) {
            setMsg(String(e?.message || e));
          } finally {
            setBusy(false);
          }
        }}
        sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>{on ? "On Trakt watchlist" : "Trakt watchlist"}</Button>
      {msg && <Typography sx={{ color: "warning.main", alignSelf: "center" }}>{msg}</Typography>}
    </>
  );
}
