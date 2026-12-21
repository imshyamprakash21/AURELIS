import type { Palette } from "./library"

export const modes = ["Celestial", "Lyrical", "Spectral"] as const
export type Mode = (typeof modes)[number]

export function readMode(name: string | null): Mode {
  if (name === "spectrum") return "Spectral"
  return modes.find(m => m === name) ?? "Celestial"
}
export function intensityOf(value: string | null) {
  const n = value?.trim() ? Number(value) : NaN
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : .72
}

// Repeatedly opening the same recording should not require another pixel read.
// Keys contain library generation, queue offset and thumbnail size. No JPEGs retained.
export class PaletteCache {
  private data = new Map<string, Palette>()
  get(key: string, extract: () => Palette) {
    const hit = this.data.get(key)
    if (hit) this.data.delete(key)
    const palette = hit ?? extract()
    this.data.set(key, palette)
    if (this.data.size > 96) this.data.delete(this.data.keys().next().value!)
    return palette
  }
  clear() { this.data.clear() }
}

export const fallback: Palette = { light: "#e9c3a0", mid: "#a8726a", deep: "#2a1c27" }

// Keep hues from the recording. Pale highlights and a dark floor are important
// for single-color, monochrome, overexposed and almost-black covers.
export function legiblePalette(raw: Palette): Palette {
  function shade(value: string, white: number, scale: number) {
    const color = Number.parseInt(value.slice(1), 16)
    return "#" + [16,8,0].map(shift => Math.round(white + ((color >> shift) & 255) * scale)
      .toString(16).padStart(2,"0")).join("")
  }
  if (![raw.light,raw.mid,raw.deep].every(c => /^#[a-f0-9]{6}$/i.test(c))) return fallback
  return { light: shade(raw.light, 152, .4), mid: shade(raw.mid, 26, .82), deep: shade(raw.deep, 7, .36) }
}

export type Features = { bass: number; mid: number; high: number; rms: number; onset: number }
const follow = (a: number, b: number, dt: number, attack: number, release: number) =>
  a + (b - a) * (1 - Math.exp(-dt / (b > a ? attack : release)))

// Soft compression is solely for lighting. The analyser always uses unmodified dBFS.
function drive(value: number, gain: number) {
  return value > 0 && Number.isFinite(value) ? Math.min(1, Math.sqrt(value * gain)) : 0
}
export class Response {
  bass = 0
  mid = 0
  treble = 0
  energy = 0
  flash = 0
  phase = 0

  update(frame: Features, playing: boolean, dt: number, amount: number, reduced: boolean) {
    dt = Math.min(.12, Math.max(0, dt))
    const strength = playing && frame.rms > 0 ? amount * (reduced ? .24 : 1) : 0
    this.bass = follow(this.bass, drive(frame.bass, 6) * strength, dt, .095, .56)
    this.mid = follow(this.mid, drive(frame.mid, 7) * strength, dt, .12, .48)
    this.treble = follow(this.treble, drive(frame.high, 22) * strength, dt, .045, .31)
    this.energy = follow(this.energy, drive(frame.rms, 5) * strength, dt, .052, .55)
    this.flash = follow(this.flash, reduced ? 0 : drive(frame.onset, 1.2) * strength, dt, .025, .2)
    if (!reduced) this.phase += dt * (this.energy + .42 * this.flash)
  }
}

export function scenePose(mode: Mode, narrow: boolean) {
  if (mode === "Lyrical") return narrow ? [.96,.27,.24,.26] : [.91,.466,.326,.5]
  if (mode === "Spectral") return [.5,2.58,2.30,.06]
  return [.5,.326,.184,1]
}
