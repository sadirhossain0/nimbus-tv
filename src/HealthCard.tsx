import { Box, Button, Typography } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { ago } from "@core/backupHealth";
import { sync, useLibrary } from "@core/library";
import { chunkCacheSize, clearChunkCache } from "@core/reader";
import { clearThumbCache, thumbCacheSize } from "@core/thumbs";
import { useTitles } from "./data";
import { go } from "./nav";
import { waiting } from "./organize";

type Tone = "ok" | "busy" | "warn" | "bad";
const COLOR: Record<Tone, string> = { ok: "#4ade80", busy: "#60a5fa", warn: "#fbbf24", bad: "#f87171" };
const WORD: Record<Tone, string> = { ok: "Fine", busy: "Working", warn: "Needs a look", bad: "Problem" };
const fmtSize = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : "under 1 MB");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function Row({ id, label, tone, title, detail, action }: { id: string; label: string; tone: Tone; title: string; detail?: string; action?: React.ReactNode }) {
  return (
    <Box data-testid={`tv-health-${id}`} data-tone={tone} sx={{ display: "flex", alignItems: "center", gap: 2, py: 1.5, borderTop: "1px solid", borderColor: "divider" }}>
      <Box role="img" aria-label={WORD[tone]} sx={{ width: 12, height: 12, borderRadius: "50%", bgcolor: COLOR[tone], flexShrink: 0 }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" color="text.secondary">{label}</Typography>
        <Typography sx={{ fontWeight: 600 }}>{title}</Typography>
        {detail && <Typography variant="body2" color="text.secondary">{detail}</Typography>}
      </Box>
      {action}
    </Box>
  );
}

/** One look at whether the library is OK: Telegram, files, downloads to sort, and what this device caches. */
export function HealthCard() {
  const { backend, syncing, lastSync, error, offline } = useLibrary();
  const files = useLibrary((s) => s.files);
  const titles = useTitles();
  const demo = backend?.kind === "demo";
  const broken = useMemo(() => files.filter((f) => !f.trashed && f.missing.length && !f.folder.startsWith("/.art")).length, [files]);
  const toSort = useMemo(() => waiting(titles).length, [titles]);
  const [cache, setCache] = useState<number | null>(null);
  const measure = async () => setCache((await thumbCacheSize()) + chunkCacheSize());
  useEffect(() => { measure().catch(() => setCache(0)); }, []);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);

  const tg: [Tone, string, string] = demo ? ["ok", "Demo library", "Nothing here is stored in Telegram."]
    : offline ? ["warn", "Offline", "Showing the saved library. Only downloaded videos play until you're back online."]
    : error ? ["bad", "Can't reach Telegram", error.replace(/^Sync failed:\s*/, "")]
    : syncing ? ["busy", "Checking Telegram…", lastSync ? `Last checked ${ago(lastSync)}.` : "Getting your library."]
    : lastSync ? ["ok", "Connected to Telegram", `Library checked ${ago(lastSync)}.`]
    : ["busy", "Connecting to Telegram…", ""];

  return (
    <Box data-testid="tv-health" sx={{ mt: 4, p: 3, pb: 1.5, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6" sx={{ mb: 1 }}>Library health</Typography>
      <Row id="telegram" label="Telegram" tone={tg[0]} title={tg[1]} detail={tg[2]}
        action={!demo && !syncing ? <Button data-nav variant="outlined" data-testid="tv-health-sync" onClick={() => sync().catch(() => {})}>Check now</Button> : undefined} />
      <Row id="files" label="Videos" tone={broken ? "bad" : "ok"}
        title={broken ? `${plural(broken, "file")} ${broken === 1 ? "is" : "are"} missing parts` : "Every video is complete"}
        detail={broken ? "Upload those files again to play them." : undefined} />
      <Row id="sort" label="Sorting" tone={toSort ? "warn" : "ok"}
        title={toSort ? `${plural(toSort, "download")} to sort` : "Nothing waiting to be sorted"}
        action={toSort ? <Button data-nav variant="outlined" data-testid="tv-health-open-sort" onClick={() => go({ name: "sort" })}>Sort</Button> : undefined} />
      <Row id="cache" label="Cache on this device" tone="ok"
        title={cache == null ? "Measuring…" : cache ? `${fmtSize(cache)} of pictures and video` : "Nothing cached yet"}
        detail="Kept so things open faster. Clearing it is safe."
        action={cache ? <Button data-nav variant="outlined" data-testid="tv-health-clear" onClick={async () => { await clearThumbCache(); clearChunkCache(); await measure(); }}>Clear</Button> : undefined} />
    </Box>
  );
}
