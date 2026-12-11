/**
 * The LG TV app (webOS). The package carries the whole app and serves it from 127.0.0.1 (see
 * webos/), so a few things differ from the website: the local server is kept awake while the app is
 * open, updates come from LG's store or a new package, and Back on the first screen asks before leaving.
 */
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import { create } from "zustand";
import { installUpdate, platformName, type Release } from "@core/updates";
import { isWebOS } from "./remote";

/** Running from inside the LG package (not the website opened on an LG TV). */
export const packagedWebOS = isWebOS && location.hostname === "127.0.0.1";

/** The package's server stops itself after a quiet spell; while the app is on screen, say it's in use. */
export function keepLocalServer() {
  if (!packagedWebOS) return;
  setInterval(() => {
    if (document.visibilityState === "visible") fetch("/__alive", { cache: "no-store" }).catch(() => {});
  }, 60_000);
}

export const platformLabel = () => (packagedWebOS ? "LG TV app" : isWebOS ? "LG TV (website)" : platformName());

/** The Update button: LG TVs install apps only through LG's store (or Developer Mode). */
export async function installUpdateHere(r: Release): Promise<string> {
  if (packagedWebOS) {
    return `Nimbus TV ${r.version} is out. LG's Content Store updates the app by itself; if you installed it in Developer Mode, install the new .ipk from the release page.`;
  }
  return installUpdate(r);
}

// ---- "Exit Nimbus TV?" (LG asks apps to confirm before Back leaves them) ----

const useExit = create<{ open: boolean }>(() => ({ open: false }));

function exitNow() {
  const w = window as any;
  useExit.setState({ open: false });
  // close() ends the app; platformBack is the older way to hand the screen back to the TV.
  try {
    window.close();
  } catch {
    /* fall through */
  }
  if (w.webOS?.platformBack) w.webOS.platformBack();
  else if (w.PalmSystem?.platformBack) w.PalmSystem.platformBack();
}

/** Back with nowhere left to go: on LG, ask first (a second Back keeps the app open). */
export function askToLeave() {
  if (useExit.getState().open) useExit.setState({ open: false });
  else useExit.setState({ open: true });
}

export function ExitPrompt() {
  const open = useExit((s) => s.open);
  return (
    <Dialog open={open} onClose={() => useExit.setState({ open: false })} data-testid="exit-prompt">
      <DialogTitle>Exit Nimbus TV?</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary">Anything playing stops. Your place is saved.</Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2, gap: 1 }}>
        <Button data-nav data-nav-autofocus autoFocus data-testid="exit-cancel" onClick={() => useExit.setState({ open: false })}>Cancel</Button>
        <Button data-nav data-testid="exit-ok" variant="contained" onClick={exitNow}>Exit</Button>
      </DialogActions>
    </Dialog>
  );
}
