/**
 * The player panel's "Find subtitles online": languages to search in, then what OpenSubtitles has
 * for this movie or episode (made for this very file first). OK on one downloads it, keeps it with
 * the video in Telegram and turns it on.
 */
import { NS } from "@config";
import { Box, CircularProgress, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import type { Title, Video } from "./model";
import { OS_LANGS, type OsResult, osLang, saveSubtitle, searchSubtitles } from "./opensubs";
import { Pill, TrackOption } from "./panelControls";
import { showLang } from "./watchPrefs";

const POPULAR = ["en", "es", "fr", "de", "pt-br", "ar", "hi", "bn", "id", "tr"];
const SHOWN = 30;

/** The subtitle languages you use (this show's, the last one picked, the device's), else English. */
export function preferredLangs(t: Title): string[] {
  const out = [showLang(t.id)?.sub, localStorage.getItem(`${NS}-sub-lang`), navigator.language, "en"].map(osLang).filter(Boolean);
  return [...new Set(out)].slice(0, 2);
}

export function FindSubtitles({ t, v, onSaved, onBack }: { t: Title; v: Video; onSaved: (key: string, label: string, remaining?: number) => void; onBack: () => void }) {
  const [langs, setLangs] = useState<string[]>(() => preferredLangs(t));
  const [more, setMore] = useState(false);
  const [results, setResults] = useState<OsResult[] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState<number | null>(null);
  const [tries, setTries] = useState(0);
  const run = useRef(0);

  useEffect(() => {
    const n = ++run.current;
    setResults(null);
    setError("");
    const id = setTimeout(() => {
      searchSubtitles(t, v, langs)
        .then((r) => n === run.current && setResults(r))
        .catch((e) => n === run.current && setError(String(e?.message || e)));
    }, 350);
    return () => clearTimeout(id);
  }, [langs.join(","), tries]);

  const toggle = (l: string) => setLangs((cur) => (cur.includes(l) ? (cur.length > 1 ? cur.filter((x) => x !== l) : cur) : [...cur, l]));
  const pick = async (r: OsResult) => {
    if (saving !== null) return;
    setSaving(r.fileId);
    setError("");
    try {
      const s = await saveSubtitle(v, r);
      onSaved(s.key, s.label, s.remaining);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setSaving(null);
    }
  };
  const langList = more ? Object.keys(OS_LANGS) : [...new Set([...langs, ...POPULAR])];

  return (
    <Box data-testid="find-subs" sx={{ display: "grid", gap: 2, alignContent: "start" }}>
      <Box>
        <TrackOption label="Back" on={false} onClick={onBack} />
        <Typography variant="h6" sx={{ mt: 1 }}>Subtitles online</Typography>
        <Typography variant="body2" color="text.secondary">From OpenSubtitles.com. The one you pick is kept with this video, on all your devices.</Typography>
      </Box>
      <Box data-testid="os-langs" sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
        {langList.map((l) => <Pill key={l} on={langs.includes(l)} onClick={() => toggle(l)} label={OS_LANGS[l]} />)}
        <Pill on={false} onClick={() => setMore((m) => !m)} label={more ? "Fewer languages" : "More languages"} />
      </Box>
      {error && (
        <Box data-testid="os-error">
          <Typography color="warning.main" sx={{ px: 0.5, mb: 0.5 }}>{error}</Typography>
          <TrackOption label="Try again" on={false} onClick={() => setTries((x) => x + 1)} />
        </Box>
      )}
      {!results && !error && (
        <Box data-testid="os-searching" sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 0.5, color: "text.secondary" }}>
          <CircularProgress size={20} /> Searching…
        </Box>
      )}
      {results && !results.length && <Typography data-testid="os-none" color="text.secondary" sx={{ px: 0.5 }}>Nothing found in {langs.map((l) => OS_LANGS[l]).join(" or ")}. Try other languages.</Typography>}
      {results && results.length > 0 && (
        <Box data-testid="os-results">
          {results.slice(0, SHOWN).map((r, i) => (
            <Box key={r.fileId} data-testid="os-result" data-match={r.match || undefined}>
              <TrackOption on={false} autoFocus={i === 0} disabled={saving !== null && saving !== r.fileId} onClick={() => pick(r)}
                label={saving === r.fileId ? "Downloading…" : `${OS_LANGS[r.lang] || r.lang}${r.hi ? " · SDH" : ""}`}
                detail={
                  <>
                    {r.release}
                    <br />
                    {[r.match ? "Made for this file" : "", `${r.downloads.toLocaleString()} downloads`, r.machine ? "Machine translated" : ""].filter(Boolean).join(" · ")}
                  </>
                } />
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
