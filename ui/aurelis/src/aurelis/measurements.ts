// Wire order and edges match aurelis-core/audio/spectrum.rs. Both projections
// come from the same output samples. Keep the 120 legacy log edges intact.
export const UPPER = [20000,21000,22000,23000] as const
export const LOG_COUNT = 120
export const NATIVE_BAND_COUNT = LOG_COUNT + UPPER.length - 1, EXTENDED_COUNT = 40
const TOTAL = NATIVE_BAND_COUNT + EXTENDED_COUNT
export const HIGH_BANDS = [
  { low: 18000, label: 20000 },
  { low: 21500, label: 23000 },
  { low: 24000, label: 25000 },
]
export let extended = false, highCount = 0, DISPLAY_MAX: number = import.meta.env?.MODE === "native" ? UPPER[UPPER.length-1] : UPPER[0], F_MIN = 20, F_MAX = DISPLAY_MAX
let outputRate = 0

export function setExtended(value: boolean) {
  extended = value
  setOutputRate(outputRate)
}

export function setOutputRate(rate: number) {
  outputRate = rate
  F_MIN = extended ? 30 : 20
  DISPLAY_MAX = extended ? 25000 : UPPER[UPPER.length-1]
  F_MAX = extended && rate > 0 ? Math.min(DISPLAY_MAX, rate / 2) : DISPLAY_MAX
  highCount = 0
  if (extended) for (const band of HIGH_BANDS) if (band.label <= F_MAX) highCount++
}

export function bandEdge(index: number, count: number) {
  if (!extended && count===NATIVE_BAND_COUNT) return index>=LOG_COUNT ? UPPER[index-LOG_COUNT] : 20*Math.pow(1000,index/LOG_COUNT)
  const logCount = count - highCount
  if (index === count) return F_MAX
  if (index >= logCount) return HIGH_BANDS[index - logCount].low
  const logMax = highCount ? HIGH_BANDS[0].low : F_MAX
  return F_MIN * Math.pow(logMax / F_MIN, index / logCount)
}

export function precisionX(hz:number) {
  if (hz<=UPPER[0]) return LOG_COUNT * Math.log(hz/20) / Math.log(1000) / NATIVE_BAND_COUNT
  for(let i=1;i<UPPER.length;i++) if(hz<=UPPER[i]) return (LOG_COUNT+i-1+(hz-UPPER[i-1])/(UPPER[i]-UPPER[i-1]))/NATIVE_BAND_COUNT
  return 1
}

export function resolution(lo: number, hi: number, rate: number) {
  if (rate <= 0 || hi > rate / 2 || hi <= lo) return
  for (let stage = 0; stage <= 10; stage++) {
    const fs = rate / 2 ** stage
    if (hi > fs / 2) return
    const spacing = fs / 1024
    if (hi - lo >= 2.5 * spacing) return { spacing, windowMs: 1000 / spacing }
  }
}

export class Measurements {
  readonly current = new Float32Array(TOTAL).fill(NaN)
  readonly peaks = new Float32Array(TOTAL).fill(NaN)
  readonly maximum = new Float32Array(TOTAL).fill(NaN)
  version = 0
  clear() {
    this.current.fill(NaN)
    this.peaks.fill(NaN)
    this.maximum.fill(NaN)
    this.version++
  }
  accept(levels: number[]) {
    if (levels.length !== TOTAL * 2) {
      this.clear()
      return
    }
    for (let i = 0; i < TOTAL; ++i) {
      const value = levels[i], peak = levels[i + TOTAL]
      this.current[i] = value >= -1200 ? value / 10 : NaN
      this.peaks[i] = peak >= -1200 ? peak / 10 : this.current[i]
      if (!Number.isFinite(this.current[i])) this.maximum[i] = NaN
      else this.maximum[i] = Math.max(this.peaks[i], this.current[i], Number.isFinite(this.maximum[i]) ? this.maximum[i] : -120)
    }
  }
}

export const measurements = new Measurements()

// Extrapolate only between native positions. Never free-run through a stall.
export class PlaybackClock {
  position = 0
  playing = false
  stamp = 0
  revision = 0
  private limit: number
  private timer: () => number
  constructor(limit: number, timer = () => performance.now()) {
    this.limit = limit
    this.timer = timer
  }
  now() {
    return this.playing && (this.position > 0 || this.limit === Infinity) ? this.position + Math.min(this.limit, (this.timer() - this.stamp) / 1000) : this.position
  }
  set(position: number, playing: boolean, revision = this.revision) {
    this.position = position
    this.playing = playing
    this.revision = revision
    this.stamp = this.timer()
  }
  sync(position: number, revision: number) {
    if (!this.playing || this.revision !== revision) return false
    this.set(position, true, revision)
    return true
  }
}
