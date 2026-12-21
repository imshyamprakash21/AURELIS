import {PlanetarySystem} from "./depth.ts"
import type { ObjectInfo } from "./gravity"

export const tau = Math.PI * 2
const clamp = (x: number, min: number, max: number) =>
  Math.max(min, Math.min(max, x))
export const camera = () => ({ angle: 0, zoom: 1 })
export type Camera = ReturnType<typeof camera>
export function steer(
  c: Camera,
  dx: number,
  dy: number,
  mode: "zoom" | "rotate",
) {
  if (mode === "zoom")
    c.zoom = clamp(c.zoom * Math.exp(-dy * 0.0025), 0.72, 1.85)
  else c.angle += dx * 0.005
}
export function wheelMode(
  dx: number,
  dy: number,
  pinch: boolean,
) {
  return pinch
    ? "zoom"
    : Math.abs(dx) > Math.abs(dy)
        ? "rotate"
        : "zoom"
}
export type Point = {
  data: ObjectInfo
  x: number
  y: number
  radius: number
  opacity: number
  angle: number
  tx: number
  ty: number
  labelX: number
  labelY: number
  label: boolean
  visible: boolean
}
type Rect = { x: number; y: number; w: number; h: number }
function overlaps(x: number, y: number, w: number, h: number, box: Rect) {
  return (
    x < box.x + box.w && x + w > box.x && y < box.y + box.h && y + h > box.y
  )
}
export function related(a: ObjectInfo, b: ObjectInfo) {
  return (
    a.index === b.index ||
    (!!a.album && a.album === b.album) ||
    (!!a.artist && a.artist === b.artist) ||
    (!!a.genre &&
      a.genre === b.genre &&
      (a.kind === "genre" || b.kind === "genre"))
  )
}
export function sizeOf(b: ObjectInfo) {
  return b.kind === "genre"
    ? 32
    : b.kind === "artist"
      ? 36
      : b.kind === "album"
        ? 48
        : 44
}

// Projection and collision work are bounded by the visible pool, independent of library size.
export class Orbits {
  system?: PlanetarySystem
  goal = camera()
  eye = camera()
  time = 0
  cx = 0
  cy = 0
  rx = 0
  ry = 0
  searchMix = 0
  points: Point[] = []
  private boxes: Rect[] = []
  private store = new Map<string, Point>()
  private lastFocus = ""
  private home: Camera | null = null

  sync(bodies: ObjectInfo[], searching: boolean) {
    if (searching && !this.home) {
      this.home = { ...this.goal }
      this.goal = camera()
    }
    if (!searching && this.home) {
      this.goal = this.home
      this.home = null
    }
    const store = new Map<string, Point>()
    this.points = bodies.map((data) => {
      const p = this.store.get(data.key) ?? {
        data,
        x: NaN,
        y: NaN,
        radius: 0,
        opacity: 0,
        angle: 0,
        tx: 0,
        ty: 0,
        labelX: 0,
        labelY: 0,
        label: false,
        visible: false,
      }
      p.data = data
      store.set(data.key, p)
      return p
    })
    this.store = store
    this.system=undefined
  }

  frame(
    w: number,
    h: number,
    dt: number,
    focus: string,
    hover: string,
    current: number,
    search: boolean,
    reduced: boolean,
    energy: number,
  ) {
    const k = reduced ? 1 : 1 - Math.exp(-dt * 7)
    const eye = this.eye
    for (const key of ["angle", "zoom"] as const)
      eye[key] += (this.goal[key] - eye[key]) * k
    if (!reduced && !search && !hover && !focus)
      this.time += dt * (1 + energy * 0.45)
    const selected = this.store.get(focus)?.data
    this.searchMix += ((search ? 1 : 0) - this.searchMix) * k
    const rail = (Math.min(308, w * 0.28) + w * 0.045) * this.searchMix
    const cx = (this.cx = w * 0.5),
      cy = (this.cy = h * 0.5)
    const rx = (this.rx = (w * 0.416 - rail * 0.65) * eye.zoom),
      ry = (this.ry = h * 0.315 * eye.zoom)
    const bottom = h - (focus ? 124 : 68)
    const active = this.points
    // Prioritise focused, then hovered and current bodies when reserving clear space.
    const priority = (p: Point) =>
      p.data.key === hover
        ? 5
        : p.data.key === focus
          ? 4
          : p.data.match
            ? 3
            : p.data.index === current && p.data.kind === "track"
              ? 2
              : 0
    if (
      this.lastFocus !== focus + "|" + hover ||
      active.some(
        (p, i) =>
          i > 0 &&
          (priority(p) > priority(active[i - 1]) ||
            (priority(p) === priority(active[i - 1]) &&
              p.data.seed < active[i - 1].data.seed)),
      )
    ) {
      active.sort(
        (a, b) => priority(b) - priority(a) || a.data.seed - b.data.seed,
      )
      this.lastFocus = focus + "|" + hover
    }
    const boxes = this.boxes
    boxes.length = 0
    boxes.push(
      { x: w * 0.5 - 64, y: h * 0.5 - 64, w: 128, h: 128 },
      { x: 0, y: 0, w, h: 68 },
      { x: 0, y: 0, w: w * 0.33, h: 157 },
      {
        x: w - Math.min(320, w * 0.28) - w * 0.05,
        y: 0,
        w: Math.min(320, w * 0.28) + w * 0.05,
        h: search ? h - 68 : 146,
      },
      { x: 0, y: bottom, w: w * 0.64, h: h - bottom },
      { x: w * 0.6, y: h - 73, w: w * 0.4, h: 73 },
    )
    const fixed = boxes.length
    if (active.length>24) {
      if(!this.system || this.system.width!==w || this.system.height!==h || this.system.search!==search)
        this.system=new PlanetarySystem(w,h,active,search)
      this.system.project(eye.angle,eye.zoom,this.time,focus,hover,current)
    } else {
      const still =
        Math.abs(this.goal.angle - eye.angle) +
          Math.abs(this.goal.zoom - eye.zoom) <
        0.001
      const avoid = (x: number, y: number, r: number) =>
        boxes.some((box) => overlaps(x - r, y - r, r * 2, r * 2, box))
      for (const p of active) {
        const b = p.data,
          highlight = b.key === focus || b.key === hover
        const currentSong = b.index === current && b.kind === "track"
        const r = (p.radius =
          sizeOf(b) * 0.5 * (highlight ? 1.22 : 1) * clamp(eye.zoom, 0.85, 1.14))
        const near = selected && related(b, selected)
        const ring = currentSong
          ? 0.32
          : b.kind === "genre"
            ? 0.98
            : b.kind === "artist"
              ? 0.88
              : b.weight > 0.47
                ? 0.55
                : b.weight > 0.21
                  ? 0.76
                  : 0.98
        const factor =
          search && b.match ? (b.kind === "track" ? 0.69 : 0.98) : ring
        const angle =
          b.seed * tau + eye.angle + this.time * (0.018 + 0.023 * (1 - ring))
        const xr = rx * factor,
          yr = ry * factor
        // A pointer resting on a body should never chase a new collision slot
        // between the first and second clicks.
        let tx = p.x,
          ty = p.y,
          open = b.key === hover && still && p.visible && !avoid(p.x, p.y, r)
        for (let i = 0; i < 32 && !open; i++) {
          const a = angle + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.21
          tx = cx + Math.cos(a) * xr
          ty = cy + Math.sin(a) * yr
          if (
            i === 0 &&
            !highlight &&
            (tx < -r || tx > w + r || ty < -r || ty > h + r)
          )
            break
          if (
            tx < r + 10 ||
            tx > w - r - 10 ||
            ty < r + 68 ||
            ty > h - r - 20 ||
            avoid(tx, ty, b.kind === "album" ? 1.5 * r : r + 5)
          )
            continue
          p.angle = a
          open = true
          break
        }
        if (!open && (highlight || b.match || b.kind === "track")) {
          for (let i = 0; i < 40 && !open; i++) {
            tx = 48 + (((i * 7) % 10) * (w - rail - 96)) / 9
            ty = 178 + (Math.floor(i / 10) * (bottom - 218)) / 3
            open = !avoid(tx, ty, r + 4)
          }
        }
        if (open) {
          const pad = b.kind === "album" ? r * 1.45 : r + 4
          boxes.push({ x: tx - pad, y: ty - r - 4, w: 2 * pad, h: 2 * r + 8 })
          p.tx = tx
          p.ty = ty
          if (!Number.isFinite(p.x)) {
            p.x = reduced ? tx : cx + (tx - cx) * 1.18
            p.y = reduced ? ty : cy + (ty - cy) * 1.18
          }
          p.x += (tx - p.x) * k
          p.y += (ty - p.y) * k
        }
        const alpha = highlight
          ? 1
          : search && !b.match
            ? 0.2
            : selected && !near
              ? 0.26
              : currentSong || b.match
                ? 1
                : 0.62 + b.weight * 0.37
        p.opacity += ((open ? alpha : 0) - p.opacity) * k
        p.visible =
          p.opacity > 0.025 &&
          Number.isFinite(p.x) &&
          !overlaps(p.x - r, p.y - r, r * 2, r * 2, boxes[0])
        p.label = false
    }

    }

    // Test label candidates against actual interpolated positions as well as interface bounds.
    boxes.length = fixed
    for (const p of active)
      if (p.visible) {
        const r = p.radius * (p.data.kind === "album" ? 1.36 : 1) + 5
        boxes.push({ x: p.x - r, y: p.y - r, w: r * 2, h: r * 2 })
      }
    let labels = 0
    for (const p of active) {
      if (this.system && (p.data.key === hover || (p.data.key !== focus && p.data.index !== current))) continue
      if (!p.visible || p.opacity < 0.38 || labels >= (w < 1100 ? 5 : 7))
        continue
      const prominent = priority(p) > 0
      if (
        !prominent &&
        (p.data.kind === "genre" || p.data.seed < 0.3 || labels >= 4)
      )
        continue
      const width = 156,
        height = 40,
        r = p.radius * (p.data.kind === "album" ? 1.36 : 1) + 10
      for (let side = 0; side < 4; side++) {
        const x = p.x + (side === 2 ? r : side === 3 ? -r - width : -width / 2)
        const y =
          p.y + (side === 0 ? r : side === 1 ? -r - height : -height / 2)
        if (
          x < 12 ||
          y < 72 ||
          x + width > w - 12 ||
          y + height > h - 24 ||
          boxes.some((b) => overlaps(x, y, width, height, b))
        )
          continue
        p.label = true
        p.labelX = x
        p.labelY = y
        boxes.push({ x, y, w: width, h: height })
        labels++
        break
      }
    }
  }
}
