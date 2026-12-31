/**
 * Signing in to Nimbus TV without typing on a remote:
 *  - "Continue as …": uses the Nimbus login already on this device to approve a new, separate
 *    Telegram sign-in for Nimbus TV (the same thing as Telegram's "Link desktop device").
 *  - QR code: scan it with Telegram on your phone (Settings → Devices → Link Desktop Device).
 *  - Phone number, as in Nimbus.
 * Telegram requires an API ID + hash to start a sign-in; they come from Nimbus on this device,
 * from the build (your GitHub secrets), or are typed once.
 */
import { plainText } from "@core/plainError";
import { KeyRounded, PhoneIphoneRounded, QrCode2Rounded, ScienceRounded } from "@mui/icons-material";
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, Link, TextField, Typography } from "@mui/material";
import { NS } from "@config";
import { saveSession, startDemo, startTelegram } from "@core/session";
import { makeClient } from "@core/telegramBackend";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { Buffer } from "buffer";
import { Api } from "telegram";
import { Login } from "../nimbus/src/ui/Login";
import { TWO_STEP, isTwoStepSignal, signInWithPassword } from "@core/twoStep";
import { TELEGRAM_APPS_URL, apiHashProblem, apiIdProblem, findApiKeys, validApiHash, validApiId } from "@core/apiKeys";
import { ACCENT } from "./theme";
import { PhoneRemoteCard } from "./PhoneRemoteCard";
import { remoteAvailable, setRemoteOn } from "./phoneRemote";

interface Keys {
  apiId: number;
  apiHash: string;
  from: "tv" | "build" | "nimbus";
}

interface NimbusLogin {
  apiId: number;
  apiHash: string;
  session: string;
  name: string;
}

const json = (k: string) => {
  try {
    return JSON.parse(localStorage.getItem(k) || "null");
  } catch {
    return null;
  }
};

/** The Nimbus app's login, when it lives on this device (same website or app). */
export function nimbusLogin(): NimbusLogin | null {
  const s = json("nimbus-telegram");
  if (!s?.session || !s.apiId || !s.apiHash) return null;
  const acct = json("nimbus-account");
  return { apiId: Number(s.apiId), apiHash: String(s.apiHash), session: String(s.session), name: acct?.name || "your Telegram account" };
}

/** The API ID to sign in with: your own if you entered one, otherwise the next one found. */
function findKeys(skipOwn = false): Keys | null {
  const tvId = Number(localStorage.getItem(`${NS}-api-id`));
  const tvHash = localStorage.getItem(`${NS}-api-hash`) || "";
  if (!skipOwn && tvId && tvHash.length >= 20) return { apiId: tvId, apiHash: tvHash, from: "tv" };
  const env = (import.meta as any).env || {};
  if (Number(env.VITE_TG_API_ID) && String(env.VITE_TG_API_HASH || "").length >= 20) return { apiId: Number(env.VITE_TG_API_ID), apiHash: String(env.VITE_TG_API_HASH), from: "build" };
  const n = nimbusLogin();
  if (n) return { apiId: n.apiId, apiHash: n.apiHash, from: "nimbus" };
  const nid = Number(localStorage.getItem("nimbus-api-id"));
  const nhash = localStorage.getItem("nimbus-api-hash") || "";
  if (nid && nhash.length >= 20) return { apiId: nid, apiHash: nhash, from: "nimbus" };
  return null;
}

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function friendly(e: any) {
  const m = String(e?.errorMessage || e?.message || e);
  if (/PASSWORD_HASH_INVALID/.test(m)) return "Wrong two-step verification password.";
  if (/SRP_ID_INVALID|SRP_PASSWORD_CHANGED/.test(m)) return "The password check expired. Type the password again.";
  if (/API_ID/.test(m)) return "Telegram didn't accept the API ID / hash.";
  if (/AUTH_TOKEN_(EXPIRED|INVALID)/.test(m)) return "The code expired. A new one is shown.";
  if (/timeout|network|connect|WebSocket/i.test(m)) return "Can't reach Telegram. Check the internet connection.";
  return plainText(e);
}

export function SignIn() {
  const [keys, setKeys] = useState<Keys | null>(findKeys);
  const [ownKeys, setOwnKeys] = useState(false);
  const nimbus = useRef(nimbusLogin()).current;
  const [qr, setQr] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [phone, setPhone] = useState(false);
  const [typeOnPhone, setTypeOnPhone] = useState(false);
  const [pw, setPw] = useState<{ hint: string; resolve: (v: string) => void } | null>(null);
  const [pwValue, setPwValue] = useState("");
  const token = useRef<Uint8Array | null>(null);
  const autoAccept = useRef(false);

  const accept = async (t: Uint8Array) => {
    if (!nimbus) return;
    setStatus("Approving with your Nimbus login…");
    const helper = makeClient(nimbus.apiId, nimbus.apiHash, nimbus.session);
    try {
      await helper.connect();
      await helper.invoke(new Api.auth.AcceptLoginToken({ token: Buffer.from(t) as any }));
    } catch (e: any) {
      setError(friendly(e));
      setStatus("");
    } finally {
      helper.disconnect().catch(() => {});
    }
  };

  // The QR sign-in runs as long as this screen is open; each code lasts about 30 s.
  useEffect(() => {
    if (!keys || phone || ownKeys) return;
    let live = true;
    let twoStep: string | null = null;
    const client = makeClient(keys.apiId, keys.apiHash);
    (async () => {
      try {
        await client.connect();
        await client.signInUserWithQrCode(
          { apiId: keys.apiId, apiHash: keys.apiHash },
          {
            qrCode: async ({ token: t }: { token: Buffer }) => {
              if (!live) return;
              const bytes = new Uint8Array(t);
              token.current = bytes;
              setQr(await QRCode.toDataURL(`tg://login?token=${b64url(bytes)}`, { margin: 1, width: 560, errorCorrectionLevel: "M" }));
              if (autoAccept.current) await accept(bytes);
            },
            // The cloud password step runs below with the browser's own crypto (twoStep.ts).
            password: async (hint?: string) => {
              twoStep = hint || "";
              throw new Error(TWO_STEP);
            },
            onError: async (e: any) => {
              if (isTwoStepSignal(e)) return true;
              setError(friendly(e));
              return true; // stop with the message; a new code is shown when the screen reopens
            },
          } as any,
        ).catch((e: any) => {
          if (twoStep === null) throw e;
        });
        if (!live) return;
        if (twoStep !== null) {
          setError("");
          for (;;) {
            const value = await new Promise<string>((resolve) => setPw({ hint: twoStep || "", resolve }));
            if (!live) return;
            setStatus("Checking the password…");
            try {
              await signInWithPassword(client, value);
              break;
            } catch (e: any) {
              setStatus("");
              setError(friendly(e));
              if (!/PASSWORD_HASH_INVALID|SRP_ID_INVALID|SRP_PASSWORD_CHANGED/.test(String(e?.errorMessage || e?.message))) throw e;
            }
          }
        }
        setStatus("Signed in. Opening your library…");
        saveSession({ apiId: keys.apiId, apiHash: keys.apiHash, session: client.session.save() as unknown as string });
        await startTelegram(client);
      } catch (e: any) {
        // AUTH_USER_CANCEL: onError already showed the real reason.
        if (live && !/AUTH_USER_CANCEL/.test(String(e?.message || e))) setError(friendly(e));
      }
    })();
    return () => {
      live = false;
      client.disconnect().catch(() => {});
    };
  }, [keys, phone, ownKeys]);

  if (phone) {
    return (
      <Box>
        <Login />
        <Box sx={{ position: "fixed", top: 16, left: 16, display: "flex", gap: 1, flexWrap: "wrap" }}>
          <Button data-nav onClick={() => setPhone(false)}>← Other ways to sign in</Button>
          {remoteAvailable() && (
            <Button data-nav data-testid="signin-type-on-phone" startIcon={<PhoneIphoneRounded />} onClick={() => { void setRemoteOn(true); setTypeOnPhone(true); }}>
              Type on your phone
            </Button>
          )}
        </Box>
        <Dialog open={typeOnPhone} onClose={() => setTypeOnPhone(false)} maxWidth="md" fullWidth PaperProps={{ "data-nav-layer": true } as any}
          TransitionProps={{ onExited: () => (document.querySelector('main input') as HTMLElement | null)?.focus() }}>
          <DialogContent sx={{ "& [data-testid=remote-card]": { mt: 1.5 } }}>
            <Typography data-testid="signin-phone-how">
              Scan this with your phone's camera: it opens a remote with a keyboard. Type your phone number there, then the code Telegram
              sends you. What you type goes into the box on the TV.
            </Typography>
            <PhoneRemoteCard />
          </DialogContent>
          <DialogActions><Button data-nav data-nav-autofocus data-testid="signin-phone-done" onClick={() => setTypeOnPhone(false)}>Done</Button></DialogActions>
        </Dialog>
      </Box>
    );
  }

  return (
    <Box component="main" data-testid="tv-signin" sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", px: { xs: 2, md: 6 }, py: 4,
      background: "radial-gradient(70% 60% at 20% 10%, rgba(139,92,255,0.22), transparent 60%), radial-gradient(60% 60% at 90% 90%, rgba(255,77,125,0.16), transparent 60%)" }}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.1fr 0.9fr" }, "@media (max-width: 859.95px)": { gridTemplateColumns: "1fr" }, gap: { xs: 4, md: 8 }, alignItems: "center", maxWidth: 1200, width: "100%" }}>
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
            <Box component="img" src="./icon-dark.svg" alt="" sx={{ width: 64, height: 64, borderRadius: 3 }} />
            <Typography component="h1" sx={{ fontWeight: 900, fontSize: { xs: 32, md: 44 }, letterSpacing: "-0.02em" }}>Nimbus TV</Typography>
          </Box>
          <Typography sx={{ mt: 2, fontSize: { xs: 22, md: 32 }, fontWeight: 800, lineHeight: 1.15 }}>Your movies and shows, streamed from your own Telegram.</Typography>
          {error && <Alert severity="warning" sx={{ mt: 3 }} data-testid="signin-error">{error}</Alert>}
          {status && <Alert severity="info" sx={{ mt: 3 }}>{status}</Alert>}
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, mt: 4, maxWidth: 460 }}>
            {nimbus && (
              <Button data-nav data-nav-autofocus data-testid="continue-nimbus" size="large" onClick={() => {
                autoAccept.current = true;
                if (token.current) accept(token.current);
                else setStatus("Starting…");
              }} sx={{ background: ACCENT, color: "#fff", py: 1.75, fontSize: 18, justifyContent: "flex-start", px: 3 }}>
                <Box sx={{ textAlign: "left" }}>
                  Continue as {nimbus.name}
                  <Typography sx={{ fontSize: 13, opacity: 0.85, fontWeight: 500 }}>Uses your Nimbus login on this device</Typography>
                </Box>
              </Button>
            )}
            <Button data-nav data-nav-autofocus={!nimbus || undefined} size="large" startIcon={<PhoneIphoneRounded />} onClick={() => setPhone(true)}
              sx={{ bgcolor: "rgba(255,255,255,0.08)", color: "#fff", py: 1.4, justifyContent: "flex-start", px: 3 }}>
              Sign in with phone number
            </Button>
            <Button data-nav data-testid="demo-button" size="large" startIcon={<ScienceRounded />} onClick={() => startDemo()}
              sx={{ bgcolor: "rgba(255,255,255,0.04)", color: "rgba(255,255,255,0.8)", py: 1.4, justifyContent: "flex-start", px: 3 }}>
              Try the demo
            </Button>
          </Box>
        </Box>

        <Card sx={{ p: { xs: 3, md: 4 }, borderRadius: 5, bgcolor: "rgba(23,21,31,0.9)" }}>
          {keys && !ownKeys ? (
            <>
              <Typography variant="h5" sx={{ display: "flex", alignItems: "center", gap: 1 }}><QrCode2Rounded /> Scan to sign in</Typography>
              <Box sx={{ mt: 2.5, mx: "auto", width: "min(100%, 300px)", aspectRatio: "1", borderRadius: 3, bgcolor: "#fff", display: "grid", placeItems: "center", overflow: "hidden" }}>
                {qr ? <Box component="img" src={qr} alt="Sign-in QR code" data-testid="signin-qr" sx={{ width: "100%", height: "100%" }} /> : <Typography sx={{ color: "#555" }}>Connecting to Telegram…</Typography>}
              </Box>
              <Typography sx={{ mt: 2.5 }}>On your phone, open <b>Telegram → Settings → Devices → Link Desktop Device</b> and point it at this code.</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>The code refreshes by itself. Nimbus TV gets its own sign-in, which you can end in Telegram any time.</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }} data-testid="keys-source">
                {KEY_SOURCE[keys.from]}{" "}
                <Box component="button" data-nav data-testid="use-own-keys" onClick={() => setOwnKeys(true)}
                  sx={{ all: "unset", cursor: "pointer", color: "#fff", textDecoration: "underline", "&:focus-visible": { outline: "2px solid #fff", outlineOffset: 2 } }}>
                  {keys.from === "tv" ? "Enter different ones" : "Use my own"}
                </Box>
              </Typography>
            </>
          ) : (
            <KeysForm onCancel={keys ? () => setOwnKeys(false) : undefined} fallback={findKeys(true)?.from} onSave={(k) => {
              setError("");
              setQr(null);
              setOwnKeys(false);
              setKeys(k);
            }} />
          )}
        </Card>
      </Box>

      <Dialog open={!!pw} PaperProps={{ "data-nav-layer": true } as any}>
        <DialogTitle>Two-step verification</DialogTitle>
        <DialogContent>
          <Typography color="text.secondary" sx={{ mb: 2 }}>Your account has a password{pw?.hint ? ` (hint: ${pw.hint})` : ""}.</Typography>
          {error && <Typography color="error" sx={{ mb: 2 }} data-testid="pw-error">{error}</Typography>}
          <TextField autoFocus fullWidth type="password" label="Password" value={pwValue} onChange={(e) => setPwValue(e.target.value)}
            inputProps={{ "data-nav": true }} onKeyDown={(e) => { if (e.key === "Enter" && pwValue) { pw?.resolve(pwValue); setPw(null); setPwValue(""); } }} />
        </DialogContent>
        <DialogActions>
          <Button data-nav variant="contained" disabled={!pwValue} onClick={() => { pw?.resolve(pwValue); setPw(null); setPwValue(""); }}>Sign in</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** Which API ID the QR sign-in uses, said plainly (the user's own always wins over the others). */
const KEY_SOURCE: Record<Keys["from"], string> = {
  tv: "Signing in with the API ID you entered on this device.",
  build: "Signing in with the API ID built into this copy of Nimbus TV.",
  nimbus: "Signing in with the API ID from your Nimbus app on this device.",
};

function KeysForm({ onSave, onCancel, fallback }: { onSave: (k: Keys) => void; onCancel?: () => void; fallback?: Keys["from"] }) {
  const [id, setId] = useState("");
  const [hash, setHash] = useState("");
  // Two short pages so each fits a TV screen (960×540 on most Android TVs): how to make the key, then the boxes.
  const [page, setPage] = useState<"how" | "enter">("how");
  const [siteQr, setSiteQr] = useState("");
  const [phoneOpen, setPhoneOpen] = useState(false);
  useEffect(() => {
    QRCode.toDataURL(TELEGRAM_APPS_URL, { margin: 1, width: 240, errorCorrectionLevel: "M" }).then(setSiteQr, () => setSiteQr(""));
  }, []);
  const turned = useRef(false);
  useEffect(() => {
    // Moving between the two pages keeps the remote's focus on the page (not when the form first shows).
    if (!turned.current) return void (turned.current = true);
    (document.querySelector(page === "enter" ? '[data-testid="tv-api-id"]' : '[data-testid="keys-enter"]') as HTMLElement | null)?.focus();
  }, [page]);
  const ok = validApiId(id) && validApiHash(hash);
  const fill = (found: { apiId?: string; apiHash?: string }) => {
    if (found.apiId) setId(found.apiId);
    if (found.apiHash) setHash(found.apiHash);
  };
  // Pasting one value or the whole my.telegram.org page fills both boxes.
  const paste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const found = findApiKeys(e.clipboardData.getData("text"));
    if (!found.apiId && !found.apiHash) return;
    e.preventDefault();
    fill(found);
  };
  // The phone remote (and some phone keyboards) put a whole block in at once instead of pasting.
  const change = (own: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const v = e.target.value;
    if (/\s/.test(v.trim()) || v.length > 40) {
      const found = findApiKeys(v);
      if (found.apiId || found.apiHash) return fill(found);
    }
    own(v.trim());
  };
  const usePhone = remoteAvailable() && (
    <Button data-nav data-testid="keys-use-phone" startIcon={<PhoneIphoneRounded />} onClick={() => { void setRemoteOn(true); setPhoneOpen(true); }}>
      Type on your phone
    </Button>
  );
  return (
    <>
      <Typography variant="h5" sx={{ display: "flex", alignItems: "center", gap: 1 }}><KeyRounded /> One-time setup for QR sign-in</Typography>
      {page === "how" ? (
        <>
          <Box sx={{ display: "flex", gap: 2, alignItems: "center", mt: 1.5 }}>
            {siteQr && <Box component="img" src={siteQr} alt="QR code that opens my.telegram.org/apps" data-testid="keys-site-qr"
              sx={{ width: 104, height: 104, flex: "0 0 auto", borderRadius: 1.5, bgcolor: "#fff", p: 0.5 }} />}
            <Typography variant="body2" color="text.secondary">
              Telegram needs an API ID and hash first. Scan this with your phone, or open{" "}
              <Link href={TELEGRAM_APPS_URL} target="_blank" rel="noopener" data-nav data-testid="keys-site-link">my.telegram.org/apps</Link>.
            </Typography>
          </Box>
          <Box component="ol" data-testid="keys-steps" sx={{ pl: 2.5, mt: 1.5, mb: 2, typography: "body2", "& li": { mb: 0.75 } }}>
            <li>Log in. The code arrives in Telegram.</li>
            <li>
              Create an app: title <b>Nimbus</b>, short name <b>nimbus</b>.{" "}
              <Box component="span" color="text.secondary" data-testid="keys-error-tip">Just “ERROR”? Turn off VPN or ad blocker, or try another browser.</Box>
            </li>
            <li>Keep the page open: you need <b>App api_id</b> and <b>App api_hash</b>.</li>
          </Box>
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            <Button data-nav data-testid="keys-enter" variant="contained" onClick={() => setPage("enter")}>Enter them</Button>
            {usePhone}
            {onCancel && <Button data-nav onClick={onCancel}>Cancel</Button>}
          </Box>
        </>
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 2 }}>
            Type <b>App api_id</b> and <b>App api_hash</b>{remoteAvailable() ? ", or send them from your phone." : "."}
          </Typography>
          <TextField fullWidth size="small" label="API ID" value={id} onChange={change(setId)} onPaste={paste} sx={{ mb: 0.5 }}
            error={!!apiIdProblem(id)} helperText={apiIdProblem(id) || " "}
            inputProps={{ "data-nav": true, "data-testid": "tv-api-id", inputMode: "numeric" }} />
          <TextField fullWidth size="small" label="API hash" value={hash} onChange={change(setHash)} onPaste={paste} sx={{ mb: 0.5 }}
            error={!!apiHashProblem(hash)} helperText={apiHashProblem(hash) || " "}
            inputProps={{ "data-nav": true, "data-testid": "tv-api-hash", autoComplete: "off", spellCheck: false }} />
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            <Button data-nav data-testid="keys-save" variant="contained" disabled={!ok} onClick={() => {
              const k = { apiId: id.trim(), apiHash: hash.trim().toLowerCase() };
              localStorage.setItem(`${NS}-api-id`, k.apiId);
              localStorage.setItem(`${NS}-api-hash`, k.apiHash);
              onSave({ apiId: Number(k.apiId), apiHash: k.apiHash, from: "tv" });
            }}>Show QR code</Button>
            {usePhone}
            <Button data-nav data-testid="keys-how" onClick={() => setPage("how")}>How to get them</Button>
          </Box>
        </>
      )}
      {fallback && localStorage.getItem(`${NS}-api-id`) && (
        <Button data-nav data-testid="forget-own-keys" sx={{ display: "block", mt: 1, px: 0 }} onClick={() => {
          localStorage.removeItem(`${NS}-api-id`);
          localStorage.removeItem(`${NS}-api-hash`);
          const k = findKeys();
          if (k) onSave(k);
        }}>{fallback === "build" ? "Use the API ID built into Nimbus TV instead" : "Use the API ID from Nimbus instead"}</Button>
      )}
      <Dialog open={phoneOpen} onClose={() => setPhoneOpen(false)} maxWidth="md" fullWidth
        TransitionProps={{ onExited: () => { setPage("enter"); (document.querySelector('[data-testid="tv-api-id"]') as HTMLElement | null)?.focus(); } }}>
        <DialogContent sx={{ "& [data-testid=remote-card]": { mt: 1.5 } }}>
          <Typography data-testid="keys-phone-how">
            Scan this with your phone. Then copy <b>App api_id</b> and <b>App api_hash</b> on my.telegram.org (or the whole page) and paste
            them into the remote's text box: both boxes fill. The remote stays on afterwards; switch it off in Settings if you like.
          </Typography>
          <PhoneRemoteCard />
        </DialogContent>
        <DialogActions><Button data-nav data-testid="keys-phone-done" onClick={() => setPhoneOpen(false)}>Done</Button></DialogActions>
      </Dialog>
    </>
  );
}
