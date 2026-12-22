/**
 * "Report a problem" in Nimbus TV. The dialog, the "Something went wrong" message and the crash screen
 * are Nimbus's (shared through the submodule). On a TV there's no easy browser to type in, so it shows
 * a QR code instead: scan it with a phone and the report opens there, ready to read and submit.
 */
import { BugReportRounded, KeyboardRounded } from "@mui/icons-material";
import { openShortcuts } from "@core/shortcutSheet";
import { showShortcuts } from "./shortcuts";
import { Box, Button, Typography } from "@mui/material";
import QRCode from "qrcode";
import { useEffect, useState, type ReactNode } from "react";
import { addNameSource, openReport } from "@core/problems";
import { isAndroidApp } from "../nimbus/src/core/android";
import { useProfiles } from "./profiles";
import { AppBoundary, ProblemToast, ReportDialog } from "../nimbus/src/ui/ReportProblem";
import { isWebOS } from "./remote";

/** A TV: LG webOS, a device with no touch or mouse (Android TV with a remote), or a browser that says it's a TV. */
export const onTV = isWebOS || matchMedia("(pointer: none)").matches || /\bTV\b|AFT[A-Z]|BRAVIA|GoogleTV|SMART-TV|SmartTV/i.test(navigator.userAgent);

function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(url, { margin: 1, width: 320, errorCorrectionLevel: "L" }).then((u) => live && setSrc(u), () => live && setSrc(""));
    return () => {
      live = false;
    };
  }, [url]);
  return src ? <Box component="img" src={src} alt="QR code for the report" sx={{ width: 240, height: 240, borderRadius: 2, bgcolor: "#fff", p: 1 }} /> : <Typography color="text.secondary">Making the code…</Typography>;
}
const renderQr = (url: string) => <Qr url={url} />;

// profile names are taken out of reports too, like file and people names
addNameSource(() => useProfiles.getState().list.map((p) => p.n));

/** Around the whole app: the crash screen, the report dialog and the message. */
export function ProblemLayer({ children }: { children: ReactNode }) {
  return (
    <>
      <AppBoundary>{children}</AppBoundary>
      {/* the Android TV app can open links itself, so it keeps Open on GitHub beside the code */}
      <ReportDialog renderQr={renderQr} tv={onTV} canOpen={!onTV || isAndroidApp} />
      <ProblemToast bottom={onTV ? 32 : 16} />
    </>
  );
}

const card = { mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" };

/** Settings → Report a problem. */
export function ReportCard() {
  return (
    <Box sx={card} data-testid="report-card">
      <Typography variant="h6">Report a problem</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        {onTV
          ? "Shows a code to scan with your phone. The report opens on GitHub with the details filled in; nothing is sent until you submit it there."
          : "Opens a report on GitHub with the details filled in. Nothing is sent until you submit it there. File and people names are taken out."}
      </Typography>
      <Button data-nav data-testid="settings-report" variant="outlined" startIcon={<BugReportRounded />} sx={{ mt: 2 }} onClick={() => openReport()}>Report a problem</Button>
    </Box>
  );
}

/** Settings → About, on a computer: the keyboard shortcuts sheet. */
export function ShortcutsCard() {
  if (!showShortcuts()) return null;
  return (
    <Box sx={card} data-testid="shortcuts-card">
      <Typography variant="h6">Keyboard shortcuts</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>Every shortcut in one list. Press ? any time to see it.</Typography>
      <Button data-nav data-testid="settings-shortcuts" variant="outlined" startIcon={<KeyboardRounded />} sx={{ mt: 2 }} onClick={openShortcuts}>Show shortcuts</Button>
    </Box>
  );
}
