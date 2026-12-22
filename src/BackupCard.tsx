import { plainText } from "@core/plainError";
import { CloudDownloadRounded, CloudUploadRounded, FileDownloadRounded, FileUploadRounded } from "@mui/icons-material";
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItemButton, ListItemText, Typography } from "@mui/material";
import { APP_NAME } from "@config";
import { useLibrary } from "@core/library";
import { applyPrefs, backupToFile, backupToTelegram, differences, isPrefsItem, readBackupFile, telegramBackups } from "@core/prefsBackup";
import type { PrefsData } from "@core/types";
import { installTimeBackup } from "./watchTimeBackup";
import { useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

installTimeBackup();

const when = (ms: number) => new Date(ms).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const errText = (e: any) => plainText(e);

/** Settings → Backup & restore: settings, TMDB key, subtitle style, player choice and watch time. */
export function BackupCard() {
  const items = useLibrary(useShallow((s) => s.items.filter(isPrefsItem)));
  const offline = useLibrary((s) => s.offline);
  const demo = useLibrary((s) => s.backend?.kind === "demo");
  const backups = useMemo(() => telegramBackups(items), [items]);
  const [note, setNote] = useState("");
  const [working, setWorking] = useState(false);
  const [pick, setPick] = useState(false);
  const [ask, setAsk] = useState<{ pf: PrefsData; from: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const place = demo ? "demo storage" : "Telegram";

  const toTelegram = async () => {
    setWorking(true);
    setNote("");
    try {
      await backupToTelegram();
      setNote(`Backed up to ${place}.`);
    } catch (e) {
      setNote(errText(e));
    } finally {
      setWorking(false);
    }
  };
  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      setAsk({ pf: await readBackupFile(f), from: `the file “${f.name}”` });
    } catch (e) {
      setNote(errText(e));
    }
  };
  const restore = () => {
    if (!ask) return;
    applyPrefs(ask.pf);
    setAsk(null);
    setNote("Restored. Restarting…");
    setTimeout(() => location.reload(), 700);
  };
  const n = ask ? differences(ask.pf) : 0;

  return (
    <Box data-testid="backup-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Backup & restore</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        Your settings, TMDB key, subtitle style, player choice and how long you watched, for a new TV or after reinstalling. Your movies,
        shows and where you stopped are already in Telegram.
      </Typography>
      <Typography data-testid="backup-last" variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {backups[0] ? `Last backup ${when(backups[0].pf.at)} · ${backups[0].pf.dev} · ${backups.length} kept in ${place}` : `No backups in ${place} yet.`}
      </Typography>
      <Box sx={{ display: "flex", gap: 1.5, mt: 2, flexWrap: "wrap" }}>
        <Button data-nav data-testid="backup-now" variant="outlined" startIcon={<CloudUploadRounded />} onClick={toTelegram} disabled={working || offline}>
          Back up to {place}
        </Button>
        <Button data-nav data-testid="backup-restore" variant="outlined" startIcon={<CloudDownloadRounded />} onClick={() => setPick(true)} disabled={!backups.length}>
          Restore from {place}
        </Button>
        <Button data-nav data-testid="backup-save-file" variant="outlined" startIcon={<FileDownloadRounded />} onClick={backupToFile}>Save to a file</Button>
        <Button data-nav data-testid="backup-open-file" variant="outlined" startIcon={<FileUploadRounded />} onClick={() => input.current?.click()}>Restore from a file</Button>
        <input ref={input} type="file" hidden accept=".json,application/json" data-testid="backup-file-input"
          onChange={(e) => { fromFile(e.target.files?.[0]); e.target.value = ""; }} />
      </Box>
      {note && <Typography data-testid="backup-note" sx={{ mt: 1.5 }} color="text.secondary">{note}</Typography>}

      <Dialog open={pick} onClose={() => setPick(false)} fullWidth maxWidth="xs" PaperProps={{ "data-nav-layer": true, "data-testid": "backup-pick" } as any}>
        <DialogTitle>Restore settings</DialogTitle>
        <List>
          {backups.map(({ item, pf }, i) => (
            <ListItemButton key={`${item.src}:${item.id}`} data-nav data-nav-autofocus={i === 0 || undefined} autoFocus={i === 0} data-testid="backup-item"
              onClick={() => { setPick(false); setAsk({ pf, from: `the backup from ${when(pf.at)}` }); }}>
              <ListItemText primary={when(pf.at)} secondary={`${pf.dev} · ${APP_NAME} ${pf.ver}`} />
            </ListItemButton>
          ))}
        </List>
        <DialogActions><Button data-nav onClick={() => setPick(false)}>Cancel</Button></DialogActions>
      </Dialog>

      <Dialog open={!!ask} onClose={() => setAsk(null)} PaperProps={{ "data-nav-layer": true, "data-testid": "backup-confirm" } as any}>
        <DialogTitle>Restore settings?</DialogTitle>
        <DialogContent>
          <Typography color="text.secondary">
            From {ask?.from} ({ask?.pf.dev}). {n ? `${n} setting${n === 1 ? "" : "s"} will change` : "Your settings already match it"}, then the app restarts.
            Your library and sign-in stay as they are.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button data-nav onClick={() => setAsk(null)}>Cancel</Button>
          <Button data-nav data-nav-autofocus autoFocus data-testid="backup-confirm-ok" variant="contained" onClick={restore}>Restore</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
