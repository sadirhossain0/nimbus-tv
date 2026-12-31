/**
 * The player: streams from Telegram through the service worker. Resumes where you left off,
 * shows preview frames while seeking, switches audio tracks and subtitles, and rolls on to the
 * next episode (from the credits on, when they're known). Skip intro and Skip credits come from
 * skips.ts. Remembers each show's audio and subtitle language; sleep timer; asks "Are you still
 * watching?" after a few episodes in a row untouched (watchPrefs.ts). Remote: ←/→ seek 10 s, OK
 * play/pause, ↑/↓ controls, Back closes.
 */
import { isBackKey, isWebOS, keyOf } from "./remote";
import { haptic } from "@core/haptics";
import { FAST } from "@core/motion";
import {
  ArrowBackRounded, CastConnectedRounded, CastRounded, Forward10Rounded, GroupsRounded, FullscreenExitRounded, FullscreenRounded, PauseRounded, PictureInPictureAltRounded, PushPinOutlined, PushPinRounded,
  PlayArrowRounded, Replay10Rounded, SkipNextRounded, SubtitlesRounded, FastForwardRounded, BedtimeRounded, VolumeDownRounded, VolumeOffRounded, VolumeUpRounded,
} from "@mui/icons-material";
import { Box, Button, ButtonBase, IconButton, Typography, useMediaQuery } from "@mui/material";
import { NS } from "@config";
import { isShared, setMediaDetails, useLibrary } from "@core/library";
import { readAll } from "@core/reader";
import { isNetworkOff, isOffline } from "@core/offline";
import { streamUrl } from "@core/stream";
import type { CloudFile } from "@core/types";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { imageUrl, useVideoPicture } from "./art";
import { onTV } from "./input";
import { GLASS, liftCues } from "../nimbus/src/ui/glass";
import { canStayOnTop, useOnTop } from "./onTop";
import { useTitle, useTitles } from "./data";
import { channelsOf, notePlayed, pickNext } from "./channels";
import { channelCanPlay } from "./ChannelsUI";
import { awakeAt, type Doze, dozeFor, forgetDoze, pressedAfter, startedByItself, stoppedFor } from "./doze";
import { copiesOf, episodeLabel, findVideo, fmtTime, hasWatched, isFinished, isStarted, nextUp, versionKey, type Asset, type Title, type Video } from "./model";
import { useWatchNext } from "./recommend";
import { Img, titleMeta } from "./ui";
import { back, replace } from "./nav";
import { NativeMedia, nativePlayerAvailable } from "./nativeMedia";
import { CastPanel } from "./CastPanel";
import { EngineMedia, describeVideo, engineAvailable, engineReady } from "@core/engine";
import { holdLocalProgress, saveLocalProgress, showHeldProgress } from "./progress";
import { watchTimer } from "./watchTime";
import { activeId } from "./profiles";
import { keepPosition, setWatched } from "./Watched";
import { SOUNDS, applySound, releaseSound, setSound, soundCode, useSound, wakeSound } from "./sound";
import { OFFSET_STEP, clampOffset, offsetLabel, saveSubOffset, shiftVtt, subOffset } from "./subTiming";
import { creditsSure, skipsFor, useSkipPrefs } from "./skips";
import { FindSubtitles } from "./FindSubs";
import { osAvailable, osLang } from "./opensubs";
import { Pill, TrackOption } from "./panelControls";
import { ACCENT } from "./theme";
import { canHevc, chooseVersion } from "./versionChoice";
import { scrobbler } from "./trakt";
import { pickVersion, versionInfo } from "./versions";
import { attachPlayer, partiesAvailable, partyCatchUp, partyLocal, partyPlaying, partyStart, useParty } from "./party";
import { PartyPanel } from "./PartyUI";
import { preload, setWatching } from "./preload";
import { kidNow } from "./kids";
import {
  SLEEP_CHOICES, audioKey, noteAutoplay, noteInteraction, notePlayerOpened, pickAudio, saveShowLang, setSleep, shouldAsk, showLang, sleepLabel, useSleep,
} from "./watchPrefs";

const SUB_PREF = `${NS}-sub-lang`;
const STYLE_KEY = `${NS}-sub-style`;

/** How subtitles look (Settings in the player's panel; remembered on this device). */
const VOLUME_KEY = `${NS}-volume`;
/** In the floating panel on computers: smaller, closer together. */
const PANEL_BTN = { "& .MuiIconButton-root": { width: 40, height: 40, "& svg": { fontSize: 24 } }, "& .MuiIconButton-root.main": { width: 50, height: 50, "& svg": { fontSize: 40 } } } as const;
/** The player's buttons: one size, a soft circle on hover, a clear ring for the remote. */
const PBTN = { color: "#fff", width: { xs: 44, md: 52 }, height: { xs: 44, md: 52 }, "& svg": { fontSize: { xs: 26, md: 30 } },
  "&:hover": { bgcolor: "rgba(255,255,255,0.12)" }, "&:focus-visible": { outline: "2px solid #fff", outlineOffset: -2 } } as const;

interface SubStyle { size: "s" | "m" | "l" | "xl"; bg: "box" | "shadow" | "none"; color: "white" | "yellow" }
function loadStyle(): SubStyle {
  try {
    return { size: "m", bg: "box", color: "white", ...JSON.parse(localStorage.getItem(STYLE_KEY) || "{}") };
  } catch {
    return { size: "m", bg: "box", color: "white" };
  }
}
const SUB_SIZE = { s: "clamp(15px, 3.3vh, 34px)", m: "clamp(18px, 4.2vh, 46px)", l: "clamp(22px, 5.4vh, 58px)", xl: "clamp(26px, 6.8vh, 74px)" };
function subLook(st: SubStyle) {
  return {
    fontSize: SUB_SIZE[st.size],
    color: st.color === "yellow" ? "#ffe14d" : "#fff",
    backgroundColor: st.bg === "box" ? "rgba(0,0,0,0.6)" : "transparent",
    textShadow: st.bg === "shadow" ? "0 0 4px #000, 0 2px 3px #000, 0 0 12px #000" : st.bg === "none" ? "0 1px 2px rgba(0,0,0,.55)" : "none",
  };
}

/** Skip intro: [start, end] seconds, marked once per show (stored with the episode it was marked on). */
type Intro = [number, number];
const introOf = (v: Video) => (v.file.parts[0]?.meta?.md as any)?.ii as Intro | undefined;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
/** How often where you are goes to Telegram while playing (pausing, leaving and so on send it at once). */
const REMOTE_EVERY = 30_000;
/** How an intro or credits was found, for the player's panel. */
const HOW = { you: "marked by you", ch: "from the file's chapters", ep: "found by comparing episodes", look: "found automatically", other: "marked on another episode" } as const;

/** Cues of a WebVTT file, for drawing subtitles over the native player. */
function parseVtt(text: string) {
  const t = (s: string) => {
    const m = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(s);
    return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000 : 0;
  };
  const cues: { start: number; end: number; text: string }[] = [];
  for (const block of text.replace(/\r/g, "").split(/\n\n+/)) {
    const lines = block.split("\n");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const [a, b] = lines[i].split("-->");
    cues.push({ start: t(a), end: t(b), text: lines.slice(i + 1).join("\n").replace(/<[^>]+>/g, "") });
  }
  return cues;
}

function srtToVtt(text: string) {
  if (/^WEBVTT/.test(text.trimStart())) return text;
  return "WEBVTT\n\n" + text.replace(/\r/g, "").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
}

interface SubOption {
  id: string;
  label: string;
  lang: string;
  file: CloudFile;
}

function subtitleOptions(v: Video): SubOption[] {
  return [
    ...v.sidecars.map((s) => ({ id: s.file.key, label: s.label, lang: s.lang, file: s.file })),
    ...v.art.subs.map((a) => ({ id: a.file.key, label: a.info.label || a.info.lang || "Subtitles", lang: a.info.lang || "und", file: a.file })),
  ];
}

/** Preview frame for time t from the trickplay sheets. */
function useTrick(sheets: Asset[]) {
  const [urls, setUrls] = useState<Record<number, string>>({});
  const info = sheets[0]?.info;
  const load = (i: number) => {
    const s = sheets.find((x) => x.info.i === i);
    if (!s || urls[i]) return;
    imageUrl(s.file).then((u) => u && setUrls((m) => ({ ...m, [i]: u })));
  };
  useEffect(() => {
    sheets.slice(0, 2).forEach((s) => load(s.info.i || 0));
  }, [sheets.length]);
  if (!info?.iv) return null;
  const per = (info.cols || 10) * (info.rows || 10);
  return (t: number) => {
    const idx = Math.max(0, Math.min((info.n || 1) - 1, Math.round(t / info.iv!)));
    const sheet = Math.floor(idx / per);
    load(sheet);
    load(sheet + 1);
    const inSheet = idx % per;
    return { url: urls[sheet], x: (inSheet % (info.cols || 10)) * info.tw!, y: Math.floor(inSheet / (info.cols || 10)) * info.th!, w: info.tw!, h: info.th! };
  };
}

function TrickFrame({ frame, scale }: { frame: { url?: string; x: number; y: number; w: number; h: number }; scale: number }) {
  return (
    <Box data-testid="trick-preview" sx={{ width: frame.w * scale, height: frame.h * scale, borderRadius: 1.5, overflow: "hidden", boxShadow: "0 0 0 2px #fff, 0 12px 30px rgba(0,0,0,0.6)", bgcolor: "#000" }}>
      {frame.url && (
        <Box sx={{ width: frame.w, height: frame.h, transform: `scale(${scale})`, transformOrigin: "0 0",
          backgroundImage: `url(${frame.url})`, backgroundPosition: `-${frame.x}px -${frame.y}px`, backgroundRepeat: "no-repeat" }} />
      )}
    </Box>
  );
}

/** Files that failed to play since the app started (not offered again as "the other version"). */
const failedHere = new Set<string>();

/** `auto`: started by autoplay (not by someone pressing Play). */
export function Player({ titleId, fileKey, fromStart, auto, channel, at }: { titleId: string; fileKey: string; fromStart?: boolean; auto?: boolean; channel?: string; at?: number }) {
  const t = useTitle(titleId);
  const found = findVideo(t, fileKey);
  // Another copy of the movie (or episode) plays with its progress: watching belongs to the movie, not the file.
  const v = useMemo(() => found && (found.video === found.main ? found.main : { ...found.video, progress: found.main.progress }), [found?.video, found?.main]);
  if (!t || !found || !v) {
    return (
      <Box sx={{ position: "fixed", inset: 0, bgcolor: "#000", display: "grid", placeItems: "center", zIndex: 2000 }}>
        <Typography>This video isn't in your library any more.</Typography>
      </Box>
    );
  }
  return <PlayerInner key={v.file.key} t={t} v={v} main={found.main} fromStart={fromStart} auto={auto} channel={channel} at={at} />;
}

/** `main`: the movie or episode `v` is a copy of (itself, usually). `channel`: playing on this channel. */
function PlayerInner({ t, v, main, fromStart, auto, channel, at }: { t: Title; v: Video; main: Video; fromStart?: boolean; auto?: boolean; channel?: string; at?: number }) {
  const video = useRef<HTMLVideoElement>(null);
  // Android / Android TV: ExoPlayer behind the page (all decoders, audio tracks); elsewhere <video>.
  const native = useMemo(() => (nativePlayerAvailable() ? new NativeMedia(v.file.key, v.file.size) : null), [v.file.key]);
  // Windows / Mac / Linux: the app's own engine converts what this computer can't play (DivX, AVI,
  // AC-3/DTS sound, 10-bit, HEVC without the codec), switching mid-way when needed.
  const engine = useMemo(() => (!native && engineAvailable() ? new EngineMedia(() => video.current, v.file) : null), [v.file.key]);
  const media = (): any => native || engine || video.current;
  const [cues, setCues] = useState<{ start: number; end: number; text: string }[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const src = useMemo(() => streamUrl(v.file), [v.file.key]);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(v.progress?.d || 0);
  const [buffered, setBuffered] = useState(0);
  const [ui, setUi] = useState(true);
  const [panel, setPanel] = useState(false);
  /** The panel shows "Find subtitles online" instead of its options. */
  const [finding, setFinding] = useState(false);
  /** A subtitle just downloaded: turned on as soon as the library has it. */
  const [pickKey, setPickKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [waiting, setWaiting] = useState(true);
  const [audio, setAudio] = useState<{ id: string; label: string; lang?: string; on: boolean; ok: boolean }[]>([]);
  const subs = useMemo(() => subtitleOptions(v), [v]);
  // Audio and subtitles: what was picked for this show before, else the last subtitle language used.
  const mine = useMemo(() => showLang(t.id), []);
  const [sub, setSub] = useState<string | null>(() => {
    if (mine?.sub === null) return null;
    // The same language however it's written: "eng" in the video, "en" from OpenSubtitles.
    const inLang = (l?: string | null) => (l ? subs.find((s) => s.lang === l) || subs.find((s) => !!osLang(l) && osLang(s.lang) === osLang(l)) : undefined);
    return (inLang(mine?.sub) || inLang(localStorage.getItem(SUB_PREF)))?.id || null;
  });
  const audioPicked = useRef(false);
  const [subUrl, setSubUrl] = useState<string | null>(null);
  // The subtitle file as WebVTT, and how far its lines are moved (out of sync: earlier or later).
  const [subVtt, setSubVtt] = useState<string | null>(null);
  const [subOff, setSubOff] = useState(0);
  const [fs, setFs] = useState(!!document.fullscreenElement);
  const [onTop, toggleOnTop] = useOnTop();
  const [focusZone, setFocusZone] = useState<"bar" | "buttons">("bar");
  const hideTimer = useRef<any>();
  const lastRemote = useRef(0);
  const pendingSeek = useRef<{ to: number; timer: any } | null>(null);
  useEffect(() => {
    return () => {
      if (pendingSeek.current) clearTimeout(pendingSeek.current.timer);
    };
  }, []);
  const trick = useTrick(v.art.trick);
  const idx = t.videos.indexOf(main);
  // On a channel, what's next is drawn once per episode.
  const library = useTitles();
  const [onAir] = useState(() => {
    if (!channel) return null;
    const c = channelsOf(activeId()).find((x) => x.id === channel);
    return { name: c?.name || "Channel", next: c && pickNext(c, library, { t, v: main }, channelCanPlay()) };
  });
  useEffect(() => {
    if (channel) notePlayed(activeId(), channel, main);
  }, []);
  const following = onAir ? onAir.next : t.kind === "show" && idx >= 0 && t.videos[idx + 1] ? { t, v: t.videos[idx + 1] } : undefined;
  const next = following?.v;
  /** The next episode's name, with its show when that's another one. */
  const nextName = following ? `${onAir ? `${following.t.name} · ` : ""}${episodeLabel(following.v)} · ${following.v.name}` : "";
  const playNext = (byItself = false) => {
    if (following) replace({ name: "player", titleId: following.t.id, key: following.v.file.key, fromStart: true, auto: byItself || undefined, channel });
  };
  const remaining = dur ? dur - time : Infinity;
  // Can't play this file: another copy of the same movie or episode might (the H.264 one, a downloaded one).
  const other = useMemo(() => {
    if (error) failedHere.add(v.file.key);
    const rest = copiesOf(main).filter((c) => c.file.key !== v.file.key && !failedHere.has(c.file.key));
    if (!rest.length) return undefined;
    const off = isNetworkOff();
    const usable = off ? rest.filter((c) => isOffline(c.file.key)) : rest;
    return usable.length ? pickVersion(usable, { canHevc: canHevc() }) : undefined;
  }, [main, v.file.key, error]);
  const prefs = useSkipPrefs();
  // Intro and credits: marked by hand, found automatically, or marked on another episode.
  const skips = useMemo(() => skipsFor(t, v, dur), [t, v, dur]);
  const intro = skips.intro?.at;
  const credits = skips.credits?.at;
  const creditsToEnd = !!credits && dur > 0 && credits[1] >= dur - 2;
  // Sure credits that run to the end: next episode from their start, and leaving there = watched.
  const endCredits = creditsToEnd && creditsSure(skips.credits?.by);
  const inIntro = !!intro && time >= intro[0] && time < intro[1] - 1 && !error;
  const inCredits = !!credits && dur > 0 && time >= credits[0] && time < credits[1] - 1 && !error;
  const [watchCredits, setWatchCredits] = useState(false);
  // The next episode is offered when the credits start, or (credits unknown) near the end.
  const nearEnd = dur > 0 && !error &&
    (endCredits && !watchCredits ? time >= credits![0] : remaining <= (watchCredits ? 8 : Math.max(8, Math.min(40, dur * 0.05))));
  const showNext = !!next && nearEnd;
  // Nothing else is fetched ahead while this plays; the next episode is, from 90% on.
  useEffect(() => {
    setWatching(true);
    return () => setWatching(false);
  }, []);
  const nextSoon = !!next && dur > 0 && time >= dur * 0.9;
  useEffect(() => {
    if (nextSoon) preload(next, "next", true);
  }, [nextSoon, next?.file.key]);
  // A movie, or a show's last episode: something like it from the library instead ("Not now" hides it).
  const [noSuggest, setNoSuggest] = useState(false);
  const after = useWatchNext(t, !channel && !next && nearEnd && !noSuggest);
  const showSuggest = !channel && !next && !!after && nearEnd && !noSuggest;
  const [nextIn, setNextIn] = useState(10);
  // Leaving during the end credits counts as watched (so Continue watching moves on).
  const finishedFrom = useRef<number | null>(null);
  finishedFrom.current = endCredits ? credits![0] : null;
  // Skip credits at the end finishes the video (whatever the player saves while closing).
  const skippedToEnd = useRef(false);
  const positionToSave = (el: { currentTime: number; duration: number }) =>
    skippedToEnd.current || (finishedFrom.current !== null && el.currentTime >= finishedFrom.current) ? el.duration : el.currentTime;
  // Before the effects below: opened by hand, the episode count starts again and a sleep timer
  // that already ran out (or was set for the end of the last video) is dropped.
  useLayoutEffect(() => notePlayerOpened(!!auto), []);
  const sleep = useSleep();
  const [sleeping, setSleeping] = useState<"timer" | "end" | null>(null);
  const [asking, setAsking] = useState(false);
  // Nothing starts playing while the sleep screen or a question is up.
  const holdRef = useRef(false);
  holdRef.current = !!sleeping || asking;
  // "Sleep at the end of this episode" turns autoplay off for it.
  const autoOn = (prefs.autoplay || !!channel) && !sleep.end;
  const autoplayRef = useRef(autoOn);
  autoplayRef.current = autoOn && nextIn !== 9999;
  /** The next episode by itself, unless it's time to ask "Are you still watching?". */
  const autoNext = () => {
    if (!next || asking || sleeping) return;
    // (Not in a watch party: someone there is awake.)
    if (prefs.ask && shouldAsk() && !useParty.getState().party) {
      media()?.pause();
      setDozed(whereDozed());
      setAsking(true);
      setUi(true);
      return;
    }
    noteAutoplay();
    playNext(true);
  };
  const autoNextRef = useRef(autoNext);
  autoNextRef.current = autoNext;
  const [style, setStyleState] = useState<SubStyle>(loadStyle);
  const setStyle = (p: Partial<SubStyle>) => setStyleState((s) => {
    const n = { ...s, ...p };
    localStorage.setItem(STYLE_KEY, JSON.stringify(n));
    return n;
  });
  const [speed, setSpeedState] = useState(1);
  const setSpeed = (r: number) => {
    const el = media();
    if (el) el.playbackRate = r;
    setSpeedState(r);
  };
  const skipRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const dozeRef = useRef<HTMLButtonElement>(null);
  const [markStart, setMarkStart] = useState<number | null>(null);
  const [pip, setPip] = useState(false);
  // Casting (Android phones): the TV it plays on, or "".
  const [casting, setCasting] = useState("");
  const castingRef = useRef("");
  castingRef.current = casting;

  const poke = () => {
    setUi(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!media()?.paused && !panel && !castingRef.current) setUi(false);
    }, 3500);
  };

  // ---- progress: on this device every few seconds, in Telegram now and then ------------
  // (every half minute while playing, and at once on pause, leaving, the end, or the app put away)
  // On this device, while playing it's only written down: putting it on screen rebuilds the whole
  // library (a stall every few seconds with thousands of videos). Pausing, the end and leaving put it there.
  // Trakt: start / pause / stop for this playback (when connected and scrobbling is on).
  const scrobble = useMemo(() => (channel ? { playing() {}, paused() {}, stopped() {} } : scrobbler(t, v)), [v.file.key]);
  // Whose progress this is: fixed for the whole visit to the player.
  const profile = useMemo(() => activeId(), []);
  // Opened by a watch party: start where the party is (and paused, if it is).
  const start = useMemo(() => partyStart(v.file.key), []);
  const waitingRef = useRef(true);
  waitingRef.current = waiting;
  // A channel leaves your place in its shows alone.
  const saveHere: typeof saveLocalProgress = (...a) => (channel ? undefined : saveLocalProgress(...a));
  const resumeAt = start ? start.at : at ?? (!fromStart && v.progress && isStarted(v.progress) ? v.progress.t : 0);

  // ---- where you dozed off ---------------------------------------------------------------
  /** Someone's there: a button was pressed (or this was opened by hand). */
  const awakeHere = () => awakeAt({ titleId: t.id, key: v.file.key, at: media()?.currentTime || resumeAt, channel });
  const press = () => {
    noteInteraction();
    if (holdRef.current) pressedAfter(profile, dozed);
    else awakeHere();
  };
  /** (Not in a watch party: going back would take everyone along.) */
  const whereDozed = () => (useParty.getState().party ? null : stoppedFor(profile));
  /** Offered on the "stopped" screens, and once when the title is opened again. */
  const [dozed, setDozed] = useState<Doze | null>(() => (auto || channel || start || at !== undefined ? null : dozeFor(profile, t.id)));
  const dozedAt = dozed ? findVideo(library.find((x) => x.id === dozed.spot.titleId), dozed.spot.key) : undefined;
  const dozedName = dozed && dozedAt
    ? `${dozedAt.main === main || !episodeLabel(dozedAt.main) ? "" : `${dozed.spot.titleId === t.id ? "" : `${library.find((x) => x.id === dozed.spot.titleId)!.name} · `}${episodeLabel(dozedAt.main)} · `}${fmtTime(dozed.spot.at)}`
    : "";
  useLayoutEffect(() => {
    if (!auto) awakeHere();
    else if (!channel) startedByItself(v.file.key, !hasWatched(v.progress));
  }, []);
  /** Back to the last button press. What played while nobody watched is unwatched again. */
  const undoze = () => {
    const d = dozed!;
    noteInteraction();
    forgetDoze(profile);
    setDozed(null);
    if (!d.spot.channel && d.slept.length) {
      const videos = d.slept.map((k) => findVideo(t, k)?.main).filter((x): x is Video => !!x);
      // (After this player has closed and saved its own place.)
      setTimeout(() => setWatched(videos, false), 500);
    }
    if (d.spot.key !== v.file.key) {
      replace({ name: "player", titleId: d.spot.titleId, key: d.spot.key, at: d.spot.at, channel: d.spot.channel });
      return;
    }
    setSleeping(null);
    setAsking(false);
    holdRef.current = false;
    skippedToEnd.current = false;
    seekTo(d.spot.at);
    media()?.play().catch(() => {});
    root.current?.focus();
  };
  const showDozed = !!dozedName && !sleeping && !asking && !error && dur > 0;
  // Seen and not taken: not offered again.
  useEffect(() => {
    if (!showDozed || !playing) return;
    const id = setTimeout(() => {
      forgetDoze(profile);
      setDozed(null);
    }, 20_000);
    return () => clearTimeout(id);
  }, [showDozed, playing]);

  const pctOf = (el: any) => (el?.duration ? (positionToSave(el) / el.duration) * 100 : 0);
  // `el`: the video when leaving (by then `media()` has nothing: the player is gone from the page).
  const saveRemote = (force = false, el = media()) => {
    if (channel || !el || !el.duration || !isFinite(el.duration)) return;
    if (!force && Date.now() - lastRemote.current < REMOTE_EVERY) return;
    lastRemote.current = Date.now();
    keepPosition(profile, v.file.key, [Math.round(positionToSave(el)), Math.round(el.duration), Date.now()]);
  };

  useEffect(() => {
    const el = media()!;
    engine?.attach(resumeAt);
    const readAudio = () => {
      const at = (el as any).audioTracks;
      if (at && at.length > 1) {
        const list = Array.from({ length: at.length }, (_, i) => ({ id: at[i].id, label: at[i].label || at[i].language || `Track ${i + 1}`, lang: at[i].language || undefined, on: at[i].enabled, ok: at[i].supported !== false }));
        // The language picked for this show before (once, when the tracks are first known).
        if (!audioPicked.current) {
          audioPicked.current = true;
          const want = pickAudio(list.filter((a) => a.ok), mine?.audio);
          if (want && !want.on) {
            for (let i = 0; i < at.length; i++) at[i].enabled = at[i].id === want.id;
            list.forEach((a) => (a.on = a.id === want.id));
          }
        }
        setAudio(list);
      }
    };
    const onMeta = () => {
      setDur(el.duration);
      if (start) {
        if (!native && resumeAt) el.currentTime = Math.min(resumeAt, el.duration - 0.25);
      } else if (resumeAt && resumeAt < el.duration - 5) {
        if (!native) el.currentTime = resumeAt; // the native player already started there
        setToast(`Resumed from ${fmtTime(resumeAt)}`);
        setTimeout(() => setToast(""), 4500);
      }
      readAudio();
      if (!holdRef.current && start?.pl !== false) el.play().catch(() => setPlaying(false));
    };
    let lastLocal = 0;
    const watching = watchTimer(t, v, profile);
    const onTime = () => {
      watching.tick(!el.paused);
      setTime(el.currentTime);
      if (el.buffered.length) setBuffered(el.buffered.end(el.buffered.length - 1));
      if (Date.now() - lastLocal > 4000 && el.duration) {
        lastLocal = Date.now();
        if (!channel) holdLocalProgress(v.file.key, positionToSave(el), el.duration, profile);
        saveRemote();
      }
    };
    const onPlay = () => {
      if (holdRef.current) {
        el.pause();
        return;
      }
      setPlaying(true);
      poke();
      scrobble.playing(pctOf(el));
    };
    const onPause = () => {
      watching.stop();
      setPlaying(false);
      setUi(true);
      if (el.duration) saveHere(v.file.key, positionToSave(el), el.duration, profile);
      saveRemote(true);
      if (!el.ended) scrobble.paused(pctOf(el));
    };
    const onEnded = () => {
      saveHere(v.file.key, el.duration, el.duration, profile);
      saveRemote(true);
      scrobble.stopped(100);
      if (useSleep.getState().end) {
        // The sleep timer was set for the end of this episode (or movie).
        setSleep(null);
        setDozed(whereDozed());
        setSleeping("end");
        setUi(true);
      } else if (next && autoplayRef.current) autoNextRef.current();
      else if (!next) back();
      // Autoplay off: stay on the last picture with "Play next episode" showing.
    };
    const onErr = async () => {
      if (isNetworkOff() && !isOffline(v.file.key))
        return setError("You're offline, and this video isn't downloaded. Connect to the internet to watch it, or pick one from Downloads.");
      if (native?.cast) return setError((el as any).error?.message || `${native.cast} couldn't play this video.`);
      if (native) return setError(`This device can't play this video${(el as any).error?.message ? ` (${(el as any).error.message})` : ""}.`);
      // Say what's actually in the file, so it isn't a guess.
      if (engine && !(await engineReady()))
        return setError("This app's video engine is missing, so it can only play what this computer plays by itself. Reinstall Nimbus TV to get it back.");
      const inside = engine ? await describeVideo(v.file).catch(() => null) : null;
      setError(
        engine
          ? `This video couldn't be played${inside ? `: it's ${inside}` : ""}. It may be damaged or only partly uploaded. Try another copy if there is one.`
          : "This video's format can't be played here. Many MKV files with HEVC (x265) video don't play in browsers; the Android, Android TV and Windows/Mac apps play more formats.",
      );
    };
    const onWait = () => setWaiting(true);
    const onPlaying = () => setWaiting(false);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onEnded);
    el.addEventListener("error", onErr);
    el.addEventListener("waiting", onWait);
    el.addEventListener("playing", onPlaying);
    el.addEventListener("canplay", onPlaying);
    el.addEventListener("audiotrackschange", readAudio);
    // The app put away (another app, the window closed, the TV's Home button): save the place now.
    const onLeave = () => {
      if (document.visibilityState === "visible") return;
      watching.stop();
      if (!el.duration || el.currentTime <= 1) return;
      saveHere(v.file.key, positionToSave(el), el.duration, profile);
      saveRemote(true);
    };
    document.addEventListener("visibilitychange", onLeave);
    window.addEventListener("pagehide", onLeave);
    if (isNetworkOff() && !isOffline(v.file.key)) {
      setWaiting(false);
      onErr();
    }
    native?.open(resumeAt);
    return () => {
      document.removeEventListener("visibilitychange", onLeave);
      window.removeEventListener("pagehide", onLeave);
      watching.stop();
      // Leaving: this save puts the position (and any held while playing) on the screen below.
      if (el.duration && el.currentTime > 1) {
        saveHere(v.file.key, positionToSave(el), el.duration, profile);
        saveRemote(true, el);
      } else showHeldProgress();
      // Trakt counts a stop from 80% as watched: say "stop" only when it's finished here too, so a
      // film left at 85% (no credits found) keeps its place on both sides.
      if (el.duration && isFinished({ t: positionToSave(el), d: el.duration, at: 0 })) scrobble.stopped(pctOf(el));
      else scrobble.paused(pctOf(el));
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("error", onErr);
      el.removeEventListener("waiting", onWait);
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("canplay", onPlaying);
      el.removeEventListener("audiotrackschange", readAudio);
      native?.close();
      engine?.close();
    };
  }, [src]);

  // The native player draws behind the page: make the page see-through while it plays.
  useEffect(() => {
    if (!native) return;
    document.documentElement.classList.add("native-video");
    return () => document.documentElement.classList.remove("native-video");
  }, [native]);

  // ---- subtitles -------------------------------------------------------------------------
  useEffect(() => {
    let live = true;
    setSubVtt(null);
    const opt = subs.find((s) => s.id === sub);
    setSubOff(opt ? subOffset(opt.file.key) : 0);
    if (opt) {
      readAll(opt.file)
        .then((b) => b.text())
        .then((text) => live && setSubVtt(srtToVtt(text)))
        .catch(() => setToast("Couldn't load the subtitles"));
    }
    return () => {
      live = false;
    };
  }, [sub]);
  // The lines (moved earlier or later), for the browser's player or drawn over Android's.
  useEffect(() => {
    if (subVtt === null) {
      setSubUrl(null);
      setCues([]);
      return;
    }
    const vtt = shiftVtt(subVtt, subOff);
    const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    setSubUrl(url);
    setCues(native ? parseVtt(vtt) : []);
    return () => URL.revokeObjectURL(url);
  }, [subVtt, subOff]);
  /** Earlier / Later (seconds), or null for back in sync; remembered for this subtitle file. */
  const moveSubs = (by: number | null) => {
    const opt = subs.find((s) => s.id === sub);
    if (!opt) return;
    const n = by === null ? 0 : clampOffset(subOff + by);
    setSubOff(n);
    saveSubOffset(opt.file.key, n);
  };

  // ---- sound: night mode, clear voices -------------------------------------------------------
  const { sound } = useSound();
  // Not on LG TVs: their browser plays video outside the page, where sound processing gets silence.
  const soundOk = useMemo(() => (native ? NativeMedia.soundAvailable() : !isWebOS && !!(window.AudioContext || (window as any).webkitAudioContext)), [native]);
  // The browser wouldn't run sound processing yet (nothing pressed on the page): try again on the next press.
  const soundWait = useRef(false);
  useEffect(() => {
    if (!soundOk) return;
    if (native) {
      native.setSound(soundCode(sound));
      return;
    }
    const el = video.current;
    if (!el) return;
    let live = true;
    applySound(el, sound).then((ok) => {
      if (live) soundWait.current = !ok;
    });
    return () => {
      live = false;
    };
  }, [sound, soundOk]);
  useEffect(() => {
    const el = video.current;
    return () => {
      if (el) releaseSound(el);
    };
  }, []);
  const retrySound = () => {
    wakeSound();
    if (!soundWait.current || native || !video.current) return;
    soundWait.current = false;
    applySound(video.current, useSound.getState().sound).then((ok) => {
      soundWait.current = !ok;
    });
  };
  useEffect(() => {
    const tr = media()?.textTracks?.[0];
    if (tr) tr.mode = subUrl ? "showing" : "disabled";
  }, [subUrl]);

  // Skip intro, Skip credits and the next-episode card take the remote's focus when they come up,
  // so OK presses them (as on Netflix). When one goes away while it has the focus (pressed, or its
  // time is over), the focus goes back to the player, or Back and OK would go nowhere.
  const overlay = showDozed ? "doze" : (showNext && next) || showSuggest ? "next" : inIntro ? "intro" : inCredits && !watchCredits ? "credits" : null;
  useEffect(() => {
    if (overlay && !panel) (overlay === "doze" ? dozeRef : overlay === "next" ? nextRef : skipRef).current?.focus();
    else if (!overlay && (!document.activeElement || document.activeElement === document.body)) root.current?.focus();
  }, [overlay]);
  // When the panel closes, the remote's keys (Back, OK, arrows) go to the player again.
  const hadPanel = useRef(false);
  useEffect(() => {
    if (hadPanel.current && !panel) root.current?.focus();
    hadPanel.current = panel;
  }, [panel]);

  // Skip intros automatically (Settings): once per playback, when playing into the intro.
  const autoSkipped = useRef(false);
  useEffect(() => {
    // (Not in a watch party: everyone's player would jump by itself. Skip intro there is pressed.)
    if (!prefs.autoSkip || !intro || autoSkipped.current || !inIntro || !playing || useParty.getState().party) return;
    if (time - intro[0] > 3) return; // started (or resumed) in the middle of it: leave it
    autoSkipped.current = true;
    seekTo(intro[1], true);
    setToast("Skipped the intro");
    setTimeout(() => setToast(""), 3000);
  }, [inIntro, playing, prefs.autoSkip]);

  // Leave the credits: to what follows them, or (at the end) finish the video.
  const skipCredits = () => {
    const el = media();
    if (!credits || !el) return;
    if (!creditsToEnd) {
      seekTo(credits[1]);
      root.current?.focus();
      return;
    }
    skippedToEnd.current = true;
    saveHere(v.file.key, el.duration, el.duration, profile);
    saveRemote(true);
    if (next) playNext();
    else back();
  };

  const saveCredits = async (secondsBeforeEnd: number | null) => {
    const file = useLibrary.getState().files.find((f) => f.key === v.file.key) || v.file;
    const md: any = { ...(file.parts[0]?.meta?.md || {}) };
    if (secondsBeforeEnd) md.oc = secondsBeforeEnd;
    else delete md.oc;
    try {
      await setMediaDetails(file, md);
      setToast(secondsBeforeEnd ? `Credits marked: the last ${fmtTime(secondsBeforeEnd)}.${t.kind === "show" ? " Used for the show's other episodes too." : ""}` : "Credits mark removed");
    } catch (e: any) {
      setToast(`Couldn't save: ${e?.message || e}`);
    }
    setTimeout(() => setToast(""), 5000);
  };

  const saveIntro = async (mark: Intro | null) => {
    const file = useLibrary.getState().files.find((f) => f.key === v.file.key) || v.file;
    const md: any = { ...(file.parts[0]?.meta?.md || {}) };
    if (mark) md.ii = mark;
    else delete md.ii;
    try {
      await setMediaDetails(file, md);
      setToast(mark ? `Intro marked: ${fmtTime(mark[0])}–${fmtTime(mark[1])}. "Skip intro" now shows in every episode.` : "Intro mark removed");
    } catch (e: any) {
      setToast(`Couldn't save: ${e?.message || e}`);
    }
    setTimeout(() => setToast(""), 5000);
  };

  // Picture in picture: web and Windows/Mac through the browser; Android phones through the app's
  // player (leaving the app while a film plays does it too). Not on TVs.
  const canPip = native ? NativeMedia.pipAvailable() : typeof document !== "undefined" && !!(document as any).pictureInPictureEnabled;
  const togglePip = async () => {
    try {
      if (native) return native.enterPip();
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.current?.requestPictureInPicture();
    } catch {
      /* not allowed right now */
    }
  };
  useEffect(() => {
    if (!native) return;
    // In the small window only the picture and subtitles show.
    const on = () => (setPip(true), document.documentElement.classList.add("native-pip"));
    const off = () => (setPip(false), document.documentElement.classList.remove("native-pip"));
    native.addEventListener("enterpictureinpicture", on);
    native.addEventListener("leavepictureinpicture", off);
    return () => {
      native.removeEventListener("enterpictureinpicture", on);
      native.removeEventListener("leavepictureinpicture", off);
      document.documentElement.classList.remove("native-pip");
    };
  }, [native]);
  const canCast = useMemo(() => !!native && NativeMedia.castAvailable(), [native]);
  const [castOpen, setCastOpen] = useState(false);
  useEffect(() => {
    if (!panel) setCastOpen(false);
  }, [panel]);
  useEffect(() => {
    if (!native) return;
    const changed = () => {
      setCasting(native.cast);
      setError(""); // a new place to play: a past failure no longer applies
      setUi(true);
    };
    native.addEventListener("castchange", changed);
    return () => native.removeEventListener("castchange", changed);
  }, [native]);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const on = () => setPip(true);
    const off = () => setPip(false);
    el.addEventListener("enterpictureinpicture", on);
    el.addEventListener("leavepictureinpicture", off);
    return () => {
      el.removeEventListener("enterpictureinpicture", on);
      el.removeEventListener("leavepictureinpicture", off);
      if (document.pictureInPictureElement === el) document.exitPictureInPicture().catch(() => {});
    };
  }, []);

  // ---- next episode countdown ----------------------------------------------------------
  // (Stopped while a question or the sleep screen is up.)
  const onHold = asking || !!sleeping;
  useEffect(() => {
    if (!showNext || !autoOn || onHold) {
      setNextIn(10);
      return;
    }
    const id = setInterval(() => setNextIn((n) => n - 1), 1000);
    return () => clearInterval(id);
  }, [showNext, autoOn, onHold]);
  useEffect(() => {
    if (showNext && autoOn && nextIn <= 0 && next) autoNext();
  }, [nextIn]);

  // ---- sleep timer -----------------------------------------------------------------------
  useEffect(() => {
    if (sleep.at === null) return;
    const tick = () => {
      // (The store, not this render's copy: a timer that had already run out is dropped on opening.)
      const at = useSleep.getState().at;
      if (at === null || Date.now() < at) return;
      setSleep(null);
      media()?.pause();
      setDozed(whereDozed());
      setSleeping("timer");
      setUi(true);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [sleep.at]);
  /** Keep watching after the sleep timer: go on where it stopped (or with the next episode). */
  const wake = () => {
    noteInteraction();
    forgetDoze(profile);
    setDozed(null);
    const why = sleeping;
    setSleeping(null);
    if (why === "end") {
      if (next) playNext();
      else back();
    } else {
      holdRef.current = false;
      awakeHere();
      media()?.play().catch(() => {});
      partyCatchUp();
      root.current?.focus();
    }
  };

  useEffect(() => {
    const onFs = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    poke();
    root.current?.focus();
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      clearTimeout(hideTimer.current);
    };
  }, []);

  // ---- watch together: the party moves this player; what you do here moves the party ----------
  useEffect(() => attachPlayer({
    key: v.file.key, t, v,
    local: () => {
      const el = media();
      return { paused: !el || el.paused, time: el?.currentTime || 0, buffering: waitingRef.current };
    },
    ready: () => {
      const el = media();
      return !!el && el.duration > 0 && isFinite(el.duration);
    },
    seek: (s) => {
      const el = media();
      if (!el) return;
      el.currentTime = Math.max(0, Math.min(s, (el.duration || s) - 0.25));
      setTime(el.currentTime);
    },
    play: () => {
      if (!holdRef.current) Promise.resolve(media()?.play()).catch(() => {});
    },
    pause: () => media()?.pause(),
  }), []);
  const inParty = useParty((s) => !!s.party);
  const partyCount = useParty((s) => 1 + Object.keys(s.people).length);
  const partyNote = useParty((s) => s.note);
  useEffect(() => {
    if (!partyNote || Date.now() - partyNote.at > 5000) return;
    setToast(partyNote.text);
    const id = setTimeout(() => setToast((x) => (x === partyNote.text ? "" : x)), 3500);
    return () => clearTimeout(id);
  }, [partyNote]);
  /** Watch together, in the panel (instead of its options). */
  const [partyOpen, setPartyOpen] = useState(false);

  const [flash, setFlash] = useState<{ kind: "play" | "pause" | "back" | "fwd"; n: number } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>();
  const showFlash = (kind: "play" | "pause" | "back" | "fwd") => {
    setFlash({ kind, n: Date.now() });
    if (kind === "back" || kind === "fwd") haptic();
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 700);
  };
  // Volume (computers, the web player only; phones and TVs use their own buttons). Kept for next time.
  // Computers: a floating glass panel, as Mac players have. Phones and TVs: across the whole width.
  const wide = useMediaQuery("(hover: hover) and (pointer: fine) and (min-width: 600px)", { noSsr: true });
  const glass = !native && !onTV && wide;
  const hasVolume = !native && typeof matchMedia !== "undefined" && matchMedia("(hover: hover) and (pointer: fine)").matches;
  const [vol, setVol] = useState<{ level: number; muted: boolean }>(() => {
    try {
      return { level: 1, muted: false, ...JSON.parse(localStorage.getItem(VOLUME_KEY) || "{}") };
    } catch {
      return { level: 1, muted: false };
    }
  });
  useEffect(() => {
    const el = media();
    if (!hasVolume || !el) return;
    el.volume = vol.level;
    el.muted = vol.muted;
    try { localStorage.setItem(VOLUME_KEY, JSON.stringify(vol)); } catch {}
  }, [vol, engine, v.file.key]);

  const toggle = () => {
    const el = media()!;
    const wasPaused = el.paused;
    wasPaused ? el.play().catch(() => {}) : el.pause();
    showFlash(wasPaused ? "play" : "pause");
    // Paused here while the party plays (the sleep timer, a refused autoplay): back to where it is.
    if (wasPaused && partyPlaying()) partyCatchUp();
    else partyLocal(wasPaused);
    poke();
  };
  const seekTo = (s: number, byItself = false) => {
    const el = media();
    if (!el) return; // the player already closed
    el.currentTime = Math.max(0, Math.min(s, (el.duration || s) - 0.25));
    setTime(el.currentTime);
    if (!byItself) awakeHere();
    partyLocal();
    poke();
  };
  /** Remote-style seeking: each press moves the preview 10 s; the video jumps when you stop. */
  const nudge = (delta: number) => {
    const el = media();
    if (!el) return;
    const from = pendingSeek.current ? pendingSeek.current.to : el.currentTime;
    const to = Math.max(0, Math.min(from + delta, (el.duration || from) - 0.25));
    if (!trick) showFlash(delta < 0 ? "back" : "fwd");
    if (pendingSeek.current) clearTimeout(pendingSeek.current.timer);
    setPreview(to);
    pendingSeek.current = {
      to,
      timer: setTimeout(() => {
        seekTo(to);
        setPreview(null);
        pendingSeek.current = null;
      }, 650),
    };
    poke();
  };
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen()).catch?.(() => {});
  const chooseAudio = (id: string) => {
    const at = media()?.audioTracks;
    if (!at) return;
    for (let i = 0; i < at.length; i++) at[i].enabled = at[i].id === id;
    setAudio((a) => a.map((x) => ({ ...x, on: x.id === id })));
    const picked = audio.find((x) => x.id === id);
    if (picked) saveShowLang(t.id, { audio: audioKey(picked, audio) });
    if (audio.find((x) => x.id === id)?.ok === false) {
      setToast("This device can't decode that audio track (often AC3, E-AC3 or DTS), so it may play without sound.");
      setTimeout(() => setToast(""), 6000);
    }
  };
  const chooseSub = (id: string | null) => {
    setSub(id);
    const opt = subs.find((s) => s.id === id);
    if (opt) localStorage.setItem(SUB_PREF, opt.lang);
    else localStorage.removeItem(SUB_PREF);
    saveShowLang(t.id, { sub: opt ? opt.lang : null });
  };

  useEffect(() => {
    if (!panel) {
      setFinding(false);
      setPartyOpen(false);
    }
  }, [panel]);
  useEffect(() => {
    if (pickKey && subs.some((s) => s.id === pickKey)) {
      chooseSub(pickKey);
      setPickKey(null);
    }
  }, [subs, pickKey]);

  const onKey = (e: React.KeyboardEvent) => {
    const k = keyOf(e);
    press();
    retrySound();
    if (isBackKey(k) || k === "Backspace" || k === "MediaStop") {
      e.preventDefault();
      e.stopPropagation();
      if (finding) setFinding(false);
      else if (panel) setPanel(false);
      else back();
      return;
    }
    if (panel) return; // the panel's own buttons take the keys
    poke();
    const onButton = (e.target as HTMLElement).closest?.("[data-pbtn]");
    if (sleeping || asking) {
      // A question on screen: only its buttons (← → between them, OK presses one).
      const btns = Array.from(root.current!.querySelectorAll<HTMLElement>("[data-ask] [data-pbtn]"));
      if (!onButton || !(e.target as HTMLElement).closest("[data-ask]")) btns[0]?.focus();
      else if (k === "ArrowLeft" || k === "ArrowRight") btns[Math.max(0, Math.min(btns.length - 1, btns.indexOf(onButton as HTMLElement) + (k === "ArrowLeft" ? -1 : 1)))]?.focus();
      if (k !== "Enter" && k !== " " || !onButton) e.preventDefault();
      return;
    }
    // Skip intro / Skip credits / the next-episode card: ← → move between its buttons.
    const box = (e.target as HTMLElement).closest?.("[data-overlay]");
    const barButtons = () => Array.from(root.current!.querySelectorAll<HTMLElement>("[data-pbtn]")).filter((b) => !b.closest("[data-overlay]"));
    if (k === "ArrowLeft" || k === "ArrowRight") {
      const btns = !onButton ? [] : box ? Array.from(box.querySelectorAll<HTMLElement>("[data-pbtn]")) : focusZone === "buttons" ? barButtons() : [];
      if (btns.length > 1) {
        const i = btns.indexOf(onButton as HTMLElement);
        btns[Math.max(0, Math.min(btns.length - 1, i + (k === "ArrowLeft" ? -1 : 1)))]?.focus();
      } else nudge(k === "ArrowLeft" ? -10 : 10); // (on Skip intro, ← → still seek)
      e.preventDefault();
    } else if (k === "ArrowDown") {
      // From the picture, ↓ goes to the skip button or next-episode card first, then the buttons.
      const ov = overlay && !box && focusZone === "bar" ? (overlay === "doze" ? dozeRef : overlay === "next" ? nextRef : skipRef).current : null;
      if (ov) ov.focus();
      else {
        setFocusZone("buttons");
        barButtons()[0]?.focus();
      }
      e.preventDefault();
    } else if (k === "ArrowUp") {
      setFocusZone("bar");
      root.current!.focus();
      e.preventDefault();
    } else if ((k === "Enter" || k === " " || k === "MediaPlayPause") && !onButton) {
      toggle();
      e.preventDefault();
    } else if (k === "MediaPlay" || k === "MediaPause") {
      // The remote's own Play and Pause buttons.
      const el = media();
      if (el && (k === "MediaPlay") === el.paused) toggle();
      e.preventDefault();
    } else if (k === "MediaFastForward" || k === "MediaRewind") {
      nudge(k === "MediaRewind" ? -10 : 30);
      e.preventDefault();
    } else if (k === "f" && !native) fullscreen();
    else if (k === "t" && canStayOnTop && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) toggleOnTop();
    else if (k === "m" && hasVolume) setVol((x) => ({ ...x, muted: !x.muted }));
  };

  const shown = preview ?? time;
  const pct = dur ? (shown / dur) * 100 : 0;
  const frame = preview !== null && trick ? trick(preview) : null;
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const hoverFrame = hover && trick ? trick(hover.t) : null;
  const barRef = useRef<HTMLDivElement>(null);
  const timeAt = (clientX: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (dur || 0);
  };

  // The same buttons in either layout; their order on the page is the order the arrow keys take.
  const playPause = <IconButton className="main" data-pbtn onClick={toggle} aria-label={playing ? "Pause" : "Play"} sx={{ ...PBTN, "& svg": { fontSize: { xs: 32, md: 38 } } }}>{playing ? <PauseRounded /> : <PlayArrowRounded />}</IconButton>;
  const backTen = <IconButton data-pbtn onClick={() => { seekTo(time - 10); showFlash("back"); }} aria-label="Back 10 seconds" sx={PBTN}><Replay10Rounded /></IconButton>;
  const onTen = <IconButton data-pbtn onClick={() => { seekTo(time + 10); showFlash("fwd"); }} aria-label="Forward 10 seconds" sx={PBTN}><Forward10Rounded /></IconButton>;
  const volume = hasVolume && (
            <Box data-testid="volume" sx={{ display: "flex", alignItems: "center", "&:hover .vol, &:focus-within .vol": glass ? {} : { width: 96, opacity: 1, mr: 1, transform: "none", transition: "transform var(--go-fast), opacity var(--go-fast)" } }}>
              <IconButton data-pbtn onClick={() => setVol((x) => ({ ...x, muted: !x.muted || x.level === 0, level: x.level || 0.5 }))} aria-label={vol.muted ? "Unmute" : "Mute"} sx={PBTN}>
                {vol.muted || vol.level === 0 ? <VolumeOffRounded /> : vol.level < 0.5 ? <VolumeDownRounded /> : <VolumeUpRounded />}
              </IconButton>
              <Box className="vol" component="input" type="range" min={0} max={1} step={0.05} aria-label="Volume" tabIndex={-1}
                value={vol.muted ? 0 : vol.level} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setVol({ level: Number(e.target.value), muted: Number(e.target.value) === 0 })}
                sx={glass ? { width: 84, ml: 0.75, accentColor: "#fff", cursor: "pointer", height: 4 } : { width: 0, opacity: 0, transform: "scaleX(.2)", transformOrigin: "left", transition: `transform var(--go-fast), opacity var(--go-fast), width 0s ${FAST}ms, margin 0s ${FAST}ms`, accentColor: "#fff", cursor: "pointer", height: 4 }} />
            </Box>
  );

  return (
    <Box ref={root} tabIndex={-1} data-nav-keys data-nav-layer data-testid="player" onKeyDown={onKey} onMouseMove={poke} onPointerDown={() => { press(); retrySound(); }}
      sx={{ position: "fixed", inset: 0, bgcolor: native ? "transparent" : "#000", zIndex: 2000, outline: "none", cursor: ui ? "default" : "none", overflow: "hidden", ...(native ? {} : liftCues(ui, 128)) }}>
      {native ? (
        <>
          {/* The video is drawn by the app underneath this see-through layer. */}
          <Box data-testid="native-surface" onClick={toggle} sx={{ position: "absolute", inset: 0 }} />
          {(() => {
            const cue = cues.find((c) => time >= c.start && time <= c.end);
            return cue ? (
              <Box data-testid="native-subtitle" sx={{ position: "absolute", left: "8%", right: "8%", bottom: ui ? "20%" : "7%", textAlign: "center", pointerEvents: "none", transition: "bottom var(--go-mid)" }}>
                <Box component="span" data-testid="subtitle-text" sx={{ display: "inline", whiteSpace: "pre-line", lineHeight: 1.35, px: 1, borderRadius: 1, boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone", ...subLook(style) }}>
                  {cue.text}
                </Box>
              </Box>
            ) : null;
          })()}
        </>
      ) : (
        <Box component="video" ref={video} src={src} playsInline onClick={toggle}
          sx={{ width: "100%", height: "100%", objectFit: "contain", display: "block",
            "&::cue": { ...subLook(style), fontFamily: "inherit" } }}>
          {subUrl && <track key={subUrl} kind="subtitles" src={subUrl} default label="Subtitles" />}
        </Box>
      )}

      {waiting && !error && (
        <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}>
          <Box sx={{ width: 64, height: 64, borderRadius: "50%", border: "4px solid rgba(255,255,255,0.2)", borderTopColor: "#fff", animation: "spin 0.9s linear infinite",
            "@keyframes spin": { to: { transform: "rotate(360deg)" } } }} />
        </Box>
      )}

      {casting && !error && (
        <Box data-testid="casting" sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", p: 3, textAlign: "center", bgcolor: "#0b0a10", pointerEvents: "none" }}>
          <Box>
            <CastConnectedRounded sx={{ fontSize: 64, color: ACCENT, mb: 1 }} />
            <Typography variant="h5" sx={{ fontWeight: 800 }}>Playing on {casting}</Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>Use these controls. You can lock your phone.</Typography>
            <Button data-pbtn data-testid="cast-stop" variant="outlined" onClick={() => native?.stopCasting()}
              sx={{ mt: 2.5, pointerEvents: "auto", color: "#fff", borderColor: "rgba(255,255,255,0.5)" }}>Stop casting</Button>
          </Box>
        </Box>
      )}

      {error && (
        <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", p: 3, textAlign: "center", bgcolor: "rgba(0,0,0,0.8)" }}>
          <Box sx={{ maxWidth: 560 }}>
            <Typography variant="h5" sx={{ mb: 1 }}>Can't play this video</Typography>
            <Typography color="text.secondary">{error}</Typography>
            {casting ? (
              <Button data-pbtn autoFocus data-testid="cast-stop-error" variant="contained" sx={{ mt: 3 }} onClick={() => native?.stopCasting()}>Play on this phone instead</Button>
            ) : other ? (
              <Box sx={{ mt: 3, display: "flex", gap: 1.5, justifyContent: "center", flexWrap: "wrap" }}>
                <Button data-pbtn autoFocus data-testid="try-other-version" variant="contained" onClick={() => {
                  // This file can't be decoded here: this device plays the other copy from now on. (Offline: just this time.)
                  if (!isNetworkOff()) chooseVersion(versionKey(t, main), other.file.key);
                  replace({ name: "player", titleId: t.id, key: other.file.key, channel, fromStart: !!channel });
                }}>Play the other version{versionInfo(other.file).label ? ` (${versionInfo(other.file).label})` : ""}</Button>
                <Button data-pbtn variant="outlined" onClick={() => back()} sx={{ color: "#fff", borderColor: "rgba(255,255,255,0.5)" }}>Back</Button>
              </Box>
            ) : (
              <Box sx={{ mt: 3, display: "flex", gap: 1.5, justifyContent: "center" }}>
                {channel && next && <Button data-pbtn autoFocus data-testid="channel-skip" variant="contained" onClick={() => playNext()}>Next episode</Button>}
                <Button data-pbtn autoFocus={!(channel && next)} variant={channel && next ? "outlined" : "contained"} onClick={() => back()} sx={channel && next ? { color: "#fff", borderColor: "rgba(255,255,255,0.5)" } : undefined}>Back</Button>
              </Box>
            )}
          </Box>
        </Box>
      )}

      {/* top bar */}
      <Box sx={{ position: "absolute", top: 0, left: 0, right: 0, p: { xs: 1.5, md: 3 }, display: "flex", alignItems: "center", gap: 2,
        background: "linear-gradient(180deg, rgba(0,0,0,0.75), transparent)", opacity: ui ? 1 : 0, transition: `opacity var(--go-${ui ? "mid" : "fast"})`, pointerEvents: ui ? "auto" : "none" }}>
        <IconButton data-pbtn onClick={() => back()} aria-label="Back" sx={PBTN}><ArrowBackRounded /></IconButton>
        <Box sx={{ minWidth: 0 }}>
          <Typography noWrap sx={{ fontWeight: 800, fontSize: { xs: 18, md: 26 } }}>{t.name}</Typography>
          {t.kind === "show" && <Typography noWrap data-testid="player-episode" sx={{ color: "rgba(255,255,255,0.75)", fontSize: { xs: 14, md: 18 } }}>{episodeLabel(v)} · {v.name}{onAir ? ` · ${onAir.name}` : ""}</Typography>}
        </Box>
        <Box sx={{ flex: 1 }} />
        {inParty && (
          <Button data-pbtn data-testid="party-chip" startIcon={<GroupsRounded />} onClick={() => { setPanel(true); setPartyOpen(true); }}
            sx={{ color: "#fff", bgcolor: "rgba(255,255,255,0.12)", borderRadius: 99, px: 2, flexShrink: 0 }}>
            Together{partyCount > 1 ? ` · ${partyCount}` : ""}
          </Button>
        )}
      </Box>

      {toast && (
        <Box sx={{ position: "absolute", top: { xs: 76, md: 110 }, left: "50%", transform: "translateX(-50%)", bgcolor: "rgba(20,18,28,0.9)", px: 2.5, py: 1.25, borderRadius: 99, display: "flex", gap: 1.5, alignItems: "center" }}>
          <Typography data-testid="player-toast">{toast}</Typography>
          {toast.startsWith("Resumed") && <Button size="small" data-pbtn onClick={() => { seekTo(0); setToast(""); }}>Start over</Button>}
        </Box>
      )}

      {/* remote seeking: big preview in the middle */}
      {frame && (
        <Box sx={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -60%)", textAlign: "center" }}>
          <TrickFrame frame={frame} scale={1.6} />
          <Typography sx={{ mt: 1, fontWeight: 800, fontSize: 22 }}>{fmtTime(preview!)}</Typography>
        </Box>
      )}

      {/* What a press did, in the middle for a moment (as on YouTube): play, pause, ±10 s. */}
      {flash && (
        <Box key={flash.n} data-testid="player-flash" aria-hidden
          sx={{ position: "absolute", left: "50%", top: "50%", width: { xs: 76, md: 96 }, height: { xs: 76, md: 96 }, ml: { xs: "-38px", md: "-48px" }, mt: { xs: "-38px", md: "-48px" },
            borderRadius: "50%", bgcolor: "rgba(0,0,0,0.5)", display: "grid", placeItems: "center", pointerEvents: "none", color: "#fff",
            animation: "pFlash .65s ease-out forwards", "@keyframes pFlash": { from: { opacity: 1, transform: "scale(.85)" }, to: { opacity: 0, transform: "scale(1.15)" } },
            "@media (prefers-reduced-motion: reduce)": { animation: "pFlashFade .65s linear forwards", "@keyframes pFlashFade": { from: { opacity: 1 }, to: { opacity: 0 } } },
            "& svg": { fontSize: { xs: 40, md: 52 } } }}>
          {flash.kind === "play" ? <PlayArrowRounded /> : flash.kind === "pause" ? <PauseRounded /> : flash.kind === "back" ? <Replay10Rounded /> : <Forward10Rounded />}
        </Box>
      )}

      {/* bottom controls */}
      <Box data-testid="player-bar" data-glass={glass || undefined} sx={{ position: "absolute", opacity: ui || preview !== null ? 1 : 0, transition: `opacity var(--go-${ui || preview !== null ? "mid" : "fast"}), transform var(--go-${ui || preview !== null ? "mid" : "fast"})`, pointerEvents: ui ? "auto" : "none",
        ...(glass ? { bottom: 24, left: "50%", width: "min(820px, 100% - 32px)", ml: "calc(min(820px, 100% - 32px) / -2)", px: 2.25, pt: 1, pb: 1, ...GLASS, transform: ui || preview !== null ? "none" : "translateY(10px)" }
          : { left: 0, right: 0, bottom: 0, px: { xs: 2, md: 4 }, pb: { xs: 1.5, md: 3 }, pt: 10, background: "linear-gradient(0deg, rgba(0,0,0,0.85), transparent)" }) }}>
        {/* Time gone · the bar · time left */}
        <Box sx={{ display: "flex", alignItems: "center", gap: glass ? 1.25 : { xs: 1.5, md: 2 }, ...(glass && { "& > .MuiTypography-root": { fontSize: 13, minWidth: 42 } }) }}>
          <Typography data-testid="time-elapsed" sx={{ fontVariantNumeric: "tabular-nums", minWidth: 48, textAlign: "right", fontWeight: 600, fontSize: { xs: 14, md: 16 } }}>{fmtTime(shown)}</Typography>
          <Box ref={barRef} data-testid="seekbar" sx={{ position: "relative", flex: 1, height: 22, display: "flex", alignItems: "center", cursor: "pointer", "&:hover .knob": { transform: "scale(1)" } }}
            onMouseMove={(e) => setHover({ x: e.clientX - barRef.current!.getBoundingClientRect().left, t: timeAt(e.clientX) })}
            onMouseLeave={() => setHover(null)}
            onClick={(e) => seekTo(timeAt(e.clientX))}>
            <Box sx={{ position: "absolute", left: 0, right: 0, height: 4, transform: focusZone === "bar" || hover ? "scaleY(1.5)" : "none", borderRadius: 4, bgcolor: "rgba(255,255,255,0.25)", overflow: "hidden", transition: "transform var(--go-fast)" }}>
              <Box sx={{ position: "absolute", inset: 0, width: `${dur ? (buffered / dur) * 100 : 0}%`, bgcolor: "rgba(255,255,255,0.3)" }} />
              <Box sx={{ position: "absolute", inset: 0, width: `${pct}%`, background: ACCENT }} />
            </Box>
            <Box className="knob" sx={{ position: "absolute", left: `calc(${pct}% - 8px)`, width: 16, height: 16, borderRadius: "50%", bgcolor: "#fff", boxShadow: "0 0 0 4px rgba(157,107,255,0.45)",
              transform: focusZone === "bar" || hover || preview !== null ? "scale(1)" : "scale(.8)", transition: "transform var(--go-fast)" }} />
            {hoverFrame && hover && (
              <Box sx={{ position: "absolute", bottom: 30, left: Math.max(0, Math.min(hover.x - hoverFrame.w * 0.45, (barRef.current?.clientWidth || 0) - hoverFrame.w * 0.9)), textAlign: "center", pointerEvents: "none" }}>
                <TrickFrame frame={hoverFrame} scale={0.9} />
                <Typography sx={{ mt: 0.5, fontWeight: 700, textShadow: "0 1px 4px #000" }}>{fmtTime(hover.t)}</Typography>
              </Box>
            )}
            {!hoverFrame && hover && (
              <Typography sx={{ position: "absolute", bottom: 24, left: hover.x, transform: "translateX(-50%)", px: 1, py: 0.25, borderRadius: 1, bgcolor: "rgba(0,0,0,0.75)", fontSize: 13, fontWeight: 700, pointerEvents: "none", fontVariantNumeric: "tabular-nums" }}>{fmtTime(hover.t)}</Typography>
            )}
          </Box>
          <Typography data-testid="time-left" sx={{ fontVariantNumeric: "tabular-nums", minWidth: 48, fontWeight: 600, fontSize: { xs: 14, md: 16 }, color: "rgba(255,255,255,0.8)" }}>−{fmtTime(Math.max(0, dur - Math.floor(shown)))}</Typography>
        </Box>
        {/* Playing on the left; everything else on the right, all the same size. */}
        <Box sx={glass ? { display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", mx: -0.75, ...PANEL_BTN }
          : { display: "flex", alignItems: "center", gap: { xs: 0.25, md: 1 }, mt: { xs: 0.5, md: 1.25 }, mx: { xs: -1, md: -1.25 } }}>
          {glass ? <><Box sx={{ minWidth: 0 }}>{volume}</Box><Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>{backTen}{playPause}{onTen}</Box></> : <>{playPause}{backTen}{onTen}{volume}<Box sx={{ flex: 1 }} /></>}
          <Box sx={{ display: glass ? "flex" : "contents", alignItems: "center", justifyContent: "flex-end", gap: 0.25, minWidth: 0 }}>
          {(sleep.at !== null || sleep.end) && (
            <Typography data-testid="sleep-label" sx={{ display: "flex", alignItems: "center", gap: 0.5, fontWeight: 700, fontSize: 14, color: "rgba(255,255,255,0.85)", mr: 1 }}>
              <BedtimeRounded sx={{ fontSize: 18 }} />
              {sleep.end ? (t.kind === "show" ? "End of episode" : "End of movie") : sleepLabel(Math.max(1, Math.ceil((sleep.at! - Date.now()) / 60_000)))}
            </Typography>
          )}
          {speed !== 1 && <Typography data-testid="speed-label" sx={{ fontWeight: 800, fontSize: 14, color: "rgba(255,255,255,0.85)", mr: 1 }}>{speed}×</Typography>}
          {next && (
            <Button data-pbtn aria-label="Next episode" startIcon={<SkipNextRounded />} onClick={() => playNext()}
              sx={{ color: "#fff", fontWeight: 700, borderRadius: 99, px: { xs: 1, sm: 1.75 }, minWidth: 44, mr: { xs: 0, sm: 0.5 }, whiteSpace: "nowrap", "&:hover": { bgcolor: "rgba(255,255,255,0.12)" },
                "& .MuiButton-startIcon": { mr: { xs: 0, sm: 1 }, ml: { xs: 0, sm: -0.5 } }, "& .MuiButton-startIcon > svg": { fontSize: { xs: 26, sm: 20 } } }}>
              <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>Next episode</Box>
            </Button>
          )}
          {canCast && (
            <IconButton data-pbtn data-testid="cast-button" onClick={() => { setCastOpen(true); setPanel(true); }} aria-label={casting ? `Playing on ${casting}` : "Play on a TV"} aria-pressed={!!casting} sx={PBTN}>
              {casting ? <CastConnectedRounded /> : <CastRounded />}
            </IconButton>
          )}
          {canPip && !casting && <IconButton data-pbtn onClick={togglePip} aria-label="Picture in picture" aria-pressed={pip} sx={PBTN}><PictureInPictureAltRounded /></IconButton>}
          {canStayOnTop && <IconButton data-pbtn data-testid="on-top" onClick={toggleOnTop} title="Always on top (T)" aria-label="Always on top" aria-pressed={onTop} sx={PBTN}>{onTop ? <PushPinRounded /> : <PushPinOutlined />}</IconButton>}
          <IconButton data-pbtn data-testid="tracks-button" onClick={() => setPanel(true)} aria-label="Audio, subtitles and speed" sx={PBTN}><SubtitlesRounded /></IconButton>
          <IconButton data-pbtn onClick={fullscreen} aria-label="Full screen" sx={{ ...PBTN, display: native ? "none" : { xs: "none", sm: "inline-flex" } }}>{fs ? <FullscreenExitRounded /> : <FullscreenRounded />}</IconButton>
          </Box>
        </Box>
      </Box>

      {inIntro && !showNext && !showDozed && !onHold && (
        <Button ref={skipRef} data-pbtn data-overlay data-testid="skip-intro" onClick={() => { seekTo(intro![1]); setToast(""); root.current?.focus(); }} startIcon={<FastForwardRounded />}
          sx={{ position: "absolute", right: { xs: 16, md: 48 }, bottom: { xs: 130, md: 160 }, bgcolor: "rgba(20,18,28,0.85)", color: "#fff", border: "2px solid rgba(255,255,255,0.8)", px: 2.5, py: 1.25, fontSize: 18, fontWeight: 800,
            "&:hover, &:focus-visible": { bgcolor: "#fff", color: "#000" } }}>
          Skip intro
        </Button>
      )}

      {inCredits && !showNext && !showDozed && !watchCredits && !onHold && (
        <Button ref={skipRef} data-pbtn data-overlay data-testid="skip-credits" onClick={skipCredits} startIcon={<FastForwardRounded />}
          sx={{ position: "absolute", right: { xs: 16, md: 48 }, bottom: { xs: 130, md: 160 }, bgcolor: "rgba(20,18,28,0.85)", color: "#fff", border: "2px solid rgba(255,255,255,0.8)", px: 2.5, py: 1.25, fontSize: 18, fontWeight: 800,
            "&:hover, &:focus-visible": { bgcolor: "#fff", color: "#000" } }}>
          Skip credits
        </Button>
      )}

      {/* next episode card */}
      {showNext && next && !showDozed && !onHold && (
        <NextCard v={next} name={nextName} count={autoOn && nextIn !== 9999 ? Math.max(0, nextIn) : null} playRef={nextRef}
          onPlay={() => playNext()}
          other={inCredits
            ? { label: "Watch credits", testid: "watch-credits", run: () => { setWatchCredits(true); setNextIn(9999); root.current?.focus(); } }
            : autoOn && nextIn !== 9999 ? { label: "Cancel", testid: "next-cancel", run: () => { setNextIn(9999); root.current?.focus(); } } : null} />
      )}

      {/* after a movie or a show's last episode: something like it */}
      {showSuggest && after && !showDozed && !onHold && (
        <Box data-overlay data-testid="suggest-card" sx={{ position: "absolute", right: { xs: 16, md: 48 }, bottom: { xs: 140, md: 170 }, width: { xs: 260, md: 360 }, bgcolor: "rgba(20,18,28,0.94)", borderRadius: 3, p: 2, boxShadow: "0 20px 50px rgba(0,0,0,0.6)" }}>
          <Typography variant="body2" color="text.secondary">Watch next</Typography>
          <Typography data-testid="suggest-name" sx={{ fontWeight: 800, mt: 0.5 }} noWrap>{after.name}</Typography>
          <Typography variant="body2" color="text.secondary" noWrap>{titleMeta(after)}</Typography>
          <Box sx={{ display: "flex", gap: 1, mt: 1.5 }}>
            <Button ref={nextRef} data-pbtn data-testid="suggest-play" variant="contained" onClick={() => replace({ name: "player", titleId: after.id, key: nextUp(after).video.file.key })}
              sx={{ bgcolor: "#fff", color: "#000", "&:hover": { bgcolor: "#ddd" }, "&:focus-visible": { outline: "3px solid #fff", outlineOffset: 3 } }} startIcon={<PlayArrowRounded />}>Play</Button>
            {inCredits ? (
              <Button data-pbtn data-testid="watch-credits" onClick={() => { setWatchCredits(true); root.current?.focus(); }} sx={{ color: "#fff" }}>Watch credits</Button>
            ) : (
              <Button data-pbtn data-testid="suggest-close" onClick={() => { setNoSuggest(true); root.current?.focus(); }} sx={{ color: "#fff" }}>Not now</Button>
            )}
          </Box>
        </Box>
      )}

      {/* opened again after dozing off */}
      {showDozed && (
        <Box data-overlay data-testid="doze-card" sx={{ position: "absolute", right: { xs: 16, md: 48 }, bottom: { xs: 140, md: 170 }, width: { xs: 280, md: 360 }, bgcolor: "rgba(20,18,28,0.94)", borderRadius: 3, p: 2, boxShadow: "0 20px 50px rgba(0,0,0,0.6)" }}>
          <Typography sx={{ fontWeight: 800 }}>Did you doze off?</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>You last pressed a button at {dozedName}.</Typography>
          <Box sx={{ display: "flex", gap: 1, mt: 1.5 }}>
            <Button ref={dozeRef} data-pbtn data-testid="doze-back" variant="contained" onClick={undoze}
              sx={{ bgcolor: "#fff", color: "#000", "&:hover": { bgcolor: "#ddd" }, "&:focus-visible": { outline: "3px solid #fff", outlineOffset: 3 } }}>Go back there</Button>
            <Button data-pbtn data-testid="doze-close" onClick={() => { forgetDoze(profile); setDozed(null); root.current?.focus(); }} sx={{ color: "#fff" }}>Not now</Button>
          </Box>
        </Box>
      )}

      {/* sleep timer: paused, the screen dimmed */}
      {sleeping && (
        <Box data-ask data-testid="sleep-screen" sx={{ position: "absolute", inset: 0, zIndex: 5, bgcolor: "rgba(0,0,0,0.94)", display: "grid", placeItems: "center", textAlign: "center", p: 3 }}>
          <Box>
            <BedtimeRounded sx={{ fontSize: 56, color: "#b393ff" }} />
            <Typography variant="h5" sx={{ mt: 1, fontWeight: 800 }}>{sleeping === "end" ? (t.kind === "show" ? "Stopped at the end of the episode" : "Stopped at the end") : "Paused by the sleep timer"}</Typography>
            <Typography color="text.secondary" sx={{ mt: 0.75 }}>{channel ? "Good night." : "Good night. Your place is saved."}</Typography>
            {dozedName && <Typography data-testid="doze-line" color="text.secondary" sx={{ mt: 0.75 }}>Dozed off? You last pressed a button at {dozedName}.</Typography>}
            <Box sx={{ display: "flex", gap: 1.5, justifyContent: "center", mt: 3, flexWrap: "wrap" }}>
              <Button data-pbtn autoFocus data-testid="sleep-resume" variant="contained" onClick={wake} sx={{ bgcolor: "#fff", color: "#000", "&:hover, &:focus-visible": { bgcolor: "#ddd", outline: "3px solid #fff", outlineOffset: 3 } }}>
                {sleeping === "end" && next ? "Play next episode" : sleeping === "end" ? "Close" : "Keep watching"}
              </Button>
              {dozedName && <Button data-pbtn data-testid="doze-back" variant="outlined" onClick={undoze} sx={{ color: "#fff", borderColor: "rgba(255,255,255,0.5)", "&:focus-visible": { outline: "3px solid #fff", outlineOffset: 3 } }}>Go back there</Button>}
              {!(sleeping === "end" && !next) && <Button data-pbtn data-testid="sleep-close" onClick={() => back()} sx={{ color: "#fff", "&:focus-visible": { outline: "2px solid #fff" } }}>Close</Button>}
            </Box>
          </Box>
        </Box>
      )}

      {/* are you still watching? */}
      {asking && next && (
        <Box data-ask data-testid="still-watching" sx={{ position: "absolute", inset: 0, zIndex: 5, bgcolor: "rgba(0,0,0,0.86)", display: "grid", placeItems: "center", textAlign: "center", p: 3 }}>
          <Box sx={{ maxWidth: 640 }}>
            <Typography variant="h4" sx={{ fontWeight: 900, fontSize: { xs: 26, md: 38 }, letterSpacing: "-0.02em" }}>Are you still watching {onAir?.name || t.name}?</Typography>
            <Typography color="text.secondary" sx={{ mt: 1 }}>Next: {nextName}</Typography>
            {dozedName && <Typography data-testid="doze-line" color="text.secondary" sx={{ mt: 0.75 }}>Dozed off? You last pressed a button at {dozedName}.</Typography>}
            <Box sx={{ display: "flex", gap: 1.5, justifyContent: "center", mt: 3, flexWrap: "wrap" }}>
              <Button data-pbtn autoFocus data-testid="still-continue" variant="contained" startIcon={<PlayArrowRounded />}
                onClick={() => { noteInteraction(); forgetDoze(profile); playNext(); }}
                sx={{ bgcolor: "#fff", color: "#000", "&:hover, &:focus-visible": { bgcolor: "#ddd", outline: "3px solid #fff", outlineOffset: 3 } }}>Continue watching</Button>
              {dozedName && <Button data-pbtn data-testid="doze-back" variant="outlined" onClick={undoze} sx={{ color: "#fff", borderColor: "rgba(255,255,255,0.5)", "&:focus-visible": { outline: "3px solid #fff", outlineOffset: 3 } }}>Go back there</Button>}
              <Button data-pbtn data-testid="still-done" onClick={() => back()} sx={{ color: "#fff", "&:focus-visible": { outline: "2px solid #fff" } }}>I'm done</Button>
            </Box>
          </Box>
        </Box>
      )}

      {/* audio & subtitles panel */}
      {panel && (
        <Box data-testid="tracks-panel" onClick={() => setPanel(false)} sx={{ position: "absolute", inset: 0, bgcolor: "rgba(0,0,0,0.55)", display: "flex", justifyContent: "flex-end" }}>
          <Box onClick={(e) => e.stopPropagation()} sx={{ width: { xs: "100%", sm: 420 }, height: "100%", bgcolor: "rgba(20,18,28,0.97)", p: 3, overflowY: "auto",
            display: "grid", gridTemplateColumns: audio.length > 1 && subs.length ? { xs: "1fr", md: "1fr" } : "1fr", alignContent: "start", gap: 3 }}>
            {castOpen && native ? (
              <CastPanel media={native} casting={casting} onClose={() => { setCastOpen(false); setPanel(false); }} />
            ) : partyOpen ? (
              <PartyPanel t={t} v={v} onClose={() => setPartyOpen(false)} />
            ) : finding ? (
              <FindSubtitles t={t} v={v} onBack={() => setFinding(false)} onSaved={(key, label, remaining) => {
                setFinding(false);
                setPickKey(key);
                setToast(`Subtitles added: ${label}${remaining !== undefined && remaining <= 5 ? ` (${remaining} download${remaining === 1 ? "" : "s"} left today)` : ""}`);
              }} />
            ) : (<>
            {audio.length > 1 && (
              <Box>
                <Typography variant="h6" sx={{ mb: 1 }}>Audio</Typography>
                {audio.map((a, i) => (
                  <TrackOption key={a.id} label={a.ok ? a.label : `${a.label} · not supported here`} on={a.on} autoFocus={i === 0} onClick={() => chooseAudio(a.id)} />
                ))}
                {audio.some((a) => a.on && !a.ok) && (
                  <Typography variant="body2" color="warning.main" sx={{ mt: 1, px: 1.5 }} data-testid="audio-unsupported">
                    This device can't decode the current audio track, so it may play without sound. Pick another track.
                  </Typography>
                )}
              </Box>
            )}
            {(subs.length > 0 || osAvailable()) && (
              <Box>
                <Typography variant="h6" sx={{ mb: 1 }}>Subtitles</Typography>
                <TrackOption label="Off" on={!sub} autoFocus={audio.length <= 1} onClick={() => chooseSub(null)} />
                {subs.map((s) => <TrackOption key={s.id} label={s.label} on={sub === s.id} onClick={() => chooseSub(s.id)} />)}
                {osAvailable() && <Box data-testid="find-subs-open"><TrackOption label="Find subtitles online…" on={false} onClick={() => setFinding(true)} /></Box>}
                {sub && (
                  <Box data-testid="sub-timing" sx={{ mt: 1.5 }}>
                    <Typography variant="body2" color="text.secondary" sx={{ px: 0.5, mb: 0.5 }}>
                      Out of sync? Timing: <Box component="span" data-testid="sub-offset" sx={{ color: "text.primary", fontWeight: 700 }}>{offsetLabel(subOff)}</Box>
                    </Typography>
                    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                      <Pill on={false} onClick={() => moveSubs(-OFFSET_STEP)} label="Earlier" />
                      <Pill on={false} onClick={() => moveSubs(OFFSET_STEP)} label="Later" />
                      <Pill on={false} onClick={() => moveSubs(null)} label="Reset" />
                    </Box>
                  </Box>
                )}
              </Box>
            )}
            {subs.length > 0 && (
              <Box data-testid="sub-style">
                <Typography variant="h6" sx={{ mb: 1 }}>Subtitle style</Typography>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mb: 0.5 }}>
                  {(["s", "m", "l", "xl"] as const).map((k) => <Pill key={k} on={style.size === k} onClick={() => setStyle({ size: k })} label={{ s: "Small", m: "Medium", l: "Large", xl: "Extra large" }[k]} />)}
                </Box>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mb: 0.5 }}>
                  {(["box", "shadow", "none"] as const).map((k) => <Pill key={k} on={style.bg === k} onClick={() => setStyle({ bg: k })} label={{ box: "Dark box", shadow: "Shadow", none: "Plain" }[k]} />)}
                </Box>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                  {(["white", "yellow"] as const).map((k) => <Pill key={k} on={style.color === k} onClick={() => setStyle({ color: k })} label={k === "white" ? "White" : "Yellow"} />)}
                </Box>
              </Box>
            )}
            <Box data-testid="speed-options">
              <Typography variant="h6" sx={{ mb: 1 }}>Speed</Typography>
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                {SPEEDS.map((r) => <Pill key={r} on={speed === r} onClick={() => setSpeed(r)} label={r === 1 ? "Normal" : `${r}×`} autoFocus={audio.length <= 1 && !subs.length && !osAvailable() && r === 1} />)}
              </Box>
            </Box>
            {soundOk && (
              <Box data-testid="sound-options">
                <Typography variant="h6" sx={{ mb: 1 }}>Sound</Typography>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                  {SOUNDS.map((o) => <Pill key={o.key} on={sound === o.key} onClick={() => setSound(o.key)} label={o.label} />)}
                </Box>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, px: 0.5 }} data-testid="sound-note">{SOUNDS.find((o) => o.key === sound)!.sub}</Typography>
              </Box>
            )}
            {partiesAvailable() && (!kidNow() || inParty) && (
              <Box data-testid="party-options">
                <Typography variant="h6" sx={{ mb: 1 }}>Watch together</Typography>
                <TrackOption label={inParty ? "Watch party: link, who's in it, leave…" : "Start a watch party…"} on={inParty} onClick={() => setPartyOpen(true)} />
              </Box>
            )}
            <Box data-testid="sleep-options">
              <Typography variant="h6" sx={{ mb: 1 }}>Sleep timer</Typography>
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                <Pill on={sleep.at === null && !sleep.end} onClick={() => setSleep(null)} label="Off" />
                {SLEEP_CHOICES.map((m) => <Pill key={m} on={sleep.mins === m && sleep.at !== null} onClick={() => setSleep(m)} label={sleepLabel(m)} />)}
                <Pill on={sleep.end} onClick={() => setSleep("end")} label={t.kind === "show" ? "End of episode" : "End of movie"} />
              </Box>
            </Box>
            <Box data-testid="intro-options">
              <Typography variant="h6" sx={{ mb: 0.5 }}>{t.kind === "show" ? "Skip intro & credits" : "Skip credits"}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1, px: 0.5 }} data-testid="skip-status">
                {t.kind === "show" && <>Intro: {intro ? `${fmtTime(intro[0])}–${fmtTime(intro[1])} · ${HOW[skips.intro!.by]}` : "not found yet"}.<br /></>}
                Credits: {credits ? `from ${fmtTime(credits[0])} · ${HOW[skips.credits!.by]}` : "not found yet"}.
              </Typography>
              {t.kind === "show" && !isShared(v.file) && (
                <>
                  <TrackOption label={`Intro starts here · ${fmtTime(time)}`} on={markStart !== null} onClick={() => setMarkStart(Math.floor(time))} />
                  <TrackOption label={markStart !== null ? `Intro ends here · ${fmtTime(time)}` : "Intro ends here (mark the start first)"} on={false}
                    onClick={() => { if (markStart !== null && time > markStart + 3) { saveIntro([markStart, Math.ceil(time)]); setMarkStart(null); } }} />
                  {introOf(v) && <TrackOption label="Remove this episode's intro mark" on={false} onClick={() => saveIntro(null)} />}
                </>
              )}
              {!isShared(v.file) && <TrackOption label={`Credits start here · ${fmtTime(time)}`} on={false} onClick={() => dur > time + 5 && saveCredits(Math.round(dur - time))} />}
              {!isShared(v.file) && (v.file.parts[0]?.meta?.md as any)?.oc && <TrackOption label="Remove this video's credits mark" on={false} onClick={() => saveCredits(null)} />}
            </Box>
            </>)}
          </Box>
        </Box>
      )}
    </Box>
  );
}

const NEXT_SECONDS = 10;
const RING = 2 * Math.PI * 19;

/**
 * "Next episode": the episode's picture with a ring that runs down while it counts, its name, and
 * Play now (plus Cancel while counting, or Watch credits over the credits).
 */
function NextCard({ v, name, count, playRef, onPlay, other }: {
  v: Video; name: string; count: number | null; playRef: React.Ref<HTMLButtonElement>; onPlay: () => void;
  other: { label: string; testid: string; run: () => void } | null;
}) {
  const pic = useVideoPicture(v);
  const left = count === null ? 0 : count / NEXT_SECONDS;
  return (
    <Box data-overlay data-testid="next-card"
      sx={{ position: "absolute", right: { xs: 12, md: 48 }, bottom: { xs: 128, md: 168 }, width: { xs: "min(340px, calc(100% - 24px))", md: 440 }, display: "flex", gap: { xs: 1.5, md: 2 }, p: { xs: 1.25, md: 1.5 },
        bgcolor: "rgba(18,16,26,0.92)", backdropFilter: "blur(8px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "16px", boxShadow: "0 20px 50px rgba(0,0,0,0.55)",
        animation: "nextIn var(--go-slow) both", "@keyframes nextIn": { from: { opacity: 0, transform: "translateY(12px)" }, to: { opacity: 1, transform: "none" } },
        "@media (prefers-reduced-motion: reduce)": { animation: "none" } }}>
      <ButtonBase onClick={onPlay} tabIndex={-1} aria-hidden data-testid="next-picture"
        sx={{ position: "relative", width: { xs: 112, md: 160 }, flexShrink: 0, aspectRatio: "16/9", alignSelf: "center", borderRadius: "10px", overflow: "hidden", bgcolor: "#1d1a27",
          "& img": { width: "100%", height: "100%", objectFit: "cover", display: "block" } }}>
        <Img url={pic} name={v.name} bare />
        <Box sx={{ position: "absolute", inset: 0, bgcolor: "rgba(0,0,0,0.35)", display: "grid", placeItems: "center" }}>
          <Box sx={{ position: "relative", width: 44, height: 44, display: "grid", placeItems: "center" }}>
            {count !== null && (
              <Box component="svg" viewBox="0 0 44 44" aria-hidden sx={{ position: "absolute", inset: 0, transform: "rotate(-90deg)" }}>
                <circle cx="22" cy="22" r="19" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="3" />
                <Box component="circle" data-testid="next-ring" cx="22" cy="22" r="19" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"
                  strokeDasharray={RING} strokeDashoffset={RING * (1 - left)} sx={{ transition: "stroke-dashoffset 1s linear", "@media (prefers-reduced-motion: reduce)": { transition: "none" } }} />
              </Box>
            )}
            <PlayArrowRounded sx={{ fontSize: 28, color: "#fff" }} />
          </Box>
        </Box>
      </ButtonBase>
      <Box sx={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", justifyContent: "center" }}>
        <Typography data-testid="next-label" sx={{ fontSize: { xs: 12, md: 13 }, fontWeight: 600, color: "rgba(255,255,255,0.7)", letterSpacing: ".02em" }}>
          {count === null ? "Next episode" : `Next episode in ${count}`}
        </Typography>
        <Typography sx={{ fontWeight: 800, fontSize: { xs: 14, md: 16 }, lineHeight: 1.3, mt: 0.25, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
          {name}
        </Typography>
        <Box sx={{ display: "flex", gap: 1, mt: 1.25, flexWrap: "wrap" }}>
          <Button ref={playRef} data-pbtn data-testid="play-next" variant="contained" size="small" onClick={onPlay} startIcon={<PlayArrowRounded />}
            sx={{ bgcolor: "#fff", color: "#000", fontWeight: 700, px: 1.75, borderRadius: 999, "&:hover": { bgcolor: "#e6e6e6" }, "&:focus-visible": { outline: "3px solid #fff", outlineOffset: 3 } }}>
            Play now
          </Button>
          {other && (
            <Button data-pbtn data-testid={other.testid} size="small" onClick={other.run}
              sx={{ color: "#fff", fontWeight: 600, px: 1.5, borderRadius: 999, "&:hover": { bgcolor: "rgba(255,255,255,0.12)" }, "&:focus-visible": { outline: "2px solid #fff", outlineOffset: 2 } }}>
              {other.label}
            </Button>
          )}
        </Box>
      </Box>
    </Box>
  );
}
