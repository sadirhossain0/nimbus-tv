import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { onSignInEnded } from "@core/plainError";
import { logout } from "@core/session";

/** Background work found the Telegram login has ended: say so, with one button back to sign-in. */
export function SignInEnded() {
  const [open, setOpen] = useState(false);
  const again = useRef<HTMLButtonElement>(null);
  useEffect(() => onSignInEnded(() => setOpen(true)), []);
  return (
    <Dialog open={open} onClose={() => setOpen(false)} TransitionProps={{ onEntered: () => again.current?.focus() }} PaperProps={{ "data-nav-layer": true, "data-testid": "signin-ended" } as any}>
      <DialogTitle>Your Telegram sign-in has ended</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary">
          It was signed out from another device, or it expired. Sign in again to keep watching; your library and watch progress are kept in Telegram.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button data-nav onClick={() => setOpen(false)}>Not now</Button>
        <Button data-nav data-nav-autofocus ref={again} variant="contained" data-testid="signin-again" onClick={() => { setOpen(false); void logout(); }}>Sign in again</Button>
      </DialogActions>
    </Dialog>
  );
}
