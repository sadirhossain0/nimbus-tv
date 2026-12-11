/**
 * "What's new" on TV and phone: release notes after an update, before one (so you can decide whether
 * to update), and from Settings. Each line can be reached with the remote, so long notes scroll.
 */
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography, LinearProgress } from "@mui/material";
import { APP_NAME, APP_VERSION } from "@config";
import { noteBlocks, type Inline } from "@core/releaseNotes";
import { dismissUpdate, restartToUpdate, updateLabel, updateTitle, useUpdates, type Change } from "@core/updates";
import { installUpdateHere } from "./webos";
import { closeWhatsNew, currentNotes, takeWhatsNew, useWhatsNew, showWhatsNew } from "@core/whatsNew";
import { useEffect, useState } from "react";

function Parts({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.bold ? <Box key={i} component="strong" sx={{ color: "#fff", fontWeight: 700 }}>{p.text}</Box>
        : p.code ? <Box key={i} component="code" sx={{ fontSize: "0.92em" }}>{p.text}</Box>
        : <span key={i}>{p.text}</span>, // links aren't followed on a TV
      )}
    </>
  );
}

function Notes({ text }: { text: string }) {
  const blocks = noteBlocks(text);
  if (!blocks.length) return <Typography color="text.secondary">No notes for this version.</Typography>;
  return (
    <Box data-testid="notes">
      {blocks.map((b, i) => (
        <Box key={i} data-nav tabIndex={0} data-testid={b.kind === "item" ? "note-item" : "note-para"}
          sx={{ display: "flex", gap: 1.5, px: 1.5, py: 0.9, mx: -1.5, borderRadius: 2, color: "text.secondary", fontSize: 16, lineHeight: 1.5, outline: "none",
            "&:focus-visible": { bgcolor: "rgba(255,255,255,0.08)", boxShadow: "inset 0 0 0 2px #fff" } }}>
          {b.kind === "item" && <Box sx={{ flex: "none", width: 6, height: 6, borderRadius: "50%", bgcolor: "primary.main", mt: "0.6em" }} />}
          <Box><Parts parts={b.parts} /></Box>
        </Box>
      ))}
    </Box>
  );
}

function ChangesList({ changes }: { changes: Change[] }) {
  return (
    <Box data-testid="changes">
      {changes.map((c) => (
        <Box key={c.version} data-testid="change" data-version={c.version} sx={{ mb: 2.5 }}>
          <Typography sx={{ fontWeight: 800, mb: 0.5 }}>
            {APP_NAME} {c.version}
            {c.date && <Box component="span" sx={{ color: "text.secondary", fontWeight: 400 }}> · {new Date(c.date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</Box>}
          </Typography>
          <Notes text={c.notes} />
        </Box>
      ))}
    </Box>
  );
}

export function WhatsNewDialog() {
  const open = useWhatsNew((s) => s.open);
  const u = useUpdates();
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (takeWhatsNew()) showWhatsNew("updated");
  }, []);
  useEffect(() => setMsg(""), [open]);
  const offer = open === "update" && u.available && u.latest ? u.latest : null;
  const mine = currentNotes();
  return (
    <Dialog open={!!open} onClose={closeWhatsNew} fullWidth maxWidth="md" scroll="paper" PaperProps={{ "data-nav-layer": true, "data-testid": "whats-new" } as any}>
      <DialogTitle sx={{ fontWeight: 800 }}>
        {offer ? updateTitle(u) : open === "updated" ? `Updated to ${APP_NAME} ${APP_VERSION}` : `What's new in ${APP_NAME} ${APP_VERSION}`}
        <Typography color="text.secondary">
          {!offer ? "Here's what changed in this version."
            : u.ready ? "Downloaded and checked. Restart to start using it, or it's there next time you open Nimbus TV."
            : u.progress !== null ? "Downloading in the background. You can keep watching."
            : `Here's what updating brings. You're on ${APP_VERSION}.`}
        </Typography>
        {offer && u.progress !== null && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 2, mt: 2 }}>
            <LinearProgress variant="determinate" value={u.progress * 100} sx={{ flex: 1, height: 8, borderRadius: 4 }} data-testid="update-progress" aria-label="Update download" />
            <Typography color="text.secondary" sx={{ minWidth: 44, textAlign: "right" }}>{Math.round(u.progress * 100)}%</Typography>
          </Box>
        )}
      </DialogTitle>
      <DialogContent dividers>
        {offer ? <ChangesList changes={offer.changes || [{ version: offer.version, date: offer.published, notes: offer.notes }]} />
          : mine ? <Notes text={mine.text} /> : <Typography color="text.secondary">No notes for this version.</Typography>}
        {msg && <Typography sx={{ mt: 1 }}>{msg}</Typography>}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2, gap: 1 }}>
        {offer ? (
          <>
            {!u.ready && u.progress === null && <Button data-nav data-testid="skip-version" color="inherit" onClick={() => { dismissUpdate(offer.version); closeWhatsNew(); }}>Skip this version</Button>}
            <Button data-nav onClick={closeWhatsNew}>{u.ready ? "Later" : u.progress !== null ? "Hide" : "Not now"}</Button>
            {u.ready ? <Button data-nav data-nav-autofocus autoFocus data-testid="whats-new-restart" variant="contained" onClick={() => restartToUpdate()}>Restart now</Button>
              : <Button data-nav data-nav-autofocus autoFocus data-testid="whats-new-update" variant="contained" onClick={async () => setMsg(await installUpdateHere(offer))} disabled={u.progress !== null}>{updateLabel(u.progress)}</Button>}
          </>
        ) : (
          <Button data-nav data-nav-autofocus autoFocus data-testid="whats-new-ok" variant="contained" onClick={closeWhatsNew}>Got it</Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
