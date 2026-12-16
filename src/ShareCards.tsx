/**
 * Shared libraries in Settings. "Share your library": your shares (make one, show its invite link,
 * change what it holds, stop it). "Shared with you": libraries other people share with you (join
 * with an invite link, leave). The work is in sharing.ts (yours) and shared.ts (theirs).
 */
import { plainText } from "@core/plainError";
import { CheckBoxOutlineBlankRounded, CheckBoxRounded } from "@mui/icons-material";
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, InputBase, Typography } from "@mui/material";
import { useLibrary } from "@core/library";
import type { ShareDef } from "@core/types";
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { useAllTitles } from "./data";
import { buildLibrary, CATS, norm, type Title } from "./model";
import { keyOf, keysOf, listHash } from "./mylist";
import { joinShared, leaveShared, refreshShared, shareLabel, useShared } from "./shared";
import { createShare, MAX_SHARE_TITLES, sharedTitles, stopShare, updateShare, useShares, useShareStatus } from "./sharing";

const card = { mt: 5, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" };
const field = { px: 2, py: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)" };
const catLabel = (k: string) => CATS.find((c) => c.key === k)?.label || k;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function whatText(d: Pick<ShareDef, "cs" | "ti">) {
  return [...(d.cs || []).map(catLabel), ...(d.ti?.length ? [plural(d.ti.length, "single title")] : [])].join(" · ");
}

type Ask = { title: string; text: string; ok: string; run: () => Promise<unknown> } | null;

function Confirm({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  return (
    <Dialog open={!!ask} onClose={onClose} PaperProps={{ "data-nav-layer": true, "data-testid": "share-confirm" } as any}>
      <DialogTitle>{ask?.title}</DialogTitle>
      <DialogContent><Typography color="text.secondary">{ask?.text}</Typography></DialogContent>
      <DialogActions>
        <Button data-nav data-nav-autofocus autoFocus onClick={onClose}>Cancel</Button>
        <Button data-nav color="error" variant="contained" data-testid="share-confirm-ok" onClick={() => { const a = ask; onClose(); a?.run(); }}>{ask?.ok}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- your shares ------------------------------------------------------------------------------

function statusText(def: ShareDef, titles: number) {
  const s = useShareStatus.getState()[def.id];
  if (!s) return plural(titles, "title");
  if (s.state === "checking") return `${plural(s.titles ?? titles, "title")} · Checking…`;
  if (s.state === "copying") return `${plural(s.titles ?? titles, "title")} · Copying ${s.done || 0} of ${s.total || 0}…`;
  if (s.state === "waiting" || s.state === "error" || s.state === "gone") return s.msg || "Couldn't check it";
  return `${plural(s.titles ?? titles, "title")} · Up to date`;
}

export function ShareCard() {
  const backend = useLibrary((s) => s.backend);
  const offline = useLibrary((s) => s.offline);
  const shares = useShares();
  useShareStatus(); // follow the copying
  const titles = useAllTitles();
  const [editing, setEditing] = useState<ShareDef | "new" | null>(null);
  const [shown, setShown] = useState<ShareDef | null>(null);
  const [ask, setAsk] = useState<Ask>(null);
  const [msg, setMsg] = useState("");
  if (!backend?.createShare) return null;
  const run = async (fn: () => Promise<unknown>) => {
    setMsg("");
    try {
      await fn();
    } catch (e: any) {
      setMsg(plainText(e));
    }
  };
  return (
    <Box sx={card} data-testid="share-card">
      <Typography variant="h6">Share your library</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        Share movies and shows with friends: whole sections, or titles you pick. They watch in Nimbus TV with their own Telegram account.
        They don't see what you watched, your profiles or My List, and nothing is uploaded again.
      </Typography>
      <Button data-nav variant="contained" sx={{ mt: 2 }} disabled={offline || !titles.length} data-testid="share-new" onClick={() => setEditing("new")}>New share</Button>
      {shares.length > 0 && (
        <Box sx={{ mt: 2.5 }}>
          {shares.map((d) => (
            <Box key={d.id} data-testid="share-row" sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap", py: 1, borderTop: "1px solid", borderColor: "divider" }}>
              <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700 }} noWrap>{d.n}</Typography>
                <Typography variant="body2" color="text.secondary" noWrap>{whatText(d)}</Typography>
                <Typography variant="body2" color="text.secondary" data-testid="share-status">{statusText(d, sharedTitles(d, titles).length)}</Typography>
              </Box>
              <Button data-nav size="small" data-testid="share-invite" disabled={!d.lk} onClick={() => setShown(d)}>Invite</Button>
              <Button data-nav size="small" data-testid="share-change" disabled={offline} onClick={() => setEditing(d)}>Change</Button>
              <Button data-nav size="small" color="error" data-testid="share-stop" disabled={offline} onClick={() => setAsk({
                title: `Stop sharing “${d.n}”?`, ok: "Stop sharing",
                text: "Its Telegram channel is deleted, so everyone you invited loses it. Your own library doesn't change. Anything they downloaded to their devices stays there.",
                run: () => run(() => stopShare(d)),
              })}>Stop sharing</Button>
            </Box>
          ))}
        </Box>
      )}
      {shares.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          New movies and episodes in a shared section are added while Nimbus TV is open on one of your devices. Friends can also open a share's
          channel in Telegram itself.
        </Typography>
      )}
      {msg && <Typography color="warning.main" sx={{ mt: 1.5 }} data-testid="share-msg">{msg}</Typography>}
      {editing && <ShareDialog def={editing === "new" ? null : editing} titles={titles} onClose={() => setEditing(null)} onMade={(d) => { setEditing(null); setShown(d); }} />}
      <InviteDialog def={shown} onClose={() => setShown(null)} />
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </Box>
  );
}

function Choice({ on, label, sub, onClick, testid, autofocus }: { on: boolean; label: string; sub?: string; onClick: () => void; testid?: string; autofocus?: boolean }) {
  return (
    <Button data-nav data-nav-autofocus={autofocus || undefined} autoFocus={autofocus} data-testid={testid} aria-pressed={on} variant={on ? "contained" : "outlined"} onClick={onClick}
      sx={{ flexDirection: "column", alignItems: "flex-start", textAlign: "left", textTransform: "none", py: 1, px: 2 }}>
      <Typography sx={{ fontWeight: 700 }}>{label}</Typography>
      {sub && <Typography variant="body2" sx={{ opacity: 0.8 }}>{sub}</Typography>}
    </Button>
  );
}

/** Make a share, or change what one holds: whole sections, and single titles. */
function ShareDialog({ def, titles, onClose, onMade }: { def: ShareDef | null; titles: Title[]; onClose: () => void; onMade: (d: ShareDef) => void }) {
  const account = useLibrary((s) => s.account);
  const first = (account?.name || "").trim().split(/\s+/)[0];
  const [name, setName] = useState(def?.n || (first ? `${first}'s library` : "My library"));
  const [cs, setCs] = useState<string[]>(def?.cs || []);
  // Picked titles, by the key a title is added under (as My List does).
  const [picked, setPicked] = useState<Set<string>>(() => new Set((def ? sharedTitles({ ti: def.ti }, titles) : []).map((t) => listHash(keyOf(t)))));
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sections = CATS.map((c) => ({ ...c, n: titles.filter((t) => t.cat === c.key).length })).filter((c) => c.n || cs.includes(c.key));
  const isPicked = (t: Title) => picked.has(listHash(keyOf(t))) || keysOf(t).some((k) => picked.has(listHash(k)));
  const list = useMemo(() => {
    const words = norm(q).split(" ").filter(Boolean);
    return titles
      .filter((t) => t.cat !== "unsorted" && !cs.includes(t.cat) && words.every((w) => norm(`${t.name} ${t.year || ""}`).includes(w)))
      .sort((a, b) => Number(isPicked(b)) - Number(isPicked(a)) || a.name.localeCompare(b.name))
      .slice(0, 40);
  }, [titles, q, cs, picked]);
  const toggle = (t: Title) => {
    const next = new Set(picked);
    if (isPicked(t)) keysOf(t).concat(keyOf(t)).forEach((k) => next.delete(listHash(k)));
    else next.add(listHash(keyOf(t)));
    setPicked(next);
  };
  // Titles in a picked section are shared with it; only the others are kept as single titles.
  const singles = titles.filter((t) => t.cat !== "unsorted" && !cs.includes(t.cat) && isPicked(t));
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const what = { cs, ti: singles.map((t) => listHash(keyOf(t))) };
      if (def) {
        await updateShare(def, what);
        onClose();
      } else onMade(await createShare(name, what));
    } catch (e: any) {
      setError(plainText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth PaperProps={{ "data-nav-layer": true, "data-testid": "share-dialog" } as any}>
      <DialogTitle>{def ? `Change “${def.n}”` : "New share"}</DialogTitle>
      <DialogContent>
        {!def && (
          <>
            <Typography color="text.secondary" sx={{ mb: 1 }}>Name (your friends see it)</Typography>
            <InputBase value={name} onChange={(e) => setName(e.target.value)} inputProps={{ "data-nav": true, "aria-label": "Name of the share", "data-testid": "share-name", maxLength: 60 }} sx={{ ...field, width: "100%", maxWidth: 420 }} />
          </>
        )}
        <Typography color="text.secondary" sx={{ mt: def ? 0 : 2.5, mb: 1 }}>Whole sections (what you add to them later is shared too)</Typography>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {sections.map((c, i) => (
            <Choice key={c.key} on={cs.includes(c.key)} label={c.label} sub={plural(c.n, "title")} testid={`share-cat-${c.key}`} autofocus={!!def && i === 0}
              onClick={() => setCs(cs.includes(c.key) ? cs.filter((x) => x !== c.key) : [...cs, c.key])} />
          ))}
        </Box>
        <Typography color="text.secondary" sx={{ mt: 2.5, mb: 1 }}>
          Or single titles{singles.length ? ` · ${singles.length} picked` : ""}
        </Typography>
        <InputBase value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a title" inputProps={{ "data-nav": true, "aria-label": "Find a title", "data-testid": "share-find" }} sx={{ ...field, width: "100%", maxWidth: 420, mb: 1 }} />
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 0.5, maxHeight: 300, overflowY: "auto" }}>
          {list.map((t) => {
            const on = isPicked(t);
            return (
              <Button key={t.id} data-nav data-testid="share-title" aria-pressed={on} onClick={() => toggle(t)}
                startIcon={on ? <CheckBoxRounded /> : <CheckBoxOutlineBlankRounded />}
                sx={{ justifyContent: "flex-start", textTransform: "none", color: "#fff", textAlign: "left", "&:focus-visible": { outline: "2px solid #fff" } }}>
                <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.name}{t.year ? ` (${t.year})` : ""}</Box>
              </Button>
            );
          })}
          {!list.length && <Typography color="text.secondary" sx={{ py: 1 }}>{q ? "No title matches." : "Every title is in a picked section."}</Typography>}
        </Box>
        {singles.length > MAX_SHARE_TITLES && <Typography color="warning.main" sx={{ mt: 1 }}>Up to {MAX_SHARE_TITLES} single titles: share a whole section instead.</Typography>}
        {error && <Typography color="warning.main" sx={{ mt: 2 }} data-testid="share-error">{error}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button data-nav onClick={onClose}>Cancel</Button>
        <Button data-nav variant="contained" data-testid="share-save" disabled={busy || (!cs.length && !singles.length) || (!def && !name.trim())} onClick={save}>
          {busy ? (def ? "Saving…" : "Making the share…") : def ? "Save" : "Share"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** The invite link, with a QR code: a TV can't send a link, but a phone that scans it can. */
function InviteDialog({ def, onClose }: { def: ShareDef | null; onClose: () => void }) {
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const url = def?.lk || "";
  useEffect(() => {
    setQr("");
    setCopied(false);
    if (url) QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setQr, () => {});
  }, [url]);
  return (
    <Dialog open={!!def} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ "data-nav-layer": true, "data-testid": "share-invite-dialog" } as any}>
      <DialogTitle>Invite to “{def?.n}”</DialogTitle>
      <DialogContent>
        <Box sx={{ display: "flex", gap: 3, alignItems: "center", flexWrap: "wrap" }}>
          <Box sx={{ flex: "1 1 260px", minWidth: 0 }}>
            <Typography color="text.secondary">
              Scan it with your phone and send it to the friends you share with. They open it, join in Telegram, then open Nimbus TV with that
              Telegram account: the titles are in their library. (Or they paste it in Settings → Shared with you.)
            </Typography>
            <Typography data-testid="share-link" sx={{ mt: 2, p: 1.5, borderRadius: 2, bgcolor: "rgba(0,0,0,0.35)", fontFamily: "monospace", fontSize: 16, wordBreak: "break-all" }}>{url}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>Anyone with the link can join, so send it only to people you share with.</Typography>
          </Box>
          {qr && <Box component="img" src={qr} alt="QR code for the invite link" data-testid="share-qr" sx={{ width: 180, height: 180, borderRadius: 2, bgcolor: "#fff", p: 1 }} />}
        </Box>
      </DialogContent>
      <DialogActions>
        {navigator.clipboard && <Button data-nav onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy link"}</Button>}
        <Button data-nav data-nav-autofocus autoFocus variant="contained" onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- shared with you ------------------------------------------------------------------------

export function SharedWithYouCard() {
  const backend = useLibrary((s) => s.backend);
  const offline = useLibrary((s) => s.offline);
  const { list, checking, error } = useShared();
  const counts = useMemo(() => new Map(list.map((s) => [s.id, buildLibrary(s.files).length])), [list]);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [ask, setAsk] = useState<Ask>(null);
  if (!backend?.joinShare) return null;
  const join = async () => {
    setBusy(true);
    setMsg("");
    try {
      const s = await joinShared(link);
      setLink("");
      setMsg(`Joined: ${s.name || s.title}. Its titles are in your library.`);
    } catch (e: any) {
      setMsg(plainText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box sx={card} data-testid="shared-card">
      <Typography variant="h6">Shared with you</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        Libraries friends share with you. Their titles show in your library and play like your own, but stay theirs: you can't change or
        delete them. What you watch stays yours.
      </Typography>
      {list.length > 0 ? (
        <Box sx={{ mt: 2 }}>
          {list.map((s) => (
            <Box key={s.id} data-testid="shared-row" sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap", py: 1, borderTop: "1px solid", borderColor: "divider" }}>
              <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700 }} noWrap>{s.name || s.title}</Typography>
                <Typography variant="body2" color="text.secondary" noWrap>{[s.owner ? `Shared by ${s.owner}` : "", plural(counts.get(s.id) || 0, "title")].filter(Boolean).join(" · ")}</Typography>
              </Box>
              <Button data-nav size="small" color="error" data-testid="shared-leave" disabled={offline} onClick={() => setAsk({
                title: `Leave “${s.name || s.title}”?`, ok: "Leave",
                text: "Its titles go from your library. To watch them again, you'd need the invite link again.",
                run: async () => {
                  try {
                    await leaveShared(s.id);
                  } catch (e: any) {
                    setMsg(plainText(e));
                  }
                },
              })}>Leave</Button>
            </Box>
          ))}
        </Box>
      ) : (
        <Typography sx={{ mt: 2 }} data-testid="shared-empty">
          Nothing yet. When someone shares their library with you, open their invite link on your phone and join in Telegram: it shows up here.
        </Typography>
      )}
      <Typography color="text.secondary" sx={{ mt: 2, mb: 1 }}>Or paste an invite link</Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "center" }}>
        <InputBase value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://t.me/+…" autoComplete="off"
          inputProps={{ "data-nav": true, "aria-label": "Invite link", "data-testid": "shared-link" }} sx={{ ...field, minWidth: 280, flex: "1 1 280px" }} />
        <Button data-nav variant="contained" data-testid="shared-join" disabled={busy || offline || !link.trim()} onClick={join}>{busy ? "Joining…" : "Join"}</Button>
        <Button data-nav variant="outlined" data-testid="shared-check" disabled={checking || offline} onClick={() => void refreshShared(true)}>{checking ? "Checking…" : "Check again"}</Button>
      </Box>
      {(msg || error) && <Typography color={msg.startsWith("Joined") ? "success.main" : "warning.main"} sx={{ mt: 1.5 }} data-testid="shared-msg">{msg || error}</Typography>}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </Box>
  );
}

/** "From Alex": the share a title comes from, if every copy of it is shared with you. */
export function useShareOf(t: Title | undefined): string | undefined {
  const list = useShared((s) => s.list);
  return useMemo(() => {
    if (!t || !list.length) return undefined;
    const ids = new Set(t.videos.map((v) => v.file.key.match(/^[mg]:share:([^:]+):/)?.[1] || ""));
    if (ids.size !== 1 || ids.has("")) return undefined;
    const s = list.find((x) => ids.has(x.id));
    return s ? shareLabel(s) : undefined;
  }, [t, list]);
}

/** Titles of each library shared with you, for Home. */
export function useSharedRows(titles: Title[]): { id: string; label: string; titles: Title[] }[] {
  const list = useShared((s) => s.list);
  return useMemo(() => {
    if (!list.length) return [];
    return list
      .map((s) => {
        const prefix = `share:${s.id}:`;
        const mine = titles.filter((t) => t.videos.some((v) => v.file.key.slice(2).startsWith(prefix)));
        return { id: s.id, label: shareLabel(s), titles: mine };
      })
      .filter((r) => r.titles.length);
  }, [list, titles]);
}
