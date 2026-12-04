/** Settings → Subtitles online: OpenSubtitles.com, with the app's built-in key or one set on this device. */
import { Box, Button, InputBase, Typography } from "@mui/material";
import { useState } from "react";
import { osAvailable, osKeyBuiltIn, osOwnKey, setOsKey } from "./opensubs";

export function SubsOnlineCard() {
  const [key, setKey] = useState("");
  const [, redraw] = useState(0);
  const [msg, setMsg] = useState("");
  const [useOwn, setUseOwn] = useState(false);
  const built = osKeyBuiltIn();
  const on = osAvailable();
  const own = osOwnKey();
  return (
    <Box data-testid="subs-online-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Subtitles online</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }} data-testid="subs-online-status">
        {on
          ? "While a video plays, open Subtitles and choose “Find subtitles online…”: OpenSubtitles.com's subtitles for it, the ones made for your file first. The one you pick is kept with the video, on all your devices."
          : "Add a free OpenSubtitles.com API key to find subtitles for any movie or episode from the player."}
      </Typography>
      {built && !own && !useOwn && (
        <Button data-nav data-testid="os-own-key" sx={{ mt: 1.5 }} onClick={() => setUseOwn(true)}>Use my own API key</Button>
      )}
      {(!built || own || useOwn) && (
        <>
          <Box sx={{ display: "flex", gap: 1, mt: 2, flexWrap: "wrap" }}>
            <InputBase type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={own ? "Key saved · paste a new one to replace it" : "OpenSubtitles API key"}
              inputProps={{ "data-nav": true, "aria-label": "OpenSubtitles API key", "data-testid": "os-key" }} sx={{ px: 2, py: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", minWidth: 320, flex: 1 }} />
            <Button data-nav variant="outlined" data-testid="os-key-save" disabled={!key.trim()} onClick={() => {
              setOsKey(key);
              setKey("");
              setMsg("Saved.");
              redraw((x) => x + 1);
            }}>Save</Button>
            {own && <Button data-nav color="error" data-testid="os-key-remove" onClick={() => { setOsKey(""); setUseOwn(false); setMsg(built ? "Your key is removed: the app's own key is used again." : "Key removed."); redraw((x) => x + 1); }}>Remove</Button>}
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {built ? "Optional: used instead of the app's shared key, for example if that one is busy or at its limit. " : ""}Get one at opensubtitles.com: sign in, then Profile → API consumers → New consumer.
          </Typography>
        </>
      )}
      {msg && <Typography sx={{ mt: 1 }}>{msg}</Typography>}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        OpenSubtitles sees which movie or episode you look up and a fingerprint of the video file (to find subtitles made for it); never the file itself. Downloads are limited per day.
      </Typography>
    </Box>
  );
}
