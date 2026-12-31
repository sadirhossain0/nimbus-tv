/** Movie & show info from TMDB on screen: overview line, cast, "Find info", genre rows, Settings card. */
import { SearchRounded, StarRounded } from "@mui/icons-material";
import { TextShapes } from "./Shapes";
import { Box, Button, ButtonBase, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, InputBase, Switch, Typography } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import type { Title } from "./model";
import { fmtDuration } from "./model";
import { go } from "./nav";
import { openTitle } from "./Peek";
import { type Info, type Person, img, searchTmdb, setMatch, setTmdbKey, setTmdbOff, testKey, tmdbKey, tmdbOn, useInfo, useTmdb } from "./tmdb";
import type { SearchResult } from "./tmdbMatch";
import { Card, Row, ROW_MAX, titleMeta } from "./ui";

/** "2010 · ★ 8.4 · Action, Science Fiction · 2h 28m" */
export function infoLine(t: Title, info?: Info) {
  if (!info) return titleMeta(t);
  const bits: string[] = [];
  const y = t.year || info.year;
  if (y) bits.push(String(y));
  if (info.rating) bits.push(`★ ${info.rating.toFixed(1)}`);
  if (info.genres.length) bits.push(info.genres.slice(0, 2).join(", "));
  if (t.kind === "movie" && info.runtime) bits.push(fmtDuration(info.runtime * 60));
  if (t.kind === "show") bits.push(t.seasons.length > 1 ? `${t.seasons.length} seasons` : `${t.videos.length} episode${t.videos.length === 1 ? "" : "s"}`);
  return bits.join(" · ");
}

export function Overview({ title }: { title: Title }) {
  const info = useInfo(title);
  if (!info?.overview) return null;
  return (
    <Box sx={{ maxWidth: 900, mb: 3 }} data-testid="tmdb-overview">
      <Typography sx={{ fontSize: { xs: 15, md: 19 }, lineHeight: 1.55, color: "rgba(255,255,255,0.88)" }}>{info.overview}</Typography>
      {info.genres.length > 0 && <Typography sx={{ mt: 1.25, color: "text.secondary" }}>Genres: {info.genres.join(", ")}</Typography>}
      {info.rating && (
        <Typography sx={{ mt: 0.5, color: "text.secondary", display: "flex", alignItems: "center", gap: 0.5 }}>
          <StarRounded sx={{ fontSize: 18, color: "#f5c542" }} /> {info.rating.toFixed(1)} / 10 on TMDB
        </Typography>
      )}
    </Box>
  );
}

export function CastRow({ title }: { title: Title }) {
  const info = useInfo(title);
  if (!info?.cast.length && !info?.crew?.length) return null;
  const crew = info.crew || [];
  return (
    <Box sx={{ mt: 4 }} data-testid="tmdb-cast" data-row>
      <Typography variant="h6" sx={{ mb: 1.5 }}>Cast & crew</Typography>
      <Box sx={{ display: "flex", gap: 1.5, overflowX: "auto", py: 1, px: 0.5, mx: -0.5, scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
        {crew.map((p) => <PersonChip key={`c${p.id ?? p.name}`} p={p} sub={p.job} />)}
        {info.cast.map((p) => <PersonChip key={`a${p.id ?? p.name}${p.character}`} p={p} sub={p.character} />)}
      </Box>
    </Box>
  );
}

/** A face and a name; opens the person's page (their other titles). */
export function PersonChip({ p, sub }: { p: Person; sub?: string }) {
  const open = () => p.id && go({ name: "person", id: p.id, label: p.name });
  return (
    <ButtonBase data-nav data-testid="person" aria-label={p.name} onClick={open} disabled={!p.id} focusRipple={false}
      sx={{ width: 128, flexShrink: 0, display: "block", textAlign: "center", borderRadius: 3, p: 1, outline: "none",
        "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.1)", boxShadow: "0 0 0 2px #fff" } }}>
      <Face name={p.name} photo={p.photo} size={96} />
      <Typography sx={{ mt: 1, fontWeight: 700, fontSize: 14 }} noWrap>{p.name}</Typography>
      {sub && <Typography sx={{ fontSize: 12.5, color: "text.secondary" }} noWrap>{sub}</Typography>}
    </ButtonBase>
  );
}

export function Face({ name, photo, size }: { name: string; photo?: string; size: number }) {
  return (
    <Box sx={{ width: size, height: size, mx: "auto", borderRadius: "50%", overflow: "hidden", bgcolor: "rgba(255,255,255,0.08)", display: "grid", placeItems: "center", fontSize: size * 0.32, fontWeight: 800, color: "text.secondary" }}>
      {photo ? <Box component="img" src={img(photo, size > 150 ? "w300" : "w185")} alt="" loading="lazy" sx={{ width: "100%", height: "100%", objectFit: "cover" }} /> : name[0]}
    </Box>
  );
}

/** Pick the right movie/show by hand, or say none of them is right. Saved for every device. */
export function FindInfo({ title, open, onClose }: { title: Title; open: boolean; onClose: () => void }) {
  const [q, setQ] = useState(title.name);
  const [res, setRes] = useState<SearchResult[] | null>(null);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const kind = title.kind === "movie" ? "movie" : "tv";
  const run = async () => {
    setRes(null);
    setErr("");
    try {
      setRes(await searchTmdb(q, kind));
    } catch (e: any) {
      setErr(String(e?.message || e));
    }
  };
  useEffect(() => {
    if (open) {
      setQ(title.name);
      run();
    }
  }, [open]);
  const pick = async (r: SearchResult | null) => {
    setSaving(true);
    try {
      await setMatch(title, r);
      onClose();
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" PaperProps={{ "data-nav-layer": true, "data-testid": "find-info" } as any}>
      <DialogTitle>Find info for “{title.name}”</DialogTitle>
      <DialogContent>
        <Box sx={{ display: "flex", gap: 1, mb: 2 }}>
          <InputBase value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} fullWidth
            inputProps={{ "data-nav": true, "aria-label": "Search TMDB", "data-testid": "find-input" }} sx={{ px: 2, py: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", fontSize: 18 }} />
          <Button data-nav variant="contained" startIcon={<SearchRounded />} onClick={run}>Search</Button>
        </Box>
        {err && <Typography color="warning.main">{err}</Typography>}
        {!res && !err && <TextShapes lines={4} label="Searching" />}
        {res && !res.length && <Typography color="text.secondary">Nothing found. Try another name.</Typography>}
        <Box sx={{ display: "grid", gap: 1 }}>
          {res?.slice(0, 10).map((r, i) => (
            <ButtonBase key={r.id} data-nav data-nav-autofocus={i === 0 || undefined} data-testid="find-result" disabled={saving} onClick={() => pick(r)}
              sx={{ display: "flex", gap: 2, p: 1, borderRadius: 2, textAlign: "left", justifyContent: "flex-start", "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.08)", outline: "2px solid #fff" } }}>
              <Box sx={{ width: 64, height: 96, flexShrink: 0, borderRadius: 1, overflow: "hidden", bgcolor: "rgba(255,255,255,0.06)" }}>
                {r.poster_path && <Box component="img" src={img(r.poster_path, "w185")} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />}
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 17 }}>{r.title || r.name} {(r.release_date || r.first_air_date || "").slice(0, 4) && <Box component="span" sx={{ color: "text.secondary", fontWeight: 500 }}>({(r.release_date || r.first_air_date || "").slice(0, 4)})</Box>}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{r.overview}</Typography>
              </Box>
            </ButtonBase>
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button data-nav onClick={() => pick(null)} disabled={saving} data-testid="find-none">None of these</Button>
        <Button data-nav onClick={onClose}>Cancel</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Rows by genre on Home (genres with at least two titles). */
export function GenreRows({ titles }: { titles: Title[] }) {
  const on = useTmdb((s) => s.status !== "off" && s.status !== "badkey");
  const matches = useTmdb((s) => s.matches);
  const infos = useTmdb((s) => s.info);
  const rows = useMemo(() => {
    if (!on) return [];
    const by = new Map<string, Title[]>();
    for (const t of titles) {
      const m = matches[t.id];
      const info = m ? infos[`${m.type}:${m.id}`] : undefined;
      for (const g of info?.genres || []) by.set(g, [...(by.get(g) || []), t]);
    }
    return [...by.entries()].filter(([, l]) => l.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 5);
  }, [titles, matches, infos, on]);
  return (
    <>
      {rows.map(([g, list]) => (
        <Row key={g} title={g} testid="row-genre">
          {list.slice(0, ROW_MAX).map((t) => <Card key={t.id} title={t} onClick={() => openTitle(t)} />)}
        </Row>
      ))}
    </>
  );
}

export function TmdbCard() {
  const status = useTmdb((s) => s.status);
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState("");
  const built = !localStorage.getItem("nimbustv-tmdb-key") && !!tmdbKey();
  const on = tmdbOn();
  return (
    <Box data-testid="tmdb-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
        <Typography variant="h6" sx={{ flex: 1 }}>Movie & show info</Typography>
        {tmdbKey() && <Switch checked={on} onChange={(e) => setTmdbOff(!e.target.checked)} inputProps={{ "aria-label": "Show movie and show info", "data-nav": true } as any} />}
      </Box>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        {status === "badkey" ? "TMDB didn't accept the key. Check it and try again."
          : on ? "Posters, descriptions, ratings, cast and episode names come from TMDB."
          : tmdbKey() ? "Off: only your own pictures and names are shown."
          : "Add a free TMDB key to get posters, descriptions, ratings, cast and episode names."}
      </Typography>
      {!built && (
        <Box sx={{ display: "flex", gap: 1, mt: 2, flexWrap: "wrap" }}>
          <InputBase type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={tmdbKey() ? "Key saved · paste a new one to replace it" : "TMDB API key or read access token"}
            inputProps={{ "data-nav": true, "aria-label": "TMDB key", "data-testid": "tmdb-key" }} sx={{ px: 2, py: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", minWidth: 320, flex: 1 }} />
          <Button data-nav variant="outlined" disabled={!key.trim()} onClick={async () => {
            setTmdbKey(key);
            setKey("");
            setMsg("Checking…");
            setMsg((await testKey()) ? "Key works." : "TMDB didn't accept that key.");
          }}>Save</Button>
        </Box>
      )}
      {msg && <Typography sx={{ mt: 1 }}>{msg}</Typography>}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        TMDB sees the names of the titles it's asked about (never your files). If a title gets the wrong info, open it and choose “Find info”.
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        This product uses the TMDB API but is not endorsed or certified by TMDB.
      </Typography>
    </Box>
  );
}

