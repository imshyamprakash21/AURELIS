import {paintClock,observeFrame,visuals,watchPower} from "./quality"
import type { Track } from "./library";
import { measurements, NATIVE_BAND_COUNT, PlaybackClock, setOutputRate } from "./measurements";
import { SpectrumProcessor, spectralProfile, type SpectralProfile } from "./spectrum";
import { SimulatedFft, type FftSource } from "./analyser-engine";

/** One frame of audio analysis. A real Web Audio AnalyserNode / native FFT fills exactly this shape. */
export type AnalysisFrame = {
  spectrum: Float32Array; // 0..1 per band from F_MIN to F_MAX
  rms: number; bass: number; mid: number; high: number; // 0..1
  onset: number; // 0..1 transient / beat intensity, decays quickly
  bpm: number | null; loudnessLufs: number | null; dynamicRange: number | null;
};
/** Anything that can describe what is being heard right now. */
export interface AnalysisSource {
  readonly kind: "simulated" | "webaudio" | "native";
  sample(out: AnalysisFrame, time: number, playing: boolean, dt: number): void;
}
/** Output pipeline as reported by the audio engine. `null` = not reported / not verified; never display a guess. */
export type OutputState = { engine: "simulated" | "native"; device: string | null; channels?: number | null; sampleRate: number | null; mode: "Exclusive" | "Shared" | null; bitPerfect: boolean | null; dsp: string[]; volume: number };

const native = import.meta.env.MODE === "native";
export const BANDS = native ? NATIVE_BAND_COUNT : 56;
export const createFrame = (): AnalysisFrame => ({ spectrum: new Float32Array(BANDS), rms: 0, bass: 0, mid: 0, high: 0, onset: 0, bpm: null, loudnessLufs: null, dynamicRange: null });

const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; };

/** Deterministic stand-in: same track + same position → same picture. Swap for a WebAudio source without touching consumers. */
export class SimulatedAnalysis implements AnalysisSource {
  readonly kind = "simulated" as const;
  private seed = 0; private track: Track | null = null; private env = new Float32Array(BANDS); private sp: SpectralProfile = { low: .5, body: .5, air: .5, transient: .5, breadth: .5 };
  setTrack(track: Track) { this.track = track; this.seed = hash(track.id) * 100; this.sp = spectralProfile(track); }
  sample(out: AnalysisFrame, time: number, playing: boolean, dt: number) {
    const t = this.track; if (!t) return;
    const beatLen = 60 / t.bpm, phase = (time % beatLen) / beatLen, bar = Math.floor(time / beatLen) % 4;
    const section = .55 + .45 * Math.sin(time / 23 + this.seed) * Math.sin(time / 9.7 + this.seed * .3); // verses / swells
    const intro = Math.min(1, time / 6), level = playing ? intro * (.45 + t.profile.energy * .75) * (.6 + section * .4) : 0;
    const kick = Math.exp(-phase * 7) * (bar === 0 ? 1 : .72), snare = bar % 2 ? Math.exp(-Math.abs(phase - .5) * 14) * t.profile.density : 0;
    const attack = 1 - Math.exp(-dt * 26), release = 1 - Math.exp(-dt * (4 + t.profile.motion * 5));
    let bass = 0, mid = 0, high = 0;
    for (let i = 0; i < BANDS; i++) {
      const f = i / (BANDS - 1); // log frequency position
      const tilt = Math.pow(1 - f, 1.4) * .75 + .18;
      const wob = .5 + .5 * Math.sin(time * (1.3 + f * 4.1) + i * 1.7 + this.seed) * Math.sin(time * .61 + i * .37);
      const drum = f < .2 ? kick * (1 - f * 3) : f > .55 ? snare * (f - .3) : 0;
      const harm = Math.exp(-Math.pow((f - (.32 + .1 * Math.sin(time / 5 + this.seed))) * 7, 2)) * .5 * t.profile.warmth;
      const sp = this.sp, shape = f < .2 ? sp.low : f < .6 ? sp.body : sp.air; // track fingerprint shapes the spectrum, deterministically
      const target = Math.min(1, level * ((tilt * (.55 + wob * .45 * sp.breadth * 1.4) + harm) * (.55 + shape * .9) + drum * .6 * (.5 + sp.transient)));
      this.env[i] += (target - this.env[i]) * (target > this.env[i] ? attack : release);
      out.spectrum[i] = this.env[i];
      if (f < .18) bass += this.env[i]; else if (f < .6) mid += this.env[i]; else high += this.env[i];
    }
    out.bass = bass / (BANDS * .18); out.mid = mid / (BANDS * .42); out.high = high / (BANDS * .4);
    out.rms = Math.min(1, out.bass * .5 + out.mid * .35 + out.high * .15);
    out.onset = playing ? Math.max(out.onset * Math.exp(-dt * 9), kick > .85 ? level * (bar === 0 ? 1 : .6) : 0) : out.onset * Math.exp(-dt * 9);
    out.bpm = t.bpm; out.loudnessLufs = -(16 - t.profile.energy * 7); out.dynamicRange = Math.round(14 - t.profile.density * 6);
  }
}

/** Abstract music mood. Today: track metadata + simulated analysis. Later: a classifier on real features. Never visual stereotypes. */
export type MoodState = { calm: number; energetic: number; dark: number; bright: number; melancholic: number; aggressive: number; dreamy: number; atmospheric: number; arousal: number; valence: number };
/** What the visuals are allowed to do, derived from mood + live analysis. Every renderer reads only this. */
export type ResponseState = { speed: number; spectrum: number; brightness: number; particles: number; lyric: number; orbit: number; glow: number };
const clamp = (v: number) => Math.max(0, Math.min(1, v));
export function moodFor(t: Track, f: AnalysisFrame): MoodState {
  const e = t.profile.energy * .7 + f.rms * .3, w = t.profile.warmth, d = t.profile.density, m = t.profile.motion;
  return { calm: clamp(1 - e - m * .3), energetic: clamp(e * 1.1 + f.onset * .2), dark: clamp(1 - w - .1), bright: clamp(w * .8 + f.high * .4), melancholic: clamp((1 - e) * (1 - w) * 1.6), aggressive: clamp((e - .55) * 2 * d), dreamy: clamp((1 - d) * (1 - m) * 1.4), atmospheric: clamp((1 - d) * .8 + (1 - e) * .3), arousal: clamp(e), valence: clamp(w * .7 + e * .3) };
}
export function responseFor(mood: MoodState, f: AnalysisFrame): ResponseState {
  return { speed: .6 + mood.arousal * .8, spectrum: .45 + mood.energetic * .45 + f.rms * .2, brightness: .55 + mood.bright * .35 - mood.dark * .15, particles: .3 + mood.atmospheric * .4 + mood.energetic * .3, lyric: .35 + mood.arousal * .5 - mood.dreamy * .15, orbit: .7 + mood.arousal * .6, glow: .5 + mood.valence * .3 + f.bass * .4 };
}

/** Palette extraction from real artwork (embedded cover / folder.jpg). Coarse histogram, no dependencies. */
export function extractPalette(src: CanvasImageSource): { light: string; mid: string; deep: string } {
  const c = document.createElement("canvas"); c.width = c.height = 24; const x = c.getContext("2d")!; x.drawImage(src, 0, 0, 24, 24);
  const px = x.getImageData(0, 0, 24, 24).data, buckets = new Map<number, { n: number; r: number; g: number; b: number; l: number }>();
  for (let i = 0; i < px.length; i += 4) { const r = px[i], g = px[i + 1], b = px[i + 2], key = (r >> 5) << 6 | (g >> 5) << 3 | b >> 5, l = (r * .3 + g * .59 + b * .11) / 255; const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0, l: 0 }; e.n++; e.r += r; e.g += g; e.b += b; e.l += l; buckets.set(key, e); }
  const list = [...buckets.values()].map((e) => ({ n: e.n, rgb: [e.r / e.n, e.g / e.n, e.b / e.n], l: e.l / e.n })).sort((a, b) => b.n - a.n).slice(0, 8);
  const hex = (c: number[]) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const byL = [...list].sort((a, b) => b.l - a.l);
  return { light: hex(byL[0].rgb), mid: hex(list[0].rgb), deep: hex(byL[byL.length - 1].rgb.map((v) => v * .6)) };
}

/** Playback clock: the UI renders time from here every frame instead of from React state. */
export const playback = new PlaybackClock(native ? .35 : Infinity);

function mixHex(a: number[], b: number[], k: number) {
  for (let i=0;i<3;i++) a[i] += (b[i]-a[i])*k;
  return a;
}
const hexRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const rgba = (c: number[], a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

/** Shared environment: one analysis + palette ticker for the whole app; renderers read it in their own rAF. */
export const environment = {
  source: (native ? { kind: "native", sample() {} } : new SimulatedAnalysis()) as AnalysisSource & { setTrack?: (t: Track) => void },
  frame: createFrame(),
  fft: (native ? { kind: "native", get sampleRate() { return outputRate; }, fftSize: 1024,
    read(out: Float32Array) { const offset = out.length === NATIVE_BAND_COUNT ? 0 : NATIVE_BAND_COUNT;
      for (let i = 0; i < out.length; ++i) out[i] = measurements.current[offset + i]; } } : new SimulatedFft()) as FftSource,
  light: [233, 195, 160], mid: [168, 114, 106], deep: [42, 28, 39],
  target: { light: [233, 195, 160], mid: [168, 114, 106], deep: [42, 28, 39] },
  reduced: false, track: null as Track | null,
  spectrum: new SpectrumProcessor(), // SpectrumState + UniverseVisualResponse, updated in this ticker
  mood: null as MoodState | null,
  response: { speed: 1, spectrum: .6, brightness: .7, particles: .5, lyric: .5, orbit: 1, glow: .6 } as ResponseState,
  setTrack(t: Track) { this.track = t; this.source.setTrack?.(t); this.fft.setTrack?.(t); this.target = { light: hexRgb(t.palette.light), mid: hexRgb(t.palette.mid), deep: hexRgb(t.palette.deep) }; },
};

let outputRate = 0;
export function nativeRate(rate: number) {
  outputRate = rate;
  setOutputRate(rate);
}

// The visual response consumes display heights. Inspection always reads raw dBFS.
export function nativeFrame(levels?: number[], features?: number[]) {
  const f = environment.frame;
  if (levels && features?.length === 5) measurements.accept(levels);
  else measurements.clear();
  for (let i = 0; i < f.spectrum.length; ++i) {
    const db = measurements.current[i];
    f.spectrum[i] = Number.isFinite(db) ? Math.min(1, Math.max(0, 1 + db / 72)) : 0;
  }
  f.bass = features?.[0] ?? 0;
  f.mid = features?.[1] ?? 0;
  f.high = features?.[2] ?? 0;
  f.rms = features?.[3] ?? 0;
  f.onset = features?.[4] ?? 0;
  environment.response.glow = .5 + Math.min(1, f.bass) * .4;
}

let last = performance.now(), started = false;
export function startEnvironment(root: () => HTMLElement | null) {
  if (started) return; started = true;
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)"); environment.reduced = mq.matches; mq.addEventListener("change", () => { environment.reduced = mq.matches; });
  const paint = paintClock();
  let lastEnergy = "", lastBass = "";
  const palette = ["", "", ""];
  const names = ["--env-light", "--env-mid", "--env-deep"];
  if (native) watchPower()
  const tick = (now: number) => {
    if(native) {
      observeFrame(now,document.hidden)
      environment.reduced=mq.matches || visuals.calm
      if (document.hidden || !paint(now, visuals.economy || environment.reduced ? 30 : 60)) {
        requestAnimationFrame(tick)
        return
      }
    }
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    environment.source.sample(environment.frame, playback.now(), playback.playing, dt);
    environment.spectrum.update(environment.frame, dt, environment.reduced);
    const k = 1 - Math.exp(-dt * .9); // ~3s palette crossfade
    environment.light = mixHex(environment.light, environment.target.light, k); environment.mid = mixHex(environment.mid, environment.target.mid, k); environment.deep = mixHex(environment.deep, environment.target.deep, k);
    if (!native && environment.track) { const m = moodFor(environment.track, environment.frame), r = responseFor(m, environment.frame), q = 1 - Math.exp(-dt * 2); environment.mood = m; (Object.keys(r) as (keyof ResponseState)[]).forEach((key) => { environment.response[key] += (r[key] - environment.response[key]) * q; }); }
    const el = root(), f = environment.frame, calm = environment.reduced ? .25 : 1;
    if (el) { // a handful of custom properties on one element — CSS does the rest
      if (native && el.hasAttribute("data-calm") !== environment.reduced)
        el.toggleAttribute("data-calm", environment.reduced);
      // Only palette, RMS and bass are inherited CSS properties. The other
      // features go directly to the canvas, lyric and shader renderers.
      for (let i = 0; i < names.length; i++) {
        const c = i === 0 ? environment.light : i === 1 ? environment.mid : environment.deep;
        const color = rgba(c, 1);
        if (palette[i] !== color) el.style.setProperty(names[i], palette[i] = color);
      }
      const energy = (f.rms * calm).toFixed(3), bass = (f.bass * calm).toFixed(3);
      if (energy !== lastEnergy) el.style.setProperty("--energy", lastEnergy = energy);
      if (bass !== lastBass) el.style.setProperty("--bass", lastBass = bass);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
