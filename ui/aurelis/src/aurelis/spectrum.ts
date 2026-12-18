import type { AnalysisFrame } from "./audio";
import type { Track } from "./library";

/**
 * Phase 2 spectral layer.
 *   AnalysisSource (simulated today, Web Audio FFT later)
 *     → AnalysisFrame.spectrum (log-spaced 20 Hz–20 kHz bins)
 *     → SpectrumState (seven named bands, smoothed in two tempi)
 *     → UniverseVisualResponse (what the Universe may do)
 * Visual code reads only the response. Nothing visual touches raw bins.
 */
export const BAND_DEFS = [
  ["subBass", 20, 60], ["bass", 60, 250], ["lowMid", 250, 500], ["mid", 500, 2000],
  ["upperMid", 2000, 4000], ["presence", 4000, 6000], ["brilliance", 6000, 20000],
] as const;
export type BandName = (typeof BAND_DEFS)[number][0];
export type Bands = Record<BandName, number>;
export interface SpectrumState extends Bands { energy: number; dominantBand: BandName }

/** Per-track spectral character. Today derived from metadata; later measured from the file. */
export interface SpectralProfile { low: number; body: number; air: number; transient: number; breadth: number }

/** What the Universe is allowed to express. All 0..1, restrained by design. */
export interface UniverseVisualResponse {
  pressure: number;      // sub/bass → environmental pressure, center atmosphere (slow)
  body: number;          // low-mid/mid → orbital presence, central illumination (slow)
  illumination: number;  // combined, for the central light (slow)
  highlight: number;     // upper-mid/presence → fine planetary highlights (medium)
  sparkle: number;       // brilliance → distant-star detail (fast, tiny)
}

const NAMES = BAND_DEFS.map((b) => b[0]);
const zero = (): Bands => Object.fromEntries(NAMES.map((n) => [n, 0])) as Bands;
export const createSpectrum = (): SpectrumState => ({ ...zero(), energy: 0, dominantBand: "mid" });
export const createResponse = (): UniverseVisualResponse => ({ pressure: 0, body: 0, illumination: 0, highlight: 0, sparkle: 0 });

/** Bin index for a frequency in a log-spaced 20 Hz–20 kHz spectrum of n bins. */
const native = import.meta.env.MODE === "native";
export let F_MIN = native ? 30 : 20, F_MAX = native ? 16000 : 20000;
export function setOutputRate(rate: number) {
  F_MAX = rate ? Math.min(16000, rate * .475) : 16000;
  F_MIN = Math.max(1, Math.min(30, F_MAX / 2));
}
const binOf = (hz: number, n: number) => Math.min(n - 1, Math.round((Math.log(hz / F_MIN) / Math.log(F_MAX / F_MIN)) * (n - 1)));

/** Band aggregation + normalization: mean energy of each band's bins, scaled by a per-band reference level. */
const REFERENCE: Bands = { subBass: .7, bass: .65, lowMid: .55, mid: .45, upperMid: .35, presence: .3, brilliance: .25 };
export function aggregate(spectrum: Float32Array, out: Bands) {
  const n = spectrum.length;
  for (const [name, lo, hi] of BAND_DEFS) {
    const a = Math.max(0, binOf(lo, n)), b = Math.max(a, Math.min(n - 1, binOf(hi, n) - (hi < 20000 ? 1 : 0)));
    let sum = 0; for (let i = a; i <= b; i++) sum += spectrum[i];
    out[name] = Math.min(1, sum / (b - a + 1) / REFERENCE[name]);
  }
  return out;
}

/** Attack/decay follower. Large elements use slow rates; details use faster ones. */
const follow = (cur: number, target: number, dt: number, attack: number, decay: number) => cur + (target - cur) * (1 - Math.exp(-dt * (target > cur ? attack : decay)));

export class SpectrumProcessor {
  readonly raw = zero();
  readonly slow = createSpectrum();   // environment tempo
  readonly fast = createSpectrum();   // detail tempo
  readonly response = createResponse();
  update(frame: AnalysisFrame, dt: number, reduced: boolean) {
    aggregate(frame.spectrum, this.raw);
    let best: BandName = "mid", bestV = -1, eS = 0, eF = 0;
    for (const n of NAMES) {
      this.slow[n] = follow(this.slow[n], this.raw[n], dt, 1.6, .7);
      this.fast[n] = follow(this.fast[n], this.raw[n], dt, 7, 2.6);
      eS += this.slow[n]; eF += this.fast[n];
      if (this.slow[n] > bestV) { bestV = this.slow[n]; best = n; }
    }
    this.slow.energy = eS / NAMES.length; this.fast.energy = eF / NAMES.length; this.slow.dominantBand = this.fast.dominantBand = best;
    const s = this.slow, f = this.fast, amp = reduced ? .2 : 1, r = this.response;
    // Mapping: deliberately small, deliberately slow for anything large.
    r.pressure = follow(r.pressure, (s.subBass * .6 + s.bass * .4) * amp, dt, 1.2, .6);
    r.body = follow(r.body, (s.lowMid * .45 + s.mid * .55) * amp, dt, 1, .5);
    r.illumination = follow(r.illumination, (r.pressure * .55 + r.body * .45), dt, 1.4, .7);
    r.highlight = follow(r.highlight, (f.upperMid * .55 + f.presence * .45) * amp, dt, reduced ? 1 : 3.5, reduced ? .6 : 1.8);
    r.sparkle = follow(r.sparkle, f.brilliance * amp, dt, reduced ? 1 : 5, reduced ? .6 : 2.4);
    return r;
  }
}

/** Track identity → spectral fingerprint (no genre classifier; just metadata cues, replaceable by measurement). */
export function spectralProfile(t: Track): SpectralProfile {
  const tag = (s: string) => t.tags.includes(s);
  const low = Math.min(1, .35 + t.profile.energy * .45 + (tag("electronic") ? .2 : 0) - (tag("modern classical") ? .15 : 0));
  const air = Math.min(1, .35 + (1 - t.profile.density) * .3 + (tag("ambient") || tag("intimate") || tag("spacious") ? .2 : 0));
  const body = Math.min(1, .4 + t.profile.warmth * .35 + (tag("jazz") ? .15 : 0));
  return { low, body, air, transient: .3 + t.profile.motion * .6, breadth: .4 + t.profile.density * .5 };
}
