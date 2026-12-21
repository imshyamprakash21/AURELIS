import type { Track } from "./library";
import { BAND_DEFS, spectralProfile, type BandName, type SpectralProfile } from "./spectrum";

import { DISPLAY_MAX, F_MIN, F_MAX, HIGH_BANDS, EXTENDED_COUNT, NATIVE_BAND_COUNT, extended, precisionX, bandEdge, highCount, measurements } from "./measurements";
export interface FftSource {
  readonly kind: "simulated" | "webaudio" | "native";
  readonly sampleRate: number;
  readonly fftSize: number; // bins = fftSize / 2
  /** Native supplies calibrated band dBFS. Other providers supply linear bins. */
  read(out: Float32Array, time: number): void;
  setTrack?(track: Track): void;
}

/** Real-audio adapter: an AnalyserNode reports dBFS per bin; convert to linear magnitude. Not wired in the prototype. */
export class WebAudioFft implements FftSource {
  readonly kind = "webaudio" as const;
  private db: Float32Array<ArrayBuffer>;
  constructor(private node: AnalyserNode) { node.smoothingTimeConstant = 0; this.db = new Float32Array(node.frequencyBinCount); }
  get sampleRate() { return this.node.context.sampleRate; }
  get fftSize() { return this.node.fftSize; }
  read(out: Float32Array) { this.node.getFloatFrequencyData(this.db); for (let i = 0; i < out.length; i++) out[i] = Number.isFinite(this.db[i]) ? Math.pow(10, this.db[i] / 20) : 0; }
}

// ── Simulated provider ────────────────────────────────────────────────────────────────────────────
// NOT a measurement. A deterministic synthetic signal model (harmonic chords, bass line, kick, snare,
// hats, melody, noise floor) rendered directly into FFT bins so the analyser has realistic content.
// Same track + same position → same spectrum.

const hashStr = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const h2 = (a: number, b: number) => { let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return (h >>> 0) / 4294967296; };
const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
const PROGRESSIONS = [[0, 5, 3, 4], [0, 3, 4, 3], [0, 4, 5, 3], [5, 3, 0, 4]];

export class SimulatedFft implements FftSource {
  readonly kind = "simulated" as const;
  readonly sampleRate = 48000;
  readonly fftSize = 8192;
  private readonly res = this.sampleRate / this.fftSize;
  private readonly bins = this.fftSize / 2;
  private readonly floorShape = new Float32Array(this.bins);
  private readonly snareShape = new Float32Array(this.bins);
  private readonly hatShape = new Float32Array(this.bins);
  private readonly airShape = new Float32Array(this.bins);
  private track: Track | null = null; private seed = 0; private sp: SpectralProfile = { low: .5, body: .5, air: .5, transient: .5, breadth: .5 };
  private scale = MINOR; private prog = PROGRESSIONS[0]; private rootM = 33;

  constructor() {
    for (let i = 1; i < this.bins; i++) {
      const f = i * this.res, tilt = Math.min(1, Math.pow(6000 / f, 1.15)); // natural high-frequency roll-off
      this.floorShape[i] = .0025 * Math.min(4, Math.pow(f / 1000, -.5)) * (f < 30 ? f / 30 : 1);
      this.snareShape[i] = .03 * Math.exp(-Math.pow(Math.log2(f / 1800), 2) / (2 * 1.3 * 1.3)) + .05 * Math.exp(-Math.pow((f - 190) / 25, 2));
      this.hatShape[i] = .034 * tilt / (1 + Math.pow(7000 / f, 4)) * (f > 16000 ? Math.exp(-(f - 16000) / 2500) : 1);
      this.airShape[i] = .0034 * tilt / (1 + Math.pow(3500 / f, 3)) * (f > 15000 ? Math.exp(-(f - 15000) / 3000) : 1);
    }
  }
  setTrack(t: Track) {
    this.track = t; this.seed = hashStr(t.id); this.sp = spectralProfile(t);
    this.scale = t.profile.warmth > .5 ? MAJOR : MINOR; this.prog = PROGRESSIONS[this.seed % PROGRESSIONS.length];
    this.rootM = 28 + (this.seed % 12); // E1 … D#2
  }
  /** Add a spectral line (windowed main lobe) at frequency hz. */
  private line(out: Float32Array, hz: number, amp: number) {
    const c = hz / this.res; if (c >= this.bins - 4 || amp < 1e-5) return;
    for (let k = Math.max(1, Math.floor(c) - 3), e = Math.ceil(c) + 3; k <= e; k++) out[k] += amp * Math.exp(-((k - c) * (k - c)) / 1.3);
  }
  private harmonic(out: Float32Array, hz: number, amp: number, count: number, roll: number) {
    for (let k = 1; k <= count; k++) this.line(out, hz * k, amp * Math.pow(k, -roll));
  }
  read(out: Float32Array, time: number) {
    out.fill(0); const t = this.track; if (!t) return;
    const sp = this.sp, p = t.profile, sc = this.scale, seed = this.seed;
    const beatLen = 60 / t.bpm, beat = time / beatLen, beatIdx = Math.floor(beat), phSec = (beat - beatIdx) * beatLen;
    const bar = Math.floor(beatIdx / 4), inBar = beatIdx % 4, step = Math.floor(beat * 2), stepSec = (beat * 2 - step) * beatLen / 2;
    const section = .55 + .45 * Math.sin(time / 23 + seed % 100) * Math.sin(time / 9.7 + (seed % 37) * .3);
    const level = Math.min(1, .25 + time / 4) * (.5 + p.energy * .5) * (.62 + section * .38);
    const semis = (deg: number) => sc[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);
    const chord = this.prog[bar % 4];
    const transientAmt = Math.max(0, (sp.transient - .35) * 1.6 + (t.tags.includes("electronic") ? .3 : 0));

    // broadband components, pseudo-noise per bin per 20 ms hop (deterministic)
    const hop = Math.floor(time / .02);
    const snEnv = inBar % 2 === 1 ? Math.exp(-phSec / .12) * p.density * sp.transient * 1.4 : 0;
    const hatEnv = Math.exp(-stepSec / .045) * sp.air * transientAmt * (step % 2 ? .7 : 1);
    const melody = h2(seed, step) < .55; // an eighth-note melody event happens on this step
    const barSec = time - bar * 4 * beatLen, cymEnv = bar % 2 === 0 ? Math.exp(-barSec / 1.1) * (.25 + sp.breadth * .5) * (.4 + sp.air) : 0; // swell every other bar
    const attackEnv = melody ? Math.exp(-stepSec / .03) * .35 * (.4 + sp.air) : 0; // note onsets carry broadband attack energy
    const airAmt = (sp.air * .35 + sp.breadth * .3) * (.55 + .45 * section);
    for (let i = 1; i < this.bins; i++) {
      const n = .35 + 1.3 * h2(i, hop);
      out[i] = (this.floorShape[i] + this.airShape[i] * airAmt + this.snareShape[i] * snEnv + this.hatShape[i] * (hatEnv + cymEnv + attackEnv)) * n;
    }
    // kick: pitch-swept low thump
    if (transientAmt > 0) {
      const env = Math.exp(-phSec / .11) * transientAmt * .38, fk = 48 + 80 * Math.exp(-phSec / .03);
      for (let i = 1, e = Math.ceil(260 / this.res); i < e; i++) { const f = i * this.res; out[i] += env * Math.exp(-((f - fk) * (f - fk)) / (2 * 14 * 14)); }
    }
    // bass line: chord root, retriggered each beat
    let bassM = this.rootM + semis(chord); if (midiHz(bassM) > 100) bassM -= 12;
    this.harmonic(out, midiHz(bassM), .2 * (.4 + sp.low) * (.55 + .45 * Math.exp(-phSec / .35)), 7, 1.6);
    // sustained chord (triad), gentle accents on the beat
    const padA = .036 * (.6 + sp.body) * (1 + sp.transient * .6 * Math.exp(-phSec / .3)), roll = 1.25 - sp.air * .5;
    for (let j = 0; j < 3; j++) {
      const breathe = .85 + .15 * Math.sin(time * (.9 + j * .37) + (seed % 50) * j);
      this.harmonic(out, midiHz(this.rootM + 24 + semis(chord + j * 2)), padA * breathe, 16, roll);
    }
    // melody: deterministic eighth-note line over the chord
    if (melody) {
      const deg = chord + Math.floor(h2(seed + 7, step) * 7);
      this.harmonic(out, midiHz(this.rootM + 36 + semis(deg)), .06 * (.5 + sp.body) * Math.exp(-stepSec / .25), 10, 1.3 + (1 - sp.air) * .6);
    }
    for (let i = 0, g = level * 1.35; i < this.bins; i++) out[i] *= g;
  }
}

// ── Bar analyser ──────────────────────────────────────────────────────────────────────────────────
const native = import.meta.env.MODE === "native";
export const DB_FLOOR = native ? -72 : -60, DB_CEIL = 0;
export const OCTAVES = Math.log2(F_MAX / F_MIN);

// Allow one empty column for each unavailable high band, beyond the measured bars.
export const axisColumns = () => extended ? EXTENDED_COUNT + HIGH_BANDS.length - highCount : NATIVE_BAND_COUNT;
export function xOf(hz: number) {
  if (!extended) return native ? precisionX(hz) : Math.log(hz / F_MIN) / Math.log(DISPLAY_MAX / F_MIN);
  const logCount = EXTENDED_COUNT - highCount;
  const logMax = highCount ? HIGH_BANDS[0].low : F_MAX;
  if (hz <= logMax) return Math.log(hz / F_MIN) / Math.log(logMax / F_MIN) * logCount / axisColumns();
  if (hz >= DISPLAY_MAX) return 1;
  if (hz >= F_MAX) return EXTENDED_COUNT / axisColumns();
  for (let i = logCount; i < EXTENDED_COUNT; i++) {
    const lo = bandEdge(i, EXTENDED_COUNT), hi = bandEdge(i + 1, EXTENDED_COUNT);
    if (hz <= hi) return (i + (hz - lo) / (hi - lo)) / axisColumns();
  }
  return 1;
}

/** Ballistics, in seconds. Adjust here. */
export const TUNING = {
  attack: .035, release: .19,            // bar time constants
  peakHold: .75, peakGravity: 38,        // hold time (s), fall acceleration (dB/s²)
  reducedAttack: .14, reducedRelease: .5, reducedPeakGravity: 12,
};

export class BarAnalyser {
  floor: number = DB_FLOOR;
  count = 0; sampleRate = 0; fftSize = 0;
  lo = new Float64Array(0); hi = new Float64Array(0);
  level = new Float32Array(0); peak = new Float32Array(0); // dB
  private kLo = new Int32Array(0); private kHi = new Int32Array(0); private kc = new Float32Array(0);
  private hold = new Float32Array(0); private vel = new Float32Array(0);
  configure(count: number, sampleRate: number, fftSize: number) {
    if (count === this.count && sampleRate === this.sampleRate && fftSize === this.fftSize) return;
    const prev = this.level, prevPeak = this.peak, prevN = this.count;
    this.count = count; this.sampleRate = sampleRate; this.fftSize = fftSize;
    const res = sampleRate / fftSize, bins = fftSize / 2;
    this.lo = new Float64Array(count); this.hi = new Float64Array(count); this.kLo = new Int32Array(count); this.kHi = new Int32Array(count); this.kc = new Float32Array(count);
    this.level = new Float32Array(count).fill(this.floor); this.peak = new Float32Array(count).fill(this.floor); this.hold = new Float32Array(count); this.vel = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const lo = bandEdge(i, count), hi = bandEdge(i + 1, count);
      this.lo[i] = lo; this.hi[i] = hi; this.kc[i] = Math.sqrt(lo * hi) / res;
      this.kLo[i] = Math.max(1, Math.ceil(lo / res)); this.kHi[i] = Math.min(bins - 1, Math.ceil(hi / res) - 1);
      if (!native && prevN) { const j = Math.min(prevN - 1, Math.floor((i / count) * prevN)); this.level[i] = prev[j]; this.peak[i] = prevPeak[j]; }
    }
  }
  /** Drop all levels and peaks to the floor (new source / new track). */
  reset() { this.level.fill(this.floor); this.peak.fill(this.floor); this.hold.fill(0); this.vel.fill(0); }
  /** Aggregate bins → dB → ballistics. Returns true when everything rests at the floor. */
  update(mags: Float32Array, dt: number, now: number, reduced: boolean, peaks: boolean) {
    const T = TUNING, ka = 1 - Math.exp(-dt / (reduced ? T.reducedAttack : T.attack)), kr = 1 - Math.exp(-dt / (reduced ? T.reducedRelease : T.release));
    const g = reduced ? T.reducedPeakGravity : T.peakGravity; let settled = true;
    for (let i = 0; i < this.count; i++) {
      let m = 0;
      if (native && !Number.isFinite(mags[i])) {
        this.level[i] = this.peak[i] = this.floor;
        this.hold[i] = this.vel[i] = 0;
        continue;
      }
      if (native) m = mags[i];
      else if (this.kHi[i] >= this.kLo[i]) { for (let k = this.kLo[i]; k <= this.kHi[i]; k++) if (mags[k] > m) m = mags[k]; }
      else { const c = this.kc[i], a = Math.floor(c), f = c - a; m = (mags[a] ?? 0) * (1 - f) + (mags[a + 1] ?? 0) * f; } // bar narrower than a bin
      const db = native ? Math.max(this.floor, Math.min(DB_CEIL, m)) : m > 1e-7 ? Math.min(DB_CEIL, Math.max(this.floor, 20 * Math.log10(m))) : this.floor;
      const v = this.level[i] = this.level[i] + (db - this.level[i]) * (db > this.level[i] ? ka : kr);
      if (v - this.floor > .05) settled = false;
      if (!peaks) { this.peak[i] = v; continue; }
      const top = native ? Math.max(v, Math.min(0, measurements.peaks[(extended ? NATIVE_BAND_COUNT : 0) + i])) : v;
      if (top >= this.peak[i]) { this.peak[i] = top; this.hold[i] = now + T.peakHold; this.vel[i] = 0; }
      else if (now > this.hold[i]) { this.vel[i] += g * dt; this.peak[i] = Math.max(v, this.peak[i] - this.vel[i] * dt); }
      if (this.peak[i] - this.floor > .05) settled = false;
    }
    return settled;
  }
}

export const BAND_LABEL: Record<BandName, string> = { subBass: "Sub Bass", bass: "Bass", lowMid: "Low Mid", mid: "Mid", upperMid: "Upper Mid", presence: "Presence", brilliance: "Brilliance" };
/** Explanatory acoustic regions for the analyser readout (not a replacement for the individual bands). */
export const BAND_REGION: Record<BandName, string> = { subBass: "Sub-bass", bass: "Bass", lowMid: "Low mids", mid: "Mids", upperMid: "Upper mids", presence: "Presence", brilliance: "Brilliance" };
export const bandAt = (hz: number) => BAND_DEFS.find(([, lo, hi]) => hz >= lo && hz < hi) ?? BAND_DEFS[BAND_DEFS.length - 1];
