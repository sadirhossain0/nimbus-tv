/**
 * Upload links in Nimbus TV: friends send movies and episodes to your own Telegram bot, and they
 * land in Downloads, where auto-sort files them like any other download. The engine does the work
 * (@core/uploadBot answers the bot, @core/uploadLinks keeps the list); this is the Settings card,
 * the link dialog (with a QR code, since a TV can't share a link) and the "arrived" notice.
 */
import { plainText } from "@core/plainError";
import { CheckCircleRounded, ErrorRounded } from "@mui/icons-material";
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, InputBase, Typography } from "@mui/material";
import { useLibrary } from "@core/library";
import type { UploadLink } from "@core/types";
import { type CheckLine, checkUploadBot, connectUploadBot, disconnectUploadBot, ensureBotAdmin, useUploadBot } from "@core/uploadBot";
import { createLink, linkLabel, linkList, linkState, linkUrl, updateLink } from "@core/uploadLinks";
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

const STATUS: Record<string, string> = {
  running: "Answering on this device",
  elsewhere: "Another device or tab is answering",
  retrying: "Can't reach Telegram right now, trying again",
  starting: "Starting…",
  rejected: "Telegram doesn't accept the bot's key any more. Was it changed in BotFather? Disconnect, then connect again.",
  off: "Not answering on this device",
};

/** Where a link's files go. Downloads is the inbox that auto-sort files from. */
const TARGETS = [
  { p: "/Downloads", label: "Downloads", name: "Movies & shows", sub: "Sorted into Movies, TV Series or Anime for you" },
  { p: "/Movies", label: "Movies", name: "Movies", sub: "" },
  { p: "/TV Series", label: "TV Series", name: "TV Series", sub: "" },
  { p: "/Anime", label: "Anime", name: "Anime", sub: "" },
];
const LENGTHS = [
  { days: 1, label: "1 day" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 0, label: "Until I turn it off" },
];
const DAY = 86400000;

function stateText(l: UploadLink) {
  const st = linkState(l);
  if (st === "off") return "Off";
  if (st === "expired") return "Expired";
  if (!l.x) return "No end date";
  const days = Math.ceil((l.x - Date.now()) / DAY);
  return days <= 1 ? "Ends within a day" : `Ends in ${days} days`;
}
const targetLabel = (p: string) => TARGETS.find((t) => t.p === p)?.label || p;
const card = { mt: 5, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" };

/** Usable with a Telegram account (the library is a channel the bot can post into). */
export const linksAvailable = () => {
  const b = useLibrary.getState().backend;
  return !!b?.pin && !!b.channelId();
};

// ---- "arrived" notice -----------------------------------------------------------------------------

const useNotice = create<{ text: string }>(() => ({ text: "" }));
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
export function showUploadNotice(text: string) {
  useNotice.setState({ text });
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => useNotice.setState({ text: "" }), 7000);
}

/** A quiet line at the bottom: not focusable, so it never takes the remote's focus. */
export function UploadNotice() {
  const text = useNotice((s) => s.text);
  return (
    <Box role="status" aria-live="polite" data-testid="upload-notice"
      sx={{ position: "fixed", left: "50%", bottom: { xs: 88, md: 32 }, transform: `translate(-50%, ${text ? 0 : 16}px)`, opacity: text ? 1 : 0, pointerEvents: "none",
        transition: "opacity var(--go-mid), transform var(--go-mid)", zIndex: 1500, px: 3, py: 1.5, borderRadius: 3, bgcolor: "rgba(20,20,24,0.94)", border: "1px solid", borderColor: "divider",
        boxShadow: "0 12px 40px rgba(0,0,0,0.5)", maxWidth: "min(640px, 92vw)" }}>
      <Typography sx={{ fontWeight: 600 }}>{text}</Typography>
    </Box>
  );
}

// ---- dialogs --------------------------------------------------------------------------------------

/** The link, big enough to read across a room, with a QR code to open it on a phone and pass it on. */
function LinkDialog({ link, bot, onClose }: { link: UploadLink | null; bot: string; onClose: () => void }) {
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const url = link ? linkUrl(bot, link.c) : "";
  useEffect(() => {
    setQr("");
    setCopied(false);
    if (url) QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setQr, () => {});
  }, [url]);
  return (
    <Dialog open={!!link} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ "data-nav-layer": true, "data-testid": "tv-link-dialog" } as any}>
      <DialogTitle>Upload link for “{link ? linkLabel(link) : ""}”</DialogTitle>
      <DialogContent>
        <Box sx={{ display: "flex", gap: 3, alignItems: "center", flexWrap: "wrap" }}>
          <Box sx={{ flex: "1 1 260px", minWidth: 0 }}>
            <Typography color="text.secondary">Scan it with your phone and send it to whoever should add movies or episodes. They open it in Telegram and send the videos to @{bot}.</Typography>
            <Typography data-testid="tv-link-url" sx={{ mt: 2, p: 1.5, borderRadius: 2, bgcolor: "rgba(0,0,0,0.35)", fontFamily: "monospace", fontSize: 16, wordBreak: "break-all" }}>{url}</Typography>
            {link && <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>Into {targetLabel(link.p)} · {stateText(link)}</Typography>}
          </Box>
          {qr && <Box component="img" src={qr} alt="QR code for the upload link" data-testid="tv-link-qr" sx={{ width: 180, height: 180, borderRadius: 2, bgcolor: "#fff", p: 1 }} />}
        </Box>
      </DialogContent>
      <DialogActions>
        {navigator.clipboard && (
          <Button data-nav onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy link"}</Button>
        )}
        <Button data-nav data-nav-autofocus autoFocus variant="contained" onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}

function Choice({ on, label, sub, onClick, testid, autofocus }: { on: boolean; label: string; sub?: string; onClick: () => void; testid?: string; autofocus?: boolean }) {
  return (
    <Button data-nav data-nav-autofocus={autofocus || undefined} autoFocus={autofocus} data-testid={testid} aria-pressed={on} variant={on ? "contained" : "outlined"} onClick={onClick}
      sx={{ flexDirection: "column", alignItems: "flex-start", textAlign: "left", textTransform: "none", py: 1, px: 2 }}>
      <Typography sx={{ fontWeight: 700 }}>{label}</Typography>
      {sub && <Typography variant="body2" sx={{ opacity: 0.8 }}>{sub}</Typography>}
    </Button>
  );
}

function MakeDialog({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (l: UploadLink) => void }) {
  const [target, setTarget] = useState(TARGETS[0].p);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) setError("");
  }, [open]);
  const make = async () => {
    setBusy(true);
    setError("");
    try {
      await ensureBotAdmin();
      const t = TARGETS.find((x) => x.p === target)!;
      onMade(await createLink(t.p, { name: t.name, days: days || undefined }));
    } catch (e: any) {
      setError(plainText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ "data-nav-layer": true, "data-testid": "tv-make-dialog" } as any}>
      <DialogTitle>Make an upload link</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 1 }}>Where should their videos go?</Typography>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {TARGETS.map((t) => <Choice key={t.p} on={target === t.p} label={t.label} sub={t.sub} onClick={() => setTarget(t.p)} testid={`tv-link-target-${t.label}`} autofocus={t.p === TARGETS[0].p} />)}
        </Box>
        <Typography color="text.secondary" sx={{ mt: 2.5, mb: 1 }}>The link works for</Typography>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {LENGTHS.map((l) => <Choice key={l.days} on={days === l.days} label={l.label} onClick={() => setDays(l.days)} />)}
        </Box>
        {error && <Typography color="warning.main" sx={{ mt: 2 }} data-testid="tv-make-error">{error}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button data-nav onClick={onClose}>Cancel</Button>
        <Button data-nav variant="contained" disabled={busy} data-testid="tv-make-ok" onClick={make}>{busy ? "Making…" : "Make link"}</Button>
      </DialogActions>
    </Dialog>
  );
}

function Confirm({ ask, onClose }: { ask: { title: string; text: string; ok: string; run: () => Promise<unknown> } | null; onClose: () => void }) {
  return (
    <Dialog open={!!ask} onClose={onClose} PaperProps={{ "data-nav-layer": true, "data-testid": "tv-links-confirm" } as any}>
      <DialogTitle>{ask?.title}</DialogTitle>
      <DialogContent><Typography color="text.secondary">{ask?.text}</Typography></DialogContent>
      <DialogActions>
        <Button data-nav data-nav-autofocus autoFocus onClick={onClose}>Cancel</Button>
        <Button data-nav color="error" variant="contained" data-testid="tv-links-confirm-ok" onClick={() => { const a = ask; onClose(); a?.run(); }}>{ask?.ok}</Button>
      </DialogActions>
    </Dialog>
  );
}

function CheckDialog({ lines, onClose }: { lines: CheckLine[] | null; onClose: () => void }) {
  return (
    <Dialog open={!!lines} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ "data-nav-layer": true, "data-testid": "tv-bot-check" } as any}>
      <DialogTitle>Upload bot check</DialogTitle>
      <DialogContent>
        {(lines || []).map((l, i) => (
          <Box key={i} data-testid="tv-check-line" data-ok={l.ok} sx={{ display: "flex", gap: 1.5, alignItems: "flex-start", py: 0.75 }}>
            {l.ok ? <CheckCircleRounded color="success" /> : <ErrorRounded color="error" />}
            <Typography>{l.text}</Typography>
          </Box>
        ))}
      </DialogContent>
      <DialogActions><Button data-nav data-nav-autofocus autoFocus onClick={onClose}>Done</Button></DialogActions>
    </Dialog>
  );
}

// ---- Settings card --------------------------------------------------------------------------------

export function UploadLinksCard() {
  const backend = useLibrary((s) => s.backend);
  const items = useLibrary((s) => s.items);
  const info = useUploadBot((s) => s.info);
  const status = useUploadBot((s) => s.status);
  const saved = useUploadBot((s) => s.saved);
  const links = useMemo(() => [...linkList(items).links].sort((a, b) => b.t - a.t), [items]);
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [making, setMaking] = useState(false);
  const [shown, setShown] = useState<UploadLink | null>(null);
  const [check, setCheck] = useState<CheckLine[] | null>(null);
  const [ask, setAsk] = useState<{ title: string; text: string; ok: string; run: () => Promise<unknown> } | null>(null);
  if (!backend?.pin || !backend.channelId()) return null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setMsg("");
    try {
      await fn();
    } catch (e: any) {
      setMsg(plainText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={card} data-testid="tv-upload-links">
      <Typography variant="h6">Upload links</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
        Let friends send you movies and episodes through your own Telegram bot. They only need Telegram. Videos arrive while Nimbus TV or
        Nimbus is open on one of your devices; Telegram holds them for up to a day.
      </Typography>
      {!info ? (
        <>
          <Typography>Connected the bot in Nimbus already? It shows up here by itself.</Typography>
          <Typography color="text.secondary" sx={{ mt: 1 }}>Or paste its token. In Telegram, on the account that made the bot: @BotFather → /mybots → your bot → API Token.</Typography>
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "center", mt: 1.5 }}>
            <InputBase type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:AAH…" autoComplete="off"
              inputProps={{ "data-nav": true, "aria-label": "Bot token", "data-testid": "tv-bot-token" }}
              sx={{ px: 2, py: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", minWidth: 300, flex: "1 1 300px" }} />
            <Button data-nav variant="contained" data-testid="tv-bot-connect" disabled={busy || token.trim().length < 30}
              onClick={() => run(async () => { await connectUploadBot(token); setToken(""); })}>{busy ? "Connecting…" : "Connect"}</Button>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            The token stays on your devices and in a note in your Saved Messages, so your other devices and Nimbus find it. It's never in settings backups.
          </Typography>
        </>
      ) : (
        <>
          <Typography sx={{ fontWeight: 700 }} data-testid="tv-bot-connected">@{info.username}</Typography>
          <Typography color={status === "rejected" ? "error" : "text.secondary"} data-testid="tv-bot-status">
            {STATUS[status] || status}{saved ? ` · ${saved} file${saved > 1 ? "s" : ""} saved by this device` : ""}
          </Typography>
          <Box sx={{ display: "flex", gap: 1.5, mt: 2, flexWrap: "wrap" }}>
            <Button data-nav variant="contained" data-testid="tv-make-link" onClick={() => setMaking(true)}>Make a link</Button>
            <Button data-nav variant="outlined" disabled={busy} data-testid="tv-check-bot" onClick={() => run(async () => setCheck(await checkUploadBot()))}>Check setup</Button>
            <Button data-nav color="error" data-testid="tv-bot-disconnect" onClick={() => setAsk({
              title: "Disconnect the bot?", ok: "Disconnect",
              text: "On every device and in both apps. Your upload links stop working until you connect a bot again. Videos already sent stay.",
              run: () => run(disconnectUploadBot),
            })}>Disconnect</Button>
          </Box>
          {links.length > 0 && (
            <Box sx={{ mt: 2.5 }}>
              {links.map((l) => (
                <Box key={l.c} data-testid="tv-link-row" sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap", py: 1, borderTop: "1px solid", borderColor: "divider" }}>
                  <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700 }} noWrap>{linkLabel(l)}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>Into {targetLabel(l.p)} · {stateText(l)}</Typography>
                  </Box>
                  <Button data-nav size="small" disabled={linkState(l) !== "on"} onClick={() => setShown(l)}>Show</Button>
                  <Button data-nav size="small" aria-pressed={!l.off} disabled={busy} data-testid="tv-link-toggle"
                    onClick={() => run(() => updateLink(l.c, { off: l.off ? undefined : 1 }))}>{l.off ? "Turn on" : "Turn off"}</Button>
                  <Button data-nav size="small" color="error" onClick={() => setAsk({
                    title: "Delete this upload link?", ok: "Delete",
                    text: `People who have the link for “${linkLabel(l)}” won't be able to send videos with it any more. Videos already sent stay.`,
                    run: () => run(() => updateLink(l.c, null)),
                  })}>Delete</Button>
                </Box>
              ))}
            </Box>
          )}
        </>
      )}
      {msg && <Typography color="warning.main" sx={{ mt: 1.5 }} data-testid="tv-links-msg">{msg}</Typography>}
      <MakeDialog open={making} onClose={() => setMaking(false)} onMade={(l) => { setMaking(false); setShown(l); }} />
      <LinkDialog link={shown} bot={info?.username || ""} onClose={() => setShown(null)} />
      <CheckDialog lines={check} onClose={() => setCheck(null)} />
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </Box>
  );
}
