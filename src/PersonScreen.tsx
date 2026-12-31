/**
 * A person's page (from the cast & crew row): who they are, what of theirs is in your library, and
 * what else they're known for. From TMDB, kept a week on the device.
 */
import { Box, ButtonBase, CircularProgress, Typography } from "@mui/material";
import { TextShapes } from "./Shapes";
import { useEffect, useMemo, useState } from "react";
import { useTitles } from "./data";
import { Face } from "./info";
import { openTitle, peekCredit } from "./Peek";
import { type Credit, type PersonInfo, img, loadPerson, useTmdb } from "./tmdb";
import { Card, GUTTER, titleMeta } from "./ui";
import type { Title } from "./model";

export function PersonPage({ id, label }: { id: number; label: string }) {
  const [p, setP] = useState<PersonInfo | null>(null);
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const titles = useTitles();
  const matches = useTmdb((s) => s.matches);
  const infos = useTmdb((s) => s.info);

  useEffect(() => {
    setP(null);
    setError("");
    loadPerson(id).then(setP, (e) => setError(navigator.onLine === false ? "You're offline." : String(e?.message || e)));
  }, [id]);

  // In your library: titles whose TMDB entry is one of theirs, or whose cast & crew lists them.
  const mine = useMemo(() => {
    const out: { title: Title; role?: string }[] = [];
    const byKey = new Map((p?.credits || []).map((c) => [`${c.type}:${c.id}`, c]));
    for (const t of titles) {
      const m = matches[t.id];
      if (!m) continue;
      const c = byKey.get(`${m.type}:${m.id}`);
      const info = infos[`${m.type}:${m.id}`];
      const listed = info?.cast.find((x) => x.id === id) || info?.crew?.find((x) => x.id === id);
      if (c || listed) out.push({ title: t, role: c?.role || listed?.character || listed?.job });
    }
    return out.sort((a, b) => (b.title.year || 0) - (a.title.year || 0));
  }, [titles, matches, infos, p, id]);

  const inLib = new Set(mine.map((x) => { const m = matches[x.title.id]!; return `${m.type}:${m.id}`; }));
  const known = (p?.credits || []).filter((c) => !inLib.has(`${c.type}:${c.id}`)).slice(0, 18);
  const facts = [p?.known, p?.born && `Born ${fmtDate(p.born)}${p.place ? ` in ${p.place}` : ""}`, p?.died && `Died ${fmtDate(p.died)}`].filter(Boolean);
  const bio = p?.bio || "";

  return (
    <Box sx={{ px: GUTTER, pt: { xs: 2, md: 5 }, pb: 10 }} data-testid="person-page">
      <Box sx={{ display: "flex", gap: { xs: 2, md: 4 }, alignItems: { xs: "center", md: "flex-start" }, flexDirection: { xs: "column", md: "row" }, mb: 4 }}>
        <Box sx={{ flexShrink: 0 }}><Face name={label} photo={p?.photo} size={180} /></Box>
        <Box sx={{ minWidth: 0, maxWidth: 900, width: { xs: "100%", md: "auto" }, textAlign: { xs: "center", md: "left" }, overflowWrap: "anywhere" }}>
          <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 44 } }} data-testid="person-name">{p?.name || label}</Typography>
          {facts.length > 0 && <Typography sx={{ mt: 1, color: "text.secondary" }}>{facts.join(" · ")}</Typography>}
          {!p && !error && <Box sx={{ width: { md: 620 } }}><TextShapes lines={4} label="Loading" /></Box>}
          {error && <Typography color="warning.main" sx={{ mt: 2 }}>Couldn't load this page: {error}</Typography>}
          {bio && (
            <ButtonBase data-nav data-testid="person-bio" onClick={() => setMore(!more)} focusRipple={false}
              sx={{ display: "block", textAlign: "left", mt: 2, borderRadius: 2, p: 1, mx: -1, "&:focus-visible": { boxShadow: "0 0 0 2px #fff" } }}>
              <Typography sx={{ fontSize: { xs: 15, md: 17 }, lineHeight: 1.55, color: "rgba(255,255,255,0.85)", whiteSpace: "pre-line",
                ...(more ? {} : { display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical", overflow: "hidden" }) }}>{bio}</Typography>
              {bio.length > 320 && <Typography sx={{ mt: 0.5, fontWeight: 700, fontSize: 14 }}>{more ? "Less" : "More"}</Typography>}
            </ButtonBase>
          )}
        </Box>
      </Box>

      {p && (
        <Box data-testid="person-library" sx={{ mb: 4 }}>
          <Typography variant="h6" sx={{ mb: 1.5 }}>In your library</Typography>
          {mine.length ? (
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))", md: "repeat(auto-fill, minmax(260px, 1fr))" }, gap: { xs: 1.5, md: 2.5 } }}>
              {mine.map(({ title: t, role }) => (
                <Card key={t.id} title={t} width="100%" onClick={() => openTitle(t)} sub={role ? `${role} · ${titleMeta(t)}` : titleMeta(t)} />
              ))}
            </Box>
          ) : (
            <Typography color="text.secondary">Nothing else of theirs yet.</Typography>
          )}
        </Box>
      )}

      {known.length > 0 && (
        <Box data-testid="person-known">
          <Typography variant="h6" sx={{ mb: 0.5 }}>Also known for</Typography>
          <Typography sx={{ color: "text.secondary", mb: 1.5, fontSize: 14 }}>Not in your library</Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(3, minmax(0, 1fr))", sm: "repeat(4, minmax(0, 1fr))", md: "repeat(auto-fill, minmax(150px, 1fr))" }, gap: { xs: 1.25, md: 2 } }}>
            {known.map((c) => <Poster key={`${c.type}:${c.id}`} c={c} onClick={() => peekCredit(c, p?.name || label)} />)}
          </Box>
        </Box>
      )}
    </Box>
  );
}

/** A poster of something not in the library: OK or a tap shows what it's about. */
function Poster({ c, onClick }: { c: Credit; onClick: () => void }) {
  const url = img(c.poster, "w185");
  return (
    <ButtonBase data-nav data-testid="person-credit" aria-label={c.title} onClick={onClick} focusRipple={false}
      sx={{ display: "block", minWidth: 0, textAlign: "left", borderRadius: 2, outline: "none", "&:focus-visible": { boxShadow: "0 0 0 3px #fff" } }}>
      <Box sx={{ aspectRatio: "2 / 3", borderRadius: 2, overflow: "hidden", bgcolor: "#1d1a27", display: "grid", placeItems: "center", p: url ? 0 : 1 }}>
        {url ? <Box component="img" src={url} alt="" loading="lazy" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
          : <Typography sx={{ fontWeight: 700, textAlign: "center", fontSize: 14 }}>{c.title}</Typography>}
      </Box>
      <Typography noWrap sx={{ mt: 0.75, fontWeight: 700, fontSize: 13.5 }}>{c.title}</Typography>
      <Typography noWrap sx={{ fontSize: 12, color: "text.secondary" }}>{[c.year, c.role].filter(Boolean).join(" · ")}</Typography>
    </ButtonBase>
  );
}

const fmtDate = (d: string) => {
  const t = new Date(d + "T12:00:00");
  return isNaN(+t) ? d : t.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
};
