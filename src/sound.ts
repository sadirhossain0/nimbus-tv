/**
 * Night mode (loud scenes quieter, quiet voices louder) and Clear voices (dialogue lifted over music
 * and effects). In browsers and the desktop apps it's Web Audio on the video, attached only once one
 * of them is picked (a video's sound can't be detached again, so Normal then passes it through
 * unchanged). On Android, the app's own audio effects (Android 9 or newer). Remembered on this device.
 */
import { NS } from "@config";
import { create } from "zustand";

export type Sound = "normal" | "night" | "voices";
export const SOUNDS: { key: Sound; label: string; sub: string }[] = [
  { key: "normal", label: "Normal", sub: "As it was mixed" },
  { key: "night", label: "Night mode", sub: "Loud scenes quieter, quiet voices louder" },
  { key: "voices", label: "Clear voices", sub: "Dialogue lifted over music and effects" },
];

const KEY = `${NS}-sound`;
const read = (): Sound => {
  try {
    const v = localStorage.getItem(KEY);
    return v === "night" || v === "voices" ? v : "normal";
  } catch {
    return "normal";
  }
};
export const useSound = create<{ sound: Sound }>(() => ({ sound: read() }));
export function setSound(sound: Sound) {
  try {
    localStorage.setItem(KEY, sound);
  } catch {
    /* storage blocked: this visit only */
  }
  useSound.setState({ sound });
}
/** For the Android app: 0 normal, 1 night, 2 voices. */
export const soundCode = (s: Sound) => (s === "night" ? 1 : s === "voices" ? 2 : 0);

// ---- Web Audio -----------------------------------------------------------------------------

/** One context for every video: once it runs, the next episode (started by itself) can use it too. */
let ctx: AudioContext | null = null;
interface Chain {
  src: MediaElementAudioSourceNode;
  low: BiquadFilterNode;
  voice: BiquadFilterNode;
  comp: DynamicsCompressorNode;
  gain: GainNode;
  limit: WaveShaperNode;
  meter: AnalyserNode;
  off: boolean;
}
const chains = new WeakMap<HTMLMediaElement, Chain>();
let last: Chain | null = null;

/**
 * The browser's compressor adds its own make-up gain, so `gain` only trims: measured on pink noise
 * (quiet part about -41 dB, loud part -13 dB with -1 dB peaks), Night mode lifts the quiet part about
 * 14 dB and leaves the loud part as it was (1 dB quieter, peaks -3 dB); Clear voices lifts it about 7 dB.
 */
const LEVELS: Record<Sound, { low: number; voice: number; threshold: number; ratio: number; knee: number; gain: number }> = {
  normal: { low: 0, voice: 0, threshold: 0, ratio: 1, knee: 0, gain: 1 },
  night: { low: -3, voice: 3, threshold: -38, ratio: 8, knee: 24, gain: 1.3 },
  voices: { low: -6, voice: 7, threshold: -28, ratio: 3, knee: 18, gain: 1 },
};

/** A soft ceiling after everything: unchanged up to 0.8, then rounded off so nothing reaches 1 (clipping). */
let ceiling: Float32Array | null = null;
function softCeiling() {
  if (ceiling) return ceiling;
  const n = 2049;
  ceiling = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    ceiling[i] = a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
  }
  return ceiling;
}

function build(c: AudioContext, el: HTMLMediaElement): Chain {
  const src = c.createMediaElementSource(el);
  const low = c.createBiquadFilter();
  low.type = "lowshelf";
  low.frequency.value = 180;
  const voice = c.createBiquadFilter();
  voice.type = "peaking";
  voice.frequency.value = 2500;
  voice.Q.value = 0.9;
  const comp = c.createDynamicsCompressor();
  comp.attack.value = 0.005;
  comp.release.value = 0.25;
  const gain = c.createGain();
  const limit = c.createWaveShaper();
  const meter = c.createAnalyser();
  meter.fftSize = 2048;
  low.connect(voice).connect(comp).connect(gain).connect(limit);
  return { src, low, voice, comp, gain, limit, meter, off: true };
}

/**
 * Apply a choice to a <video>. False when the browser won't run sound processing yet (no key
 * press or click on the page so far): nothing is attached then, since that would mute the video.
 */
export async function applySound(el: HTMLMediaElement, s: Sound): Promise<boolean> {
  let c = chains.get(el);
  if (!c) {
    if (s === "normal") return true;
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return false;
    ctx ||= new AC();
    if (ctx.state !== "running") await ctx.resume().catch(() => {});
    if (ctx.state !== "running") return false;
    if (!el.isConnected) return true; // the player closed meanwhile
    c = chains.get(el); // attached meanwhile (a second call while this one waited)
    if (!c) {
      try {
        c = build(ctx, el);
      } catch (e) {
        console.warn("Sound processing isn't available for this video", e);
        return true; // nothing more to try: it plays as it is
      }
      chains.set(el, c);
    }
  }
  if (c.off && ctx) {
    c.src.connect(c.low);
    c.limit.connect(ctx.destination);
    c.limit.connect(c.meter);
    c.off = false;
  }
  const p = LEVELS[s];
  c.low.gain.value = p.low;
  c.voice.gain.value = p.voice;
  c.comp.threshold.value = p.threshold;
  c.comp.ratio.value = p.ratio;
  c.comp.knee.value = p.knee;
  c.gain.gain.value = p.gain;
  c.limit.curve = s === "normal" ? null : softCeiling();
  last = c;
  return true;
}

/** The player closed: let go of its video (connected again if the same one is used again). */
export function releaseSound(el: HTMLMediaElement) {
  const c = chains.get(el);
  if (!c || c.off) return;
  c.src.disconnect();
  c.limit.disconnect();
  c.off = true;
  if (last === c) last = null;
}

/** A key press or click: the browser may let a paused sound context run again now. */
export function wakeSound() {
  if (ctx && ctx.state !== "running") ctx.resume().catch(() => {});
}

/** The processed sound right now: RMS and peak (1 = full scale; above it would clip). For tests. */
function soundLevel(): { rms: number; peak: number } | null {
  if (!last || !ctx) return null;
  const buf = new Float32Array(last.meter.fftSize);
  last.meter.getFloatTimeDomainData(buf);
  let sum = 0;
  let peak = 0;
  for (const x of buf) {
    sum += x * x;
    peak = Math.max(peak, Math.abs(x));
  }
  return { rms: Math.sqrt(sum / buf.length), peak };
}
if (typeof navigator !== "undefined" && navigator.webdriver) {
  (window as any).__nimbusSound = { level: () => soundLevel()?.rms ?? null, read: soundLevel, state: () => ctx?.state ?? null, attached: () => !!last && !last.off };
}
