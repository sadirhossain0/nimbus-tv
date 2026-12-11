/** Settings → Phone remote: the switch, and the QR code a phone scans to get the remote page. */
import { Box, Button, Switch, Typography } from "@mui/material";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { newRemoteCode, remoteAvailable, setRemoteOn, useRemote } from "./phoneRemote";

const card = { mt: 5, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" };

/** The desktop app's platform: its firewall may ask before the phone can connect. */
const desktop: string | undefined = (window as any).NimbusDesktop?.platform;

export function PhoneRemoteCard() {
  const { on, running, busy, urls, clients, error } = useRemote();
  const [qr, setQr] = useState("");
  const url = urls[0] || "";
  useEffect(() => {
    let live = true;
    if (!url) setQr("");
    else QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: "M" }).then((u) => live && setQr(u), () => live && setQr(""));
    return () => {
      live = false;
    };
  }, [url]);
  if (!remoteAvailable()) return null;
  return (
    <Box sx={card} data-testid="remote-card">
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6">Phone remote</Typography>
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            Steer Nimbus TV from your phone, and type with its keyboard. Nothing to install: scan the code with the phone's camera. The phone
            has to be on the same Wi-Fi.
          </Typography>
        </Box>
        <Switch checked={on} disabled={busy} onChange={(e) => void setRemoteOn(e.target.checked)}
          inputProps={{ "data-nav": true, "aria-label": "Phone remote", "data-testid": "remote-switch" } as any} />
      </Box>
      {on && error && <Typography color="error" sx={{ mt: 2 }} data-testid="remote-error">The remote couldn't start: {error}</Typography>}
      {on && running && !url && (
        <Typography sx={{ mt: 2 }} data-testid="remote-no-network">This device isn't on a network a phone can reach. Connect it to Wi-Fi or a cable, then switch the remote off and on.</Typography>
      )}
      {on && running && url && (
        <Box sx={{ display: "flex", gap: 3, mt: 2.5, flexWrap: "wrap", alignItems: "center" }}>
          {qr ? <Box component="img" src={qr} alt="QR code for the phone remote" data-testid="remote-qr" sx={{ width: 200, height: 200, borderRadius: 2, bgcolor: "#fff" }} />
            : <Box sx={{ width: 200, height: 200 }} />}
          <Box sx={{ flex: 1, minWidth: 240 }}>
            <Typography>Or type this address into the phone's browser:</Typography>
            <Typography data-testid="remote-url" sx={{ mt: 0.5, fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontWeight: 700, wordBreak: "break-all" }}>{url}</Typography>
            {urls.length > 1 && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, wordBreak: "break-all" }}>If it doesn't open, try {urls.slice(1).join(" or ")}</Typography>
            )}
            <Typography data-testid="remote-clients" sx={{ mt: 1.5, fontWeight: 600 }}>
              {clients === 0 ? "No phone connected" : clients === 1 ? "1 phone connected" : `${clients} phones connected`}
            </Typography>
            <Button data-nav variant="outlined" sx={{ mt: 2 }} disabled={busy} onClick={() => void newRemoteCode()} data-testid="remote-new-code">New code</Button>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }} data-testid="remote-code-note">
              Anyone on this network who has the code can steer Nimbus TV, so only show it to people you trust. A new code disconnects every
              phone that scanned the old one, and the code changes by itself after a month without use.
            </Typography>
            {desktop && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }} data-testid="remote-firewall">
                If the phone can't open it: when {desktop === "win32" ? "Windows" : "your computer"} asks whether Nimbus TV may accept connections, allow it
                {desktop === "win32" ? " on private networks" : ""}.
              </Typography>
            )}
          </Box>
        </Box>
      )}
    </Box>
  );
}
