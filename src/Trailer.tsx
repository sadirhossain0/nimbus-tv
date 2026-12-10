/**
 * Trailers from TMDB (they're on YouTube). In the web app they play over the page; the Android app
 * hands them to the YouTube app (on a TV, that's where the remote works best); the Windows and Mac
 * apps open them in the browser, because YouTube won't play inside a page it can't see the address of.
 */
import { CloseRounded, MovieRounded, OpenInNewRounded } from "@mui/icons-material";
import { Box, Button, Dialog, IconButton } from "@mui/material";
import { useEffect, useState } from "react";
import { isAndroidApp } from "../nimbus/src/core/android";
import { useKid } from "./kids";
import type { Info } from "./tmdb";

const watchUrl = (key: string) => `https://www.youtube.com/watch?v=${encodeURIComponent(key)}`;
const inDesktopApp = () => location.protocol === "nimbus:";

export function TrailerButton({ info }: { info: Info | undefined }) {
  const [open, setOpen] = useState(false);
  // Not for kids profiles: the player links out to YouTube, where anything goes.
  const kid = useKid();
  const t = info?.trailer;
  if (!t || kid) return null;
  const play = () => {
    if (isAndroidApp) location.href = watchUrl(t.key); // the app opens it in YouTube
    else if (inDesktopApp()) window.open(watchUrl(t.key), "_blank"); // the app opens it in the browser
    else setOpen(true);
  };
  return (
    <>
      <Button data-nav data-testid="title-trailer" startIcon={<MovieRounded />} onClick={play} sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>Trailer</Button>
      {open && <TrailerPlayer k={t.key} name={t.name} onClose={() => setOpen(false)} />}
    </>
  );
}

function TrailerPlayer({ k, name, onClose }: { k: string; name: string; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => (e.key === "Escape" || e.key === "Backspace" || e.key === "GoBack") && onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [onClose]);
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(k)}?autoplay=1&rel=0&playsinline=1`;
  return (
    <Dialog open fullScreen onClose={onClose} PaperProps={{ "data-nav-layer": true, "data-testid": "trailer-player", sx: { bgcolor: "#000" } } as any}>
      <Box sx={{ position: "absolute", top: 12, right: 12, zIndex: 2, display: "flex", gap: 1 }}>
        <Button data-nav href={watchUrl(k)} target="_blank" rel="noopener" startIcon={<OpenInNewRounded />} sx={{ bgcolor: "rgba(255,255,255,0.12)", color: "#fff" }}>Open on YouTube</Button>
        <IconButton data-nav data-nav-autofocus onClick={onClose} aria-label="Close trailer" sx={{ bgcolor: "rgba(255,255,255,0.12)", color: "#fff" }}><CloseRounded /></IconButton>
      </Box>
      <Box component="iframe" src={src} title={name} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"
        sx={{ border: 0, width: "100%", height: "100%" }} />
    </Dialog>
  );
}
