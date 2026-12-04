/** The player panel's options (audio, subtitles, speed…). Arrow keys move between all of them. */
import { CheckRounded } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";

const all = () => Array.from(document.querySelectorAll<HTMLElement>("[data-testid=track-option]"));

/** A small option in a row (speed, subtitle style, languages). */
export function Pill({ label, on, onClick, autoFocus }: { label: string; on: boolean; onClick: () => void; autoFocus?: boolean }) {
  return (
    <ButtonBase autoFocus={autoFocus} data-testid="track-option" aria-pressed={on} onClick={onClick}
      onKeyDown={(e) => {
        const list = all();
        const i = list.indexOf(e.currentTarget);
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (step) {
          e.preventDefault();
          list[Math.max(0, Math.min(list.length - 1, i + step))]?.focus();
        }
      }}
      sx={{ px: 1.75, py: 1, borderRadius: 99, fontSize: 16, fontWeight: on ? 800 : 500, bgcolor: on ? "#fff" : "rgba(255,255,255,0.08)", color: on ? "#000" : "#fff",
        "&:hover, &:focus-visible": { outline: "2px solid #fff", outlineOffset: 2 } }}>
      {label}
    </ButtonBase>
  );
}

/** A line in a list (a track, a subtitle to download); `detail` goes under the label. */
export function TrackOption({ label, on, onClick, autoFocus, detail, disabled }: { label: ReactNode; on: boolean; onClick: () => void; autoFocus?: boolean; detail?: ReactNode; disabled?: boolean }) {
  return (
    <ButtonBase autoFocus={autoFocus} data-testid="track-option" onClick={onClick} disabled={disabled}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const list = all();
          const i = list.indexOf(e.currentTarget);
          list[Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
        }
      }}
      sx={{ display: "flex", width: "100%", justifyContent: "flex-start", alignItems: detail ? "flex-start" : "center", gap: 1.5, px: 1.5, py: 1.25, borderRadius: 2, fontSize: 18, fontWeight: on ? 800 : 500, textAlign: "left",
        "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.1)", outline: "2px solid #fff" }, "&.Mui-disabled": { opacity: 0.5 } }}>
      <Box sx={{ width: 24, flexShrink: 0, display: "grid", placeItems: "center" }}>{on && <CheckRounded />}</Box>
      {detail ? (
        <Box sx={{ minWidth: 0 }}>
          {label}
          <Box sx={{ fontSize: 14, fontWeight: 500, color: "rgba(255,255,255,0.65)", mt: 0.25, overflowWrap: "anywhere" }}>{detail}</Box>
        </Box>
      ) : (
        label
      )}
    </ButtonBase>
  );
}
