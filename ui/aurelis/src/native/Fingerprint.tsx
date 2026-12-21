import { memo, useEffect, useRef } from "react"
import type { Group } from "./portrait"

export const inks = ["#f5cb95", "#93d9cf", "#e8a4a2", "#c4b8fb", "#a8c3e7"]
const angles = [-0.87, 2.8, 0.7, -2.15, 1.8]
const tau = 2 * Math.PI

// A static engraving at device resolution. Shape and spacing encode the
// selected history. Only the labelled genre satellites represent data points.
export default memo(function Fingerprint({
  shape,
  genres,
  select,
  highlight,
  light,
}: {
  shape: number[]
  genres: Group[]
  select: (g: Group) => void
  light: (index: number) => void
  highlight: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!,
      ctx = c.getContext("2d")
    if (!ctx) return
    const [a, b, d, r, ...hours] = shape
    const phase = tau * (a + b * 0.47)
    const draw = () => {
      const size = Math.round(c.clientWidth * Math.min(2, devicePixelRatio))
      if (!size) return
      c.width = c.height = size
      ctx.setTransform(size / 420, 0, 0, size / 420, size / 2, size / 2)
      const ink = ctx.createLinearGradient(-128, -120, 94, 153)
      ink.addColorStop(0, "#9bd7d0")
      ink.addColorStop(0.31, "#c4c5ed")
      ink.addColorStop(0.56, "#f4c1b3")
      ink.addColorStop(0.84, "#fadd9e")
      ink.addColorStop(1, "#b48860")
      ctx.strokeStyle = ink
      for (let j = 0; j < 72; j++) {
        const t = j / 71
        ctx.beginPath()
        for (let i = 0; i <= 480; i++) {
          const u = (i / 480) * tau
          const lobe = hours.reduce(
            (s, v, k) =>
              s + v * Math.pow(0.5 + 0.5 * Math.cos(u - (k * tau) / 4), 6),
            0,
          )
          const radius =
            (11 + 132 * t) *
            (1 +
              0.065 * Math.cos(2 * u + phase + 2 * t) +
              0.08 * Math.sin(3 * u + 8 * a + t * 4) +
              0.038 * Math.cos(5 * u + 9 * b - t * 5) +
              0.12 * lobe)
          const x =
            radius * Math.cos(u) +
            17 * (1 - t) * Math.cos(phase + 3 * t) +
            d * 12 * Math.sin(u + t * 6)
          const y =
            radius * Math.sin(u) +
            18 * (1 - t) * Math.sin(phase) +
            13 * Math.cos(2 * u + t * 6) * (0.5 + r * 0.5)
          ctx.lineTo(x * 0.95, y)
        }
        ctx.globalAlpha = 0.24 + 0.53 * Math.pow(Math.sin(t * 11 + phase), 2)
        ctx.lineWidth = j % 9 === 0 ? 1.15 : 0.68
        ctx.stroke()
      }
      ctx.globalAlpha = 0.26
      ctx.lineWidth = 0.65
      ctx.setLineDash([1, 4])
      for (const radius of [174, 188]) {
        ctx.beginPath()
        ctx.arc(0, 0, radius, 0, tau)
        ctx.stroke()
      }
      ctx.setLineDash([])
      ctx.beginPath()
      angles.slice(0, genres.length).forEach((angle, i) => {
        const x = 174 * Math.cos(angle),
          y = 174 * Math.sin(angle)
        if (!i) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.stroke()
      for (let i = 0; i < 144; i++) {
        const angle = (i * tau) / 144
        ctx.beginPath()
        ctx.moveTo(Math.cos(angle) * 192, Math.sin(angle) * 192)
        const end = i % 6 ? 194 : 199
        ctx.lineTo(Math.cos(angle) * end, Math.sin(angle) * end)
        ctx.stroke()
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(c)
    return () => observer.disconnect()
  }, [shape, genres])
  return (
    <div className="print">
      <canvas
        ref={ref}
        role="img"
        aria-label="Listening fingerprint shaped by artist, genre, repeat and local start-time patterns"
      />
      {genres.slice(0, 5).map((g, i) => {
        const radius = (174 / 420) * 100
        const size = 9 + 11 * Math.sqrt(g.rows.length / genres[0].rows.length)
        return (
          <button
            key={g.name}
            title={g.name + " · " + g.rows.length + " starts"}
            aria-label={"Review " + g.name + ", " + g.rows.length + " starts"}
            onMouseEnter={() => light(i)}
            onMouseLeave={() => light(-1)}
            onFocus={() => light(i)}
            onBlur={() => light(-1)}
            style={{
              color: inks[i],
              left: 50 + radius * Math.cos(angles[i]) + "%",
              top: 50 + radius * Math.sin(angles[i]) + "%",
            }}
            data-lit={highlight === i}
            onClick={() => select(g)}
          >
            <i style={{ width: size, height: size }} />
          </button>
        )
      })}
    </div>
  )
})
