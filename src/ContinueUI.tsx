/** Taking titles off Continue watching: from the row's Edit card, or a title's own page. */
import { EditRounded, RemoveCircleOutlineRounded, UndoRounded } from "@mui/icons-material";
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import { hiddenNow, isHidden, setHidden, useContinueHidden } from "./continueHidden";
import { nextUp, type Title } from "./model";
import { focusFirst } from "./spatial";
import { CARD_W, LIFT } from "./ui";

/** On a title you're partway through. Nothing is marked watched; pressed again, it's back in the row. */
export function ContinueButton({ title: t }: { title: Title }) {
  useContinueHidden((s) => s.rev);
  if (!t.lastWatched) return null;
  const how = nextUp(t).how;
  if (how !== "resume" && how !== "next") return null;
  const hidden = isHidden(hiddenNow(), t);
  return (
    <Button data-nav data-testid="continue-remove" startIcon={hidden ? <UndoRounded /> : <RemoveCircleOutlineRounded />}
      onClick={() => setHidden(t, !hidden)} sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>
      {hidden ? "Put back in Continue watching" : "Remove from Continue watching"}
    </Button>
  );
}

/** The last card of a row whose other cards start playing when pressed (Continue watching, Channels). */
export function EditCard({ onClick, label = "Edit Continue watching", testid = "continue-edit" }: { onClick: () => void; label?: string; testid?: string }) {
  return (
    <ButtonBase data-nav data-lift onClick={onClick} data-testid={testid} aria-label={label} focusRipple={false}
      sx={{ width: CARD_W, flexShrink: 0, aspectRatio: "16 / 9", alignSelf: "flex-start", borderRadius: 2.5, bgcolor: "rgba(255,255,255,0.06)",
        border: "1px solid rgba(255,255,255,0.14)", display: "grid", placeItems: "center", outline: "none", position: "relative", ...LIFT }}>
      <Box sx={{ textAlign: "center" }}>
        <EditRounded />
        <Typography sx={{ fontWeight: 800, fontSize: { xs: 16, md: 19 } }}>Edit</Typography>
      </Box>
    </ButtonBase>
  );
}

/** The row as it was when opened, so a removed title stays listed with Undo until Done. */
export function EditContinue({ titles, onClose }: { titles: Title[]; onClose: () => void }) {
  useContinueHidden((s) => s.rev);
  const h = hiddenNow();
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" TransitionProps={{ onEntered: () => focusFirst() }} PaperProps={{ "data-nav-layer": true, "data-testid": "continue-dialog" } as any}>
      <DialogTitle>Edit Continue watching</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 1.5 }}>
          Removing a title doesn't mark it watched, and your place is kept. It comes back if you watch it again.
        </Typography>
        {titles.map((t) => {
          const out = isHidden(h, t);
          return (
            <Box key={t.id} sx={{ display: "flex", alignItems: "center", gap: 2, py: 0.75 }}>
              <Typography noWrap sx={{ flex: 1, minWidth: 0, fontWeight: 600, opacity: out ? 0.5 : 1 }}>{t.name}</Typography>
              <Button data-nav data-testid="continue-toggle" aria-label={`${out ? "Undo removing" : "Remove"} ${t.name}`}
                startIcon={out ? <UndoRounded /> : <RemoveCircleOutlineRounded />} onClick={() => setHidden(t, !out)} sx={{ flexShrink: 0, minWidth: 112 }}>
                {out ? "Undo" : "Remove"}
              </Button>
            </Box>
          );
        })}
      </DialogContent>
      <DialogActions>
        <Button data-nav variant="contained" data-testid="continue-done" onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}
