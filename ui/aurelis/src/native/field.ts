import {paintClock, visuals} from "../aurelis/quality"
import { approach } from "../Universe"
import { environment, rgba } from "../aurelis/audio"
import { seedOf } from "./gravity"
import { Orbits, tau } from "./orbits"

export type Field = {
  model: Orbits
  focus: string
  hover: string
  search: boolean
  current: number
}

export function mountField(el: HTMLElement, live: Field) {
  const { model } = live
  const canvas = el.querySelector("canvas")!
  const ctx = canvas.getContext("2d")!
  const dust = el.querySelector<HTMLCanvasElement>(".sky-dust")!
  let w = 0,
    h = 0,
    raf = 0,
    last = performance.now()
  const paint = paintClock()
  let nodes = new Map<string, HTMLElement>(),
    labels = new Map<string, HTMLElement>()
  const bind = () => {
    nodes = new Map(
      Array.from(el.querySelectorAll<HTMLElement>("[data-planet]"), (n) => [
        n.dataset.planet!,
        n,
      ]),
    )
    labels = new Map(
      Array.from(el.querySelectorAll<HTMLElement>("[data-caption]"), (n) => [
        n.dataset.caption!,
        n,
      ]),
    )
  }
  bind()
  const mutations = new MutationObserver(bind)
  mutations.observe(el, { childList: true })
  const resize = () => {
    const dpr = Math.min(1.5, devicePixelRatio)
    w = el.clientWidth
    h = el.clientHeight
    // Keep the moving, translucent lines at logical resolution. Only the
    // one-off fine dust texture needs the extra device pixels.
    canvas.width = w
    canvas.height = h
    dust.width = w * dpr
    dust.height = h * dpr
    // Static, non-interactive dust is rasterised once per resize.
    const d = dust.getContext("2d")!
    d.setTransform(dpr, 0, 0, dpr, 0, 0)
    for (let i = 0; i < 2400; i++) {
      const x = seedOf("x" + i) * w,
        y = seedOf("y" + i) * h
      const light = seedOf("d" + i)
      d.fillStyle = "rgba(209,221,244," + (0.05 + 0.36 * light ** 4) + ")"
      d.fillRect(x, y, 0.4 + light * 0.7, 0.4 + light * 0.7)
    }
  }
  const observer = new ResizeObserver(resize)
  observer.observe(el)
  resize()
  const curve = (x: number, y: number, u: number, v: number, bend: number) => {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(
      (x + u) / 2 + (y - v) * bend,
      (y + v) / 2 + (u - x) * bend,
      u,
      v,
    )
    ctx.stroke()
  }
  const host=el.closest<HTMLElement>(".native")
  let lastSystem: typeof model.system
  const draw = (now: number) => {
    raf = requestAnimationFrame(draw)
    const reduced = environment.reduced
    if (document.hidden || !w || !h || !paint(now, reduced || visuals.economy ? 30 : visuals.quality === "Full" ? 90 : 60)) return
    const dt = Math.min(0.06, (now - last) / 1000)
    last = now
    const { focus, hover, current, search } = live
    const response = environment.spectrum.response
    model.frame(
      w,
      h,
      dt,
      focus,
      hover,
      current,
      search,
      reduced,
      environment.frame.rms,
    )
    const { eye, time, cx, cy, rx, ry, points } = model
    const light = environment.light
    ctx.clearRect(0, 0, w, h)
    dust.style.transform = "translateX("+((-eye.angle*2)%10)+"px) scale(1.06)"
    const system=model.system
    // The central Now Playing shortcut and its glow must follow the same
    // origin as the planets when the results rail takes part of the view.
    if(system!==lastSystem){
      lastSystem=system
      host?.style.setProperty("--orbit-x", (system ? system.cx-w/2 : 0)+"px")
      host?.style.setProperty("--orbit-y", (system ? system.cy-h/2 : 0)+"px")
    }
    const count=String(points.reduce((n,p)=>n+Number(p.visible && p.data.kind==="track"),0))
    if(canvas.dataset.represented!==count)canvas.dataset.represented=count
    if(system){
      ctx.lineWidth=1
      ctx.strokeStyle=rgba(light,.235+response.body*.035)
      for(const lane of system.lanes){
        ctx.beginPath()
        ctx.ellipse(system.cx,system.cy+lane.dy*system.zoom,lane.rx*system.zoom,lane.ry*system.zoom,0,0,tau)
        ctx.stroke()
      }
    } else for (const f of [0.32, 0.55, 0.69, 0.76, 0.88, 0.98]) {
      ctx.globalAlpha =
        f === 0.98 ? 1 : f === 0.69 ? model.searchMix : 1 - model.searchMix
      ctx.beginPath()
      ctx.ellipse(cx, cy, Math.max(1, rx * f), Math.max(1, ry * f), 0, 0, tau)
      ctx.lineWidth = 0.8
      ctx.strokeStyle = rgba(
        light,
        (f < 0.75 ? 0.152 : 0.1) + response.body * 0.024,
      )
      ctx.stroke()
    }
    let trails = 0
    for (const p of points) {
      const b = p.data,
        node = nodes.get(b.key),
        label = labels.get(b.key)
      if (!node) continue
      if (label && (p.label || label.style.visibility !== "hidden")) {
        label.style.visibility = p.label ? "visible" : "hidden"
        label.style.opacity = String(
          p.label ? Math.min(1, p.opacity + 0.18) : 0,
        )
        if (p.label)
          label.style.transform =
            "translate3d(" +
            p.labelX.toFixed(1) +
            "px," +
            p.labelY.toFixed(1) +
            "px,0)"
      }
      if (!system || node.style.visibility !== "visible") node.style.visibility = p.visible ? "visible" : "hidden"
      if (!p.visible) continue
      const { x, y, angle } = p
      const hot = hover === b.key || focus === b.key
      const depth = Math.sin(angle)
      const hs = approach.hoverEase(b.key, reduced ? 1 : dt)
      const hoverScale = reduced ? 1 : approach.paintHover(node, hs, angle, depth)
      if (!hs && !system) {
        node.style.setProperty(
          "--lx",
          Math.round(50 - Math.cos(angle) * 30) + "%",
        )
        node.style.setProperty("--ly", Math.round(50 - depth * 30) + "%")
      }
      const scale = system ? 2*p.radius/44 :
        hoverScale * (hot ? 1.06 : 1) * Math.min(1.14, Math.max(0.85, eye.zoom))
      const opacity = String(p.opacity)
      if (node.style.opacity !== opacity) node.style.opacity = opacity
      const z = hot ? "300" : system ? "100" : String(Math.round(100 + depth * 30))
      if (node.style.zIndex !== z) node.style.zIndex = z
      if (hot || current === b.index)
        node.style.setProperty("--spec", response.highlight.toFixed(2))
      else if (node.style.getPropertyValue("--spec")) node.style.removeProperty("--spec")
      node.style.transform =
        "translate3d(" +
        x.toFixed(2) +
        "px," +
        y.toFixed(2) +
        "px,0) translate(-50%,-50%) scale(" +
        scale.toFixed(3) +
        ")"
      if (hs && !reduced && !system) {
        ctx.lineWidth = 1
        ctx.strokeStyle = rgba(light, 0.28 * hs.f)
        const a = Math.atan2((y - cy) / ry, (x - cx) / rx)
        const dist = Math.hypot((x - cx) / rx, (y - cy) / ry)
        ctx.beginPath()
        ctx.ellipse(cx, cy, rx * dist, ry * dist, 0, a - 0.48 * (1 - hs.sw), a)
        ctx.stroke()
      }
      if (b.kind === "track" && b.fresh && trails++ < 2) {
        const dx = Math.sin(angle) * 94,
          dy = -Math.cos(angle) * 49
        const tail = ctx.createLinearGradient(x, y, x + dx, y + dy)
        tail.addColorStop(0, rgba(light, 0.65 * p.opacity))
        tail.addColorStop(1, rgba(light, 0))
        ctx.lineWidth = 1.7
        ctx.strokeStyle = tail
        curve(x, y, x + dx, y + dy, -0.09)
      }
      if(system && !hot) continue
      if (b.kind !== "artist" && b.kind !== "album") continue
      const artist = b.kind === "artist"
      ctx.lineWidth = hot ? 1.2 : 0.75
      if (artist) ctx.setLineDash([2, 4])
      for (const q of points) {
        if (
          !q.visible ||
          q.data.kind !== "track" ||
          q.data[b.kind] !== b[b.kind]
        )
          continue
        const lit = hot || q.data.key === hover || q.data.key === focus
        ctx.strokeStyle = rgba(
          light,
          (lit ? 0.52 : 0.155) * Math.min(p.opacity, q.opacity),
        )
        curve(x, y, q.x, q.y, artist ? 0 : 0.19)
      }
      ctx.setLineDash([])
    }
  }
  raf = requestAnimationFrame(draw)
  return () => {
    host?.style.removeProperty("--orbit-x")
    host?.style.removeProperty("--orbit-y")
    cancelAnimationFrame(raf)
    observer.disconnect()
    mutations.disconnect()
    approach.retain(new Set())
  }
}
