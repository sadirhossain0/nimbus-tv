/**
 * Cast to a Chromecast or Google TV (Android phones): the devices on this Wi-Fi, found while this
 * panel is open. The app's engine plays the film to the one you pick, converting what it can't play.
 */
import { ArrowBackRounded, CastConnectedRounded, CastRounded, TvRounded } from "@mui/icons-material";
import { Box, Button, CircularProgress, IconButton, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { NativeMedia } from "./nativeMedia";

export function CastPanel({ media, casting, onClose }: { media: NativeMedia; casting: string; onClose: () => void }) {
  const [devices, setDevices] = useState(NativeMedia.castDevices());
  const [looked, setLooked] = useState(0);
  useEffect(() => {
    NativeMedia.castScan(true);
    const id = setInterval(() => {
      setDevices(NativeMedia.castDevices());
      setLooked((n) => n + 1);
    }, 1000);
    return () => {
      clearInterval(id);
      NativeMedia.castScan(false);
    };
  }, []);
  const slow = looked >= 8 && !devices.length;

  return (
    <Box data-testid="cast-panel">
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5 }}>
        <IconButton data-pbtn onClick={onClose} aria-label="Back" sx={{ color: "#fff" }}><ArrowBackRounded /></IconButton>
        <Typography variant="h6">Play on a TV</Typography>
      </Box>

      {casting && (
        <Box sx={{ mb: 2, p: 1.5, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)" }}>
          <Typography sx={{ display: "flex", alignItems: "center", gap: 1, fontWeight: 700 }}><CastConnectedRounded /> Playing on {casting}</Typography>
          <Button data-pbtn data-testid="cast-stop-panel" variant="outlined" sx={{ mt: 1.5, color: "#fff", borderColor: "rgba(255,255,255,0.5)" }}
            onClick={() => { media.stopCasting(); onClose(); }}>Stop casting</Button>
        </Box>
      )}

      <Box role="list" aria-label="TVs on this Wi-Fi" sx={{ display: "grid", gap: 1 }}>
        {devices.filter((d) => d.name !== casting).map((d) => (
          <Button key={d.id} role="listitem" data-pbtn data-testid="cast-device" onClick={() => { media.castTo(d.id); onClose(); }} startIcon={<TvRounded />}
            sx={{ justifyContent: "flex-start", color: "#fff", bgcolor: "rgba(255,255,255,0.06)", py: 1.25, px: 2, borderRadius: 2, textTransform: "none", fontSize: 16,
              "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.16)", outline: "2px solid #fff" } }}>
            {d.name}
          </Button>
        ))}
      </Box>

      <Box role="status" sx={{ mt: 2, display: "flex", gap: 1.25, alignItems: "flex-start", color: "text.secondary" }}>
        {!slow && <CircularProgress size={18} sx={{ mt: 0.25, flexShrink: 0 }} />}
        {slow && <CastRounded sx={{ fontSize: 20, mt: 0.25 }} />}
        <Typography variant="body2" data-testid="cast-looking">
          {slow
            ? "No Chromecast or Google TV found. Check that your phone and the TV are on the same Wi-Fi, and that the TV is on."
            : devices.length ? "Still looking…" : "Looking for Chromecasts and Google TVs on your Wi-Fi…"}
        </Typography>
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        Your phone sends the film to the TV, so keep it on the same Wi-Fi; it can be locked. Files the TV can't play are converted on the way, which uses more battery. Subtitles don't show on the TV yet.
      </Typography>
    </Box>
  );
}
