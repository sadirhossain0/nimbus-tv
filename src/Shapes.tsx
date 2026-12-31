/** Grey shapes where pictures and text will be, while they load. The real ones fade in over the same colour. */
import { Box } from "@mui/material";
import type { ReactNode } from "react";
import { CARD_W, GUTTER, useWide } from "./ui";

const GREY = "#1d1a27";
/** One slow pulse for the whole group, rather than one for each shape. */
function Pulse({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box role="status" aria-label={label} data-testid="shapes" sx={{ animation: "shapes 1.6s ease-in-out infinite", "@keyframes shapes": { "50%": { opacity: 0.55 } }, "@media (prefers-reduced-motion: reduce)": { animation: "none" } }}>
      {children}
    </Box>
  );
}
const line = (width: any, height = 14) => ({ width, height, borderRadius: 1, bgcolor: GREY });

/** Home: the banner (when this look has one) and the first rows. */
export function HomeShapes({ banner, label }: { banner: boolean; label: string }) {
  const wide = useWide();
  return (
    <Pulse label={label}>
      <Box sx={{ overflow: "hidden", minHeight: "70vh" }}>
        {banner && (
          <Box sx={{ minHeight: { xs: "86vw", sm: "56vw", md: "68vh" }, display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 1.5, px: GUTTER, pb: { xs: "8%", md: "13vh" }, background: `linear-gradient(0deg, #0b0a10 0%, ${GREY} 60%)`, "& > *": { bgcolor: "rgba(255,255,255,0.09)" } }}>
            <Box sx={{ ...line("min(60%, 420px)", wide ? 64 : 38), bgcolor: "rgba(255,255,255,0.09)" }} />
            <Box sx={{ ...line("min(40%, 260px)"), bgcolor: "rgba(255,255,255,0.09)" }} />
            <Box sx={{ ...line(140, wide ? 52 : 42), borderRadius: "10px", mt: 1, bgcolor: "rgba(255,255,255,0.09)" }} />
          </Box>
        )}
        {[0, 1, 2].map((r) => (
          <Box key={r} sx={{ px: GUTTER, mt: 1, mb: 3 }}>
            <Box sx={{ ...line(170, 18), mb: 2 }} />
            <Box sx={{ display: "flex", gap: { xs: 1.25, md: 1.75 } }}>
              {Array.from({ length: wide ? 7 : 3 }, (_, i) => <Box key={i} sx={{ width: CARD_W, flexShrink: 0, aspectRatio: "16 / 9", borderRadius: "30px", bgcolor: GREY }} />)}
            </Box>
          </Box>
        ))}
      </Box>
    </Pulse>
  );
}

/** A few lines of text on their way. */
export function TextShapes({ lines = 3, label }: { lines?: number; label: string }) {
  return (
    <Pulse label={label}>
      <Box sx={{ display: "grid", gap: 1.25, mt: 2, maxWidth: 620 }}>
        {Array.from({ length: lines }, (_, i) => <Box key={i} sx={line(i === lines - 1 ? "55%" : "100%")} />)}
      </Box>
    </Pulse>
  );
}

/** Posters on their way, in a wrapping row. */
export function PosterShapes({ count = 6, width, label }: { count?: number; width: any; label: string }) {
  return (
    <Pulse label={label}>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: { xs: 1.5, md: 2.5 } }}>
        {Array.from({ length: count }, (_, i) => <Box key={i} sx={{ width, aspectRatio: "2 / 3", borderRadius: 2.5, bgcolor: GREY }} />)}
      </Box>
    </Pulse>
  );
}
