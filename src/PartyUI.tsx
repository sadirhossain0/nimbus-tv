/**
 * Watch together, on screen: start a party (its invite link and QR code), who's in it, leave or end
 * it; in Settings, join with a link; and a bar outside the player while you're in one. The work is in
 * party.ts.
 */
import { plainText } from "@core/plainError";
import { ArrowBackRounded, GroupsRounded } from "@mui/icons-material";
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, InputBase, Typography } from "@mui/material";
import { useLibrary } from "@core/library";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Title, Video } from "./model";
import { backToParty, declineInvite, joinPartyLink, joinRef, leaveParty, lookForParties, partiesAvailable, startParty, useParty } from "./party";

const card = { mt: 5, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" };
const field = { px: 2, py: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)" };

/** "You, Alex and Sam". */
export function usePeople(): string[] {
  const people = useParty((s) => s.people);
  return ["You", ...Object.values(people).map((p) => p.n)];
}
const listText = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function useQr(url: string | undefined) {
  const [qr, setQr] = useState("");
  useEffect(() => {
    setQr("");
    if (url) QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setQr, () => {});
  }, [url]);
  return qr;
}

/** Leave, or (whoever started it) end it for everyone: asked first. */
function LeaveButton({ small }: { small?: boolean }) {
  const host = useParty((s) => !!s.party?.host);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  if (sure) {
    return (
      <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
        <Typography variant="body2">{host ? "End it for everyone?" : "Leave the party?"}</Typography>
        <Button data-nav data-pbtn size="small" color="error" variant="contained" data-testid="party-leave-yes" disabled={busy}
          onClick={async () => {
            setBusy(true);
            await leaveParty();
            setBusy(false);
            setSure(false);
          }}>{host ? "End" : "Leave"}</Button>
        <Button data-nav data-pbtn size="small" onClick={() => setSure(false)}>Cancel</Button>
      </Box>
    );
  }
  return (
    <Button data-nav data-pbtn size={small ? "small" : "medium"} color="error" variant={small ? "text" : "outlined"} data-testid="party-leave" onClick={() => setSure(true)}>
      {host ? "End the party" : "Leave"}
    </Button>
  );
}

/**
 * The party for this video: start one, or (in one) the invite link, who's watching, leave. `onPlay`:
 * shown as "Play" once it's started (from a title page; in the player it's already playing).
 */
export function PartyBody({ t, v, onPlay }: { t: Title; v: Video; onPlay?: () => void }) {
  const party = useParty((s) => s.party);
  const offline = useLibrary((s) => s.offline);
  const people = usePeople();
  const qr = useQr(party?.link);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  if (!partiesAvailable()) return <Typography color="text.secondary">Sign in with Telegram to watch together.</Typography>;
  if (!party) {
    return (
      <Box data-testid="party-new">
        <Typography color="text.secondary">
          Watch {t.name} with friends, each on their own screen: when anyone plays, pauses or skips, everyone does. It makes a small Telegram
          group for the party; send its link to who you're watching with.
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          They need it in their library too: share it with them (Settings → Share your library), or their own copy of the same movie or
          episode works. Everyone in the party can see each other's Telegram accounts.
        </Typography>
        <Button data-nav data-pbtn data-nav-autofocus autoFocus variant="contained" startIcon={<GroupsRounded />} sx={{ mt: 2 }} data-testid="party-start"
          disabled={busy || offline}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              await startParty(t, v);
            } catch (e: any) {
              setError(plainText(e));
            } finally {
              setBusy(false);
            }
          }}>{busy ? "Starting…" : "Start a watch party"}</Button>
        {offline && <Typography color="warning.main" sx={{ mt: 1.5 }}>You're offline. Connect to the internet to watch together.</Typography>}
        {error && <Typography color="warning.main" sx={{ mt: 1.5 }} data-testid="party-error">{error}</Typography>}
      </Box>
    );
  }
  return (
    <Box data-testid="party-on">
      <Typography sx={{ fontWeight: 800 }}>Watch party: {party.title}</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }} data-testid="party-people">{listText(people)}{people.length === 1 ? " (nobody else yet)" : ""}</Typography>
      {party.link ? (
        <Box sx={{ display: "flex", gap: 2.5, alignItems: "center", flexWrap: "wrap", mt: 2 }}>
          <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
            <Typography variant="body2" color="text.secondary">
              Send this link to who you're watching with. On a phone it opens in Telegram; on a TV, scan the code with a phone. Then they open
              Nimbus TV with that Telegram account (or paste the link in Settings → Watch together).
            </Typography>
            <Typography data-testid="party-link" sx={{ mt: 1.5, p: 1.25, borderRadius: 2, bgcolor: "rgba(0,0,0,0.35)", fontFamily: "monospace", fontSize: 15, wordBreak: "break-all" }}>{party.link}</Typography>
          </Box>
          {qr && <Box component="img" src={qr} alt="QR code for the party's invite link" data-testid="party-qr" sx={{ width: 150, height: 150, borderRadius: 2, bgcolor: "#fff", p: 1 }} />}
        </Box>
      ) : null}
      <Box sx={{ display: "flex", gap: 1, mt: 2, flexWrap: "wrap", alignItems: "center" }}>
        {onPlay && <Button data-nav data-pbtn data-nav-autofocus autoFocus variant="contained" data-testid="party-play" onClick={onPlay}>Play {t.kind === "show" ? "it" : t.name}</Button>}
        {party.link && navigator.clipboard && (
          <Button data-nav data-pbtn variant="outlined" onClick={() => navigator.clipboard.writeText(party.link!).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy link"}</Button>
        )}
        <LeaveButton />
      </Box>
    </Box>
  );
}

/** "Watch together" on a title page. */
export function PartyDialog({ t, v, open, onClose, onPlay }: { t: Title; v: Video; open: boolean; onClose: () => void; onPlay: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ "data-nav-layer": true, "data-testid": "party-dialog" } as any}>
      <DialogTitle>Watch together</DialogTitle>
      <DialogContent>
        <PartyBody t={t} v={v} onPlay={() => {
          onClose();
          onPlay();
        }} />
      </DialogContent>
      <DialogActions>
        <Button data-nav onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

/** In the player's side panel. */
export function PartyPanel({ t, v, onClose }: { t: Title; v: Video; onClose: () => void }) {
  return (
    <Box data-testid="party-panel">
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5 }}>
        <IconButton data-pbtn onClick={onClose} aria-label="Back" sx={{ color: "#fff" }}><ArrowBackRounded /></IconButton>
        <Typography variant="h6">Watch together</Typography>
      </Box>
      <PartyBody t={t} v={v} />
    </Box>
  );
}

/** Parties you joined in Telegram (from a link opened on your phone): join them here. */
function Invites() {
  const invites = useParty((s) => s.invites);
  if (!invites.length) return null;
  return (
    <Box sx={{ mt: 2 }}>
      {invites.map((i) => (
        <Box key={i.id} data-testid="party-invite" sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap", py: 1, borderTop: "1px solid", borderColor: "divider" }}>
          <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700 }} noWrap>{i.title}</Typography>
            <Typography variant="body2" color="text.secondary">A watch party you're in on Telegram</Typography>
          </Box>
          <Button data-nav size="small" variant="contained" data-testid="party-invite-join" onClick={() => joinRef(i)}>Join</Button>
          <Button data-nav size="small" data-testid="party-invite-decline" onClick={() => void declineInvite(i.id)}>Not now</Button>
        </Box>
      ))}
    </Box>
  );
}

/** Settings → Watch together: the party you're in, parties to join, or join one with its link. */
export function WatchTogetherCard() {
  const backend = useLibrary((s) => s.backend);
  const offline = useLibrary((s) => s.offline);
  const party = useParty((s) => s.party);
  const what = useParty((s) => s.what);
  const people = usePeople();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  // Joined one on your phone? It's offered here.
  useEffect(() => void lookForParties(), [backend]);
  if (!backend?.joinParty) return null;
  const join = async () => {
    setBusy(true);
    setMsg("");
    try {
      const p = await joinPartyLink(link.trim());
      setLink("");
      setMsg(`Joined ${p.title}. It plays here when they press play.`);
    } catch (e: any) {
      setMsg(plainText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box sx={card} data-testid="party-card">
      <Typography variant="h6">Watch together</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        Watch with friends, each on their own screen, in step: when anyone plays, pauses or skips, everyone does. Start a party from a movie or
        show (Watch together), or from the player's panel.
      </Typography>
      {party ? (
        <Box sx={{ mt: 2, display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }} data-testid="party-current">
          <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700 }}>In a watch party: {party.title}</Typography>
            <Typography variant="body2" color="text.secondary">{listText(people)}{what ? ` · ${what.n}` : ""}</Typography>
          </Box>
          {what && <Button data-nav size="small" variant="contained" onClick={() => backToParty()}>Back to the party</Button>}
          <LeaveButton small />
        </Box>
      ) : null}
      <Invites />
      <Typography color="text.secondary" sx={{ mt: 2, mb: 1 }}>Got a party's invite link? Paste it here</Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "center" }}>
        <InputBase value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://t.me/+…" autoComplete="off"
          inputProps={{ "data-nav": true, "aria-label": "Party invite link", "data-testid": "party-join-link" }} sx={{ ...field, minWidth: 280, flex: "1 1 280px" }} />
        <Button data-nav variant="contained" data-testid="party-join" disabled={busy || offline || !link.trim()} onClick={join}>{busy ? "Joining…" : "Join"}</Button>
      </Box>
      {msg && <Typography color={msg.startsWith("Joined") ? "success.main" : "warning.main"} sx={{ mt: 1.5 }} data-testid="party-msg">{msg}</Typography>}
    </Box>
  );
}

/** Outside the player: you're in a party (back to it, leave), a party to join, or it just ended. */
export function PartyBar() {
  const { party, waiting, what, missing, error, note, invites } = useParty();
  const people = usePeople();
  const [, tick] = useState(0);
  // The "ended" line goes after a few seconds.
  useEffect(() => {
    if (!note || party) return;
    const id = setTimeout(() => tick((n) => n + 1), 6000 - (Date.now() - note.at));
    return () => clearTimeout(id);
  }, [note, party]);
  const ended = !party && note && Date.now() - note.at < 6000 ? note.text : "";
  const invite = !party ? invites[0] : undefined;
  if (!party && !ended && !invite) return null;
  const text = party
    ? missing
      ? `The party is watching ${missing}, which isn't in your library. Ask them to share it with you.`
      : waiting
      ? `Joined ${party.title}. It plays here when someone presses play.`
      : `Watch party: ${what?.n || party.title} · ${listText(people)}`
    : invite
    ? `${invite.title}: a watch party you're in on Telegram`
    : ended;
  return (
    <Box role="status" aria-live="polite" data-testid="party-bar"
      sx={{ position: "fixed", left: { xs: 12, md: "calc(var(--chrome-left, 0px) + 24px)" }, right: { xs: 12, md: 24 }, bottom: { xs: 84, md: 24 }, zIndex: 1250, mx: "auto", maxWidth: 760,
        display: "flex", gap: 1.5, alignItems: "center", flexWrap: "wrap", px: 2.5, py: 1.5, borderRadius: 3, bgcolor: "rgba(20,18,28,0.96)", border: "1px solid", borderColor: "divider",
        boxShadow: "0 12px 40px rgba(0,0,0,0.5)" }}>
      <GroupsRounded sx={{ color: "primary.light" }} />
      <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
        <Typography sx={{ fontWeight: 700 }} data-testid="party-bar-text">{text}</Typography>
        {party && error && <Typography variant="body2" color="warning.main">{error}</Typography>}
      </Box>
      {party ? (
        <>
          {what && !missing && !waiting && <Button data-nav size="small" variant="contained" data-testid="party-back" onClick={() => backToParty()}>Back to the party</Button>}
          <LeaveButton small />
        </>
      ) : invite ? (
        <>
          <Button data-nav size="small" variant="contained" data-testid="party-bar-join" onClick={() => joinRef(invite)}>Join</Button>
          <Button data-nav size="small" data-testid="party-bar-decline" onClick={() => void declineInvite(invite.id)}>Not now</Button>
        </>
      ) : null}
    </Box>
  );
}
