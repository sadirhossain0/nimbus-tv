/**
 * Profiles on screen: "Who's watching?" when the app opens (with two or more), a PIN pad for locked
 * ones, the editor (name, picture, kids, PIN) and Settings → Profiles.
 */
import { plainText } from "@core/plainError";
import { AddRounded, BackspaceRounded, ChildCareRounded, EditRounded, LockRounded, SwitchAccountRounded } from "@mui/icons-material";
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, InputBase, Switch, Typography } from "@mui/material";
import { useLibrary } from "@core/library";
import { useEffect, useState } from "react";
import { section } from "./nav";
import {
  addProfile, AVATARS, chooseProfile, deleteProfile, MAIN, MAX_PROFILES, pinOk, setForKids, switchProfile, updateProfile, useProfiles, type Profile,
} from "./profiles";
import { KIDS_AGES, type KidsAge, ageLabel, ageOf, kidsStatus, useKidsRules } from "./kids";
import { dropMyList } from "./mylist";
import type { Title } from "./model";
import { focusFirst } from "./spatial";
import { useWide } from "./ui";

const errText = (e: any) => plainText(e);

export function Avatar({ p, size = 40 }: { p: Profile; size?: number }) {
  const a = AVATARS[p.a % AVATARS.length] || AVATARS[0];
  return (
    <Box aria-hidden data-testid="avatar" sx={{ width: size, height: size, borderRadius: size > 60 ? 3 : 1.5, background: a.bg, color: a.fg, display: "grid", placeItems: "center",
      fontWeight: 800, fontSize: size * 0.46, lineHeight: 1, flexShrink: 0, userSelect: "none", position: "relative", transition: "transform var(--go-fast)" }}>
      {(p.n.trim()[0] || "?").toUpperCase()}
      {p.kid && size > 60 && (
        <Box sx={{ position: "absolute", bottom: 6, px: 0.75, borderRadius: 1, bgcolor: "rgba(0,0,0,0.55)", color: "#fff", fontSize: 12, fontWeight: 800, letterSpacing: 0.5 }}>KIDS</Box>
      )}
    </Box>
  );
}

/** Asks for a profile's PIN. `onDone(true)` once it's right. */
function PinPad({ p, onDone, title }: { p: Profile; onDone: (ok: boolean) => void; title?: string }) {
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);
  const press = async (d: string) => {
    if (d === "del") return setPin((x) => x.slice(0, -1));
    const next = (pin + d).slice(0, 4);
    setPin(next);
    setWrong(false);
    if (next.length === 4) {
      if (await pinOk(p, next)) onDone(true);
      else {
        setWrong(true);
        setPin("");
      }
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        press(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        press("del");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <Dialog open onClose={() => onDone(false)} PaperProps={{ "data-nav-layer": true, "data-testid": "pin-pad", sx: { bgcolor: "#16141f", borderRadius: 4, p: 1 } } as any}>
      <DialogTitle sx={{ textAlign: "center" }}>{title || `Enter ${p.n}'s PIN`}</DialogTitle>
      <DialogContent sx={{ display: "grid", justifyItems: "center", gap: 2 }}>
        <Box data-testid="pin-dots" data-count={pin.length} sx={{ display: "flex", gap: 1.5, animation: wrong ? "shake var(--go-slow)" : undefined,
          "@keyframes shake": { "25%": { transform: "translateX(-8px)" }, "75%": { transform: "translateX(8px)" } } }}>
          {[0, 1, 2, 3].map((i) => <Box key={i} sx={{ width: 16, height: 16, borderRadius: "50%", border: "2px solid #fff", bgcolor: i < pin.length ? "#fff" : "transparent" }} />)}
        </Box>
        <Typography data-testid="pin-wrong" color="warning.main" sx={{ minHeight: 24 }}>{wrong ? "Wrong PIN. Try again." : ""}</Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 72px)", gap: 1 }}>
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((d, i) =>
            d === "" ? <Box key={i} /> : (
              <ButtonBase key={i} data-nav data-testid={`pin-${d}`} autoFocus={d === "1"} onClick={() => press(d)} aria-label={d === "del" ? "Delete" : d}
                sx={{ height: 56, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", fontSize: 24, fontWeight: 700, "&:hover, &:focus-visible": { bgcolor: "rgba(255,255,255,0.18)", outline: "2px solid #fff" } }}>
                {d === "del" ? <BackspaceRounded /> : d}
              </ButtonBase>
            ),
          )}
        </Box>
      </DialogContent>
      <DialogActions><Button data-nav onClick={() => onDone(false)}>Cancel</Button></DialogActions>
    </Dialog>
  );
}

/** Add or change a profile. */
function ProfileEditor({ p, onClose }: { p: Profile | null; onClose: () => void }) {
  const list = useProfiles((s) => s.list);
  const [name, setName] = useState(p?.n || "");
  const [avatar, setAvatar] = useState(p ? p.a : list.length % AVATARS.length);
  const [kid, setKid] = useState(!!p?.kid);
  const [age, setAge] = useState<KidsAge>(ageOf(p || undefined));
  const [pin, setPin] = useState("");
  const [pinMode, setPinMode] = useState<"keep" | "set" | "remove">("keep");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isMain = p?.id === MAIN;
  const save = async () => {
    if (pinMode === "set" && !/^\d{4}$/.test(pin)) return setErr("The PIN is 4 digits.");
    setBusy(true);
    setErr("");
    try {
      if (p) await updateProfile(p.id, { name, avatar, kid, age, ...(pinMode === "set" ? { pin } : pinMode === "remove" ? { pin: "" } : {}) });
      else await addProfile({ name, avatar, kid, age, pin: pinMode === "set" ? pin : undefined });
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await deleteProfile(p!.id);
      await dropMyList(p!.id);
      onClose();
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };
  const preview: Profile = { id: p?.id || "new", n: name || "?", a: avatar, ...(kid ? { kid: 1 as const } : {}) };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" PaperProps={{ "data-nav-layer": true, "data-testid": "profile-editor", sx: { bgcolor: "#16141f", borderRadius: 4 } } as any}>
      <DialogTitle>{p ? "Edit profile" : "Add a profile"}</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2.5 }}>
        <Box sx={{ display: "flex", gap: 2, alignItems: "center" }}>
          <Avatar p={preview} size={72} />
          <InputBase autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Name"
            inputProps={{ "data-nav": true, "aria-label": "Profile name", "data-testid": "profile-name", maxLength: 20 }}
            sx={{ flex: 1, px: 2, py: 1.25, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", fontSize: 20 }} />
        </Box>
        <Box>
          <Typography color="text.secondary" sx={{ mb: 1 }}>Picture</Typography>
          <Box data-testid="profile-avatars" sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            {AVATARS.map((_, i) => (
              <ButtonBase key={i} data-nav data-testid="profile-avatar" aria-label={`Picture ${i + 1}`} aria-pressed={i === avatar} onClick={() => setAvatar(i)}
                sx={{ borderRadius: 1.5, outline: i === avatar ? "3px solid #fff" : "none", outlineOffset: 2, "&:focus-visible": { outline: "3px solid #fff" } }}>
                <Avatar p={{ ...preview, a: i, kid: undefined }} size={44} />
              </ButtonBase>
            ))}
          </Box>
        </Box>
        {!isMain && (
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2 }}>
            <Box>
              <Typography>Kids profile</Typography>
              <Typography variant="body2" color="text.secondary">Only movies and shows rated for children, and no settings.</Typography>
            </Box>
            <Switch checked={kid} onChange={(e) => setKid(e.target.checked)} inputProps={{ "data-nav": true, "aria-label": "Kids profile", "data-testid": "profile-kid" } as any} />
          </Box>
        )}
        {!isMain && kid && (
          <Box>
            <Typography sx={{ mb: 1 }}>Rated for ages</Typography>
            <Box role="radiogroup" aria-label="Rated for ages" data-testid="profile-ages" sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
              {KIDS_AGES.map((a) => (
                <Button key={a.age} data-nav role="radio" aria-checked={a.age === age} data-testid="profile-age" data-age={a.age} onClick={() => setAge(a.age)}
                  variant={a.age === age ? "contained" : "outlined"}>{a.label}</Button>
              ))}
            </Box>
            <Typography data-testid="profile-age-rated" variant="body2" color="text.secondary" sx={{ mt: 1 }}>{KIDS_AGES.find((a) => a.age === age)!.rated}.</Typography>
          </Box>
        )}
        <Box>
          <Typography>PIN lock</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Asks for 4 digits before this profile opens. It keeps others in your home out of it; it isn't a password.
          </Typography>
          {pinMode === "set" ? (
            <InputBase autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="4 digits" type="password"
              inputProps={{ "data-nav": true, inputMode: "numeric", "aria-label": "New PIN", "data-testid": "profile-pin" }}
              sx={{ width: 160, px: 2, py: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", fontSize: 20, letterSpacing: 6 }} />
          ) : (
            <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
              <Button data-nav variant="outlined" data-testid="profile-pin-set" onClick={() => setPinMode("set")}>{p?.pin && pinMode === "keep" ? "Change PIN" : "Set a PIN"}</Button>
              {p?.pin && pinMode === "keep" && <Button data-nav data-testid="profile-pin-remove" onClick={() => setPinMode("remove")}>Remove PIN</Button>}
              {pinMode === "remove" && <Typography sx={{ alignSelf: "center" }} color="text.secondary">The PIN goes when you save.</Typography>}
            </Box>
          )}
        </Box>
        {err && <Typography data-testid="profile-error" color="warning.main">{err}</Typography>}
        {confirmDelete && (
          <Box data-testid="profile-delete-confirm" sx={{ p: 2, borderRadius: 2, bgcolor: "rgba(255,77,125,0.12)" }}>
            <Typography>Delete {p!.n}? Their Continue watching and watched marks go with it, on every device.</Typography>
            <Box sx={{ display: "flex", gap: 1, mt: 1.5 }}>
              <Button data-nav color="error" variant="contained" data-testid="profile-delete-yes" disabled={busy} onClick={remove}>Delete</Button>
              <Button data-nav onClick={() => setConfirmDelete(false)}>Keep</Button>
            </Box>
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {p && !isMain && !confirmDelete && <Button data-nav color="error" data-testid="profile-delete" onClick={() => setConfirmDelete(true)} sx={{ mr: "auto" }}>Delete profile</Button>}
        <Button data-nav onClick={onClose}>Cancel</Button>
        <Button data-nav variant="contained" data-testid="profile-save" disabled={busy || !name.trim()} onClick={save}>{p ? "Save" : "Add"}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Edit a profile; a locked one asks for its PIN first. */
function useEditor() {
  const [editing, setEditing] = useState<Profile | null | undefined>(undefined);
  const [unlock, setUnlock] = useState<Profile | null>(null);
  const open = (p: Profile | null) => (p?.pin ? setUnlock(p) : setEditing(p));
  const ui = (
    <>
      {unlock && <PinPad p={unlock} title={`${unlock.n}'s PIN, to change the profile`} onDone={(ok) => { setUnlock(null); if (ok) setEditing(unlock); }} />}
      {editing !== undefined && <ProfileEditor p={editing} onClose={() => { setEditing(undefined); setTimeout(focusFirst, 60); }} />}
    </>
  );
  return { open, ui };
}

/** "Who's watching?" */
export function WhoIsWatching() {
  const list = useProfiles((s) => s.list);
  const offline = useLibrary((s) => s.offline);
  const [manage, setManage] = useState(false);
  const [locked, setLocked] = useState<Profile | null>(null);
  const editor = useEditor();
  const wide = useWide();
  const tile = wide ? 140 : 96;
  const pick = (p: Profile) => {
    if (manage) return editor.open(p);
    if (p.pin) return setLocked(p);
    enter(p);
  };
  const enter = (p: Profile) => {
    chooseProfile(p.id);
    section({ name: "home" });
  };
  useEffect(() => {
    const id = setTimeout(focusFirst, 60);
    return () => clearTimeout(id);
  }, [manage]);
  return (
    <Box data-testid="who-is-watching" sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", px: 2, py: 6 }}>
      <Box sx={{ display: "grid", justifyItems: "center", gap: { xs: 3, md: 5 } }}>
        <Typography variant="h3" sx={{ fontSize: { xs: 30, md: 48 }, fontWeight: 800, textAlign: "center" }}>{manage ? "Manage profiles" : "Who's watching?"}</Typography>
        <Box sx={{ display: "flex", gap: { xs: 2, md: 3.5 }, flexWrap: "wrap", justifyContent: "center", maxWidth: 1100 }}>
          {list.map((p, i) => (
            <ButtonBase key={p.id} data-nav data-nav-autofocus={i === 0 || undefined} data-testid="profile-tile" aria-label={`${p.n}${p.pin ? ", locked" : ""}${p.kid ? ", kids" : ""}`}
              onClick={() => pick(p)}
              sx={{ flexDirection: "column", gap: 1.25, p: 1, borderRadius: 3, color: "rgba(255,255,255,0.75)",
                "&:hover, &:focus-visible": { color: "#fff", "& [data-testid=avatar]": { transform: "scale(1.06)", boxShadow: "0 0 0 4px #fff" } } }}>
              <Box sx={{ position: "relative" }}>
                <Avatar p={p} size={tile} />
                {manage && <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", bgcolor: "rgba(0,0,0,0.45)", borderRadius: 3 }}><EditRounded sx={{ fontSize: 40 }} /></Box>}
              </Box>
              <Typography sx={{ fontSize: { xs: 16, md: 20 }, fontWeight: 600, display: "flex", alignItems: "center", gap: 0.5 }}>
                {p.n}{p.pin && <LockRounded sx={{ fontSize: 18, opacity: 0.8 }} />}
              </Typography>
            </ButtonBase>
          ))}
          {manage && list.length < MAX_PROFILES && (
            <ButtonBase data-nav data-testid="profile-add" onClick={() => editor.open(null)} disabled={offline}
              sx={{ flexDirection: "column", gap: 1.25, p: 1, borderRadius: 3, color: "rgba(255,255,255,0.75)", "&:hover, &:focus-visible": { color: "#fff", "& > div": { borderColor: "#fff" } } }}>
              <Box sx={{ width: tile, height: tile, borderRadius: 3, border: "2px dashed rgba(255,255,255,0.4)", display: "grid", placeItems: "center" }}>
                <AddRounded sx={{ fontSize: 56 }} />
              </Box>
              <Typography sx={{ fontSize: { xs: 16, md: 20 }, fontWeight: 600 }}>Add profile</Typography>
            </ButtonBase>
          )}
        </Box>
        <Button data-nav data-testid="profiles-manage" variant="outlined" onClick={() => setManage((m) => !m)} sx={{ px: 4, py: 1, fontSize: 16, color: "#fff", borderColor: "rgba(255,255,255,0.5)" }}>
          {manage ? "Done" : "Manage profiles"}
        </Button>
      </Box>
      {locked && <PinPad p={locked} onDone={(ok) => { const p = locked; setLocked(null); if (ok) enter(p); else setTimeout(focusFirst, 60); }} />}
      {editor.ui}
    </Box>
  );
}

/** The profile button on the rail and in Settings: back to "Who's watching?". */
export function ProfileButton({ compact }: { compact?: boolean }) {
  const list = useProfiles((s) => s.list);
  const active = useProfiles((s) => s.active);
  const p = list.find((x) => x.id === active) || list[0];
  if (list.length < 2) return null;
  return (
    <ButtonBase data-nav data-testid="profile-switch" aria-label={`${p.n}: switch profile`} onClick={switchProfile}
      sx={{ borderRadius: 2, p: 0.5, flexDirection: "column", gap: 0.5, "&:hover, &:focus-visible": { outline: "2px solid #fff" } }}>
      <Avatar p={p} size={compact ? 36 : 40} />
      {!compact && <Typography sx={{ fontSize: 11, fontWeight: 700, maxWidth: 72, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.n}</Typography>}
    </ButtonBase>
  );
}

/** Settings → Profiles. */
export function ProfilesCard() {
  const list = useProfiles((s) => s.list);
  const active = useProfiles((s) => s.active);
  const offline = useLibrary((s) => s.offline);
  const editor = useEditor();
  return (
    <Box data-testid="profiles-card" sx={{ mt: 4, p: 3, borderRadius: 3, bgcolor: "rgba(255,255,255,0.04)", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="h6">Profiles</Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        Everyone gets their own Continue watching, watched marks and next episode, on all your devices. With two or more, the app asks
        who's watching when it opens. Trakt stays with {list[0].n}.
      </Typography>
      <Box sx={{ display: "grid", gap: 1, mt: 2 }}>
        {list.map((p) => (
          <Box key={p.id} data-testid="profile-row" sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
            <Avatar p={p} size={40} />
            <Typography sx={{ flex: 1, fontWeight: 600 }}>
              {p.n}
              <Typography component="span" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
                {[p.id === active ? "watching now" : "", p.kid ? `kids, ${ageLabel(ageOf(p)).toLowerCase()}` : "", p.pin ? "PIN" : ""].filter(Boolean).join(" · ")}
              </Typography>
            </Typography>
            <Button data-nav data-testid="profile-edit" startIcon={<EditRounded />} disabled={offline} onClick={() => editor.open(p)}>Edit</Button>
          </Box>
        ))}
      </Box>
      <Box sx={{ display: "flex", gap: 1.5, mt: 2, flexWrap: "wrap" }}>
        {list.length < MAX_PROFILES && <Button data-nav variant="outlined" data-testid="profiles-add" startIcon={<AddRounded />} disabled={offline} onClick={() => editor.open(null)}>Add a profile</Button>}
        {list.length > 1 && <Button data-nav variant="outlined" data-testid="profiles-switch" startIcon={<SwitchAccountRounded />} onClick={switchProfile}>Switch profile</Button>}
      </Box>
      {editor.ui}
    </Box>
  );
}

const KIDS_WHY = {
  rated: "Rated for children",
  rating: "Not rated for children",
  unrated: "No age rating: hidden from kids",
  allowed: "Allowed by hand",
  hidden: "Hidden by hand",
};

/** Title page, when there's a kids profile: whether kids see this title, and a way to change it. */
export function KidsButton({ title }: { title: Title }) {
  const kidsList = useProfiles((s) => s.list).filter((p) => p.kid);
  const offline = useLibrary((s) => s.offline);
  const base = useKidsRules();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  if (!kidsList.length) return null;
  // Each age the kids profiles have, youngest first; the title page speaks for all of them.
  const ages = [...new Set(kidsList.map(ageOf))].sort((a, b) => a - b);
  const each = ages.map((age) => ({ age, st: kidsStatus(title, { ...base, age }) }));
  const st = each[each.length - 1].st;
  const some = each.some((x) => x.st.on) && !each.every((x) => x.st.on);
  const who = (age: KidsAge) => kidsList.filter((p) => ageOf(p) === age).map((p) => p.n).join(", ");
  const set = async (how: "allow" | "hide" | null) => {
    setBusy(true);
    setErr("");
    try {
      await setForKids(title.id, how);
      setOpen(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const byHand = st.why === "allowed" || st.why === "hidden";
  return (
    <>
      <Button data-nav data-testid="kids-button" data-on={st.on || undefined} startIcon={<ChildCareRounded />} onClick={() => setOpen(true)}
        sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff" }}>
        {some ? "Older kids can watch" : st.on ? "Kids can watch" : "Hidden from kids"}
      </Button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} PaperProps={{ "data-nav-layer": true, "data-testid": "kids-dialog", sx: { bgcolor: "#16141f", borderRadius: 4 } } as any}>
          <DialogTitle>Kids profiles</DialogTitle>
          <DialogContent>
            {each.length === 1 ? (
              <Typography data-testid="kids-why">{KIDS_WHY[st.why]}.</Typography>
            ) : (
              each.map(({ age, st: s }) => (
                <Typography key={age} data-testid="kids-who" data-on={s.on || undefined}>
                  {who(age)} ({ageLabel(age).toLowerCase()}): {s.on ? "can watch" : "hidden"}{s.why === "rating" || s.why === "unrated" ? ` (${s.why === "rating" ? "rated older" : "no age rating"})` : ""}.
                </Typography>
              ))
            )}
            <Typography color="text.secondary" sx={{ mt: 1 }}>
              Kids profiles see movies and shows rated for their age ({ages.map((a) => `${ageLabel(a).toLowerCase()}: ${KIDS_AGES.find((x) => x.age === a)!.rated}`).join("; ")}). Change it for this title here; that counts for every kids profile.
            </Typography>
            {err && <Typography color="warning.main" sx={{ mt: 1 }}>{err}</Typography>}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2, flexWrap: "wrap", gap: 1 }}>
            {byHand && <Button data-nav data-testid="kids-reset" disabled={busy || offline} onClick={() => set(null)}>Go by its rating</Button>}
            {!(st.why === "allowed") && <Button data-nav variant="outlined" data-testid="kids-allow" disabled={busy || offline} onClick={() => set("allow")}>Let kids watch it</Button>}
            {!(st.why === "hidden") && <Button data-nav variant="outlined" data-testid="kids-hide" disabled={busy || offline} onClick={() => set("hide")}>Hide it from kids</Button>}
            <Button data-nav data-nav-autofocus onClick={() => setOpen(false)}>Close</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
