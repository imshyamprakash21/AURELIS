import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AurelisLogo } from "./Logo";
import { visuals, paintClock } from "./quality";
import { centerLink } from "./CenterSymbol";

// 0 darkness · 1 identity · 2 "Your music has a universe." · 3 pause · 4 "Your universe begins." (convergence) · 5 birth of the Universe · 6 done
type Stage = 0 | 1 | 2 | 3 | 4 | 5 | 6;
type Comet = { x: number; y: number; vx: number; vy: number; life: number; max: number; z: number; trail: number };
const reducedMotion = () => visuals.calm || matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The opening is its own scene: its own sky, its own comets, only AURELIS as subject.
 * The Universe is not mounted until the passage begins (stage 4), and appears behind as this scene opens up.
 */
export default function Opening({ onArrive, onDone }: { onArrive: () => void; onDone: () => void }) {
  const [stage, setStage] = useState<Stage>(0);
  const canvas = useRef<HTMLCanvasElement>(null), root = useRef<HTMLDivElement>(null), logo = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage>(0), travelled = useRef(false);
  stageRef.current = stage;

  const timers = useRef<number[]>([]);
  const frameId = useRef(0);
  const cancelPlan = () => { timers.current.forEach(clearTimeout); timers.current.length = 0; };
  const travel = () => {
    if (travelled.current) return;
    cancelPlan();
    travelled.current = true;
    onArrive(); // the Universe is mounted only now, beneath the still-opaque opening
    frameId.current = requestAnimationFrame(() => {
      frameId.current = requestAnimationFrame(() => {
        setStage(5);
        timers.current.push(window.setTimeout(() => { centerLink.handoff = true; }, reducedMotion() ? 0 : 480));
        timers.current.push(window.setTimeout(() => { setStage(6); onDone(); }, reducedMotion() ? 750 : 4200));
      });
    });
  };

  const advance = () => {
    if (travelled.current) return;
    if (stageRef.current >= 4) { travel(); return; }
    cancelPlan();
    stageRef.current = 4;
    setStage(4);
    timers.current.push(window.setTimeout(travel, reducedMotion() ? 800 : 3000));
  };
  useLayoutEffect(() => { // lend the logo's mark slot to the one persistent center symbol
    centerLink.handoff = false; centerLink.slot = logo.current?.querySelector("svg") ?? null; centerLink.fade = logo.current;
    return () => { centerLink.slot = null; centerLink.fade = null; centerLink.handoff = true; };
  }, []);
  useEffect(() => {
    const rm = reducedMotion();
    const plan: [number, Stage][] = rm ? [[500, 1], [1800, 2], [4600, 3], [5400, 4]] : [[1700, 1], [4200, 2], [7600, 3], [8800, 4]];
    timers.current = plan.map(([t, s]) => window.setTimeout(() => setStage(s), t));
    timers.current.push(window.setTimeout(travel, rm ? 7600 : 11800));
    const key = (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " " || e.key === "Escape") { e.preventDefault(); if (!e.repeat) advance(); } };
    addEventListener("keydown", key);
    return () => { cancelPlan(); cancelAnimationFrame(frameId.current); removeEventListener("keydown", key); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // the opening sky: deep stars + comets, one canvas, no React per frame
    const c = canvas.current!, ctx = c.getContext("2d")!; let raf = 0, w = 0, h = 0, px = 0, py = 0, tx = 0, ty = 0, warp = 0, glow = 0;
    const rm = reducedMotion(), calm = rm ? 0 : 1, paint = paintClock();
    const rnd = (i: number, n: number) => { const v = Math.sin(i * 91.7 + n * 47.3) * 43758.55; return v - Math.floor(v); };
    const stars = Array.from({ length: 900 }, (_, i) => { const z = rnd(i, 3) < .7 ? .2 : rnd(i, 3) < .94 ? .5 : 1, a = rnd(i, 6) * Math.PI * 2, sp = (.0015 + rnd(i, 7) * .003) * (.4 + z);
      return { x: rnd(i, 1), y: rnd(i, 2), z, a: (z === 1 ? .3 : z === .5 ? .16 : .07) + rnd(i, 4) * .2, s: z === 1 ? 1.25 : z === .5 ? .85 : .55, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * .6, tw: rnd(i, 5) * 6 }; });
    const resize = () => { const d = Math.min(2, devicePixelRatio || 1); w = innerWidth; h = innerHeight; c.width = w * d; c.height = h * d; ctx.setTransform(d, 0, 0, d, 0, 0); };
    resize(); addEventListener("resize", resize);
    const look = (e: PointerEvent) => { tx = e.clientX / innerWidth - .5; ty = e.clientY / innerHeight - .5; }; addEventListener("pointermove", look);
    // [start ms, x, y (fractions, off-screen), heading, depth 0..1] — sparse, from different directions
    const plan: [number, number, number, number, number][] = [[800, -.04, .1, .42, .55], [2900, 1.04, .2, Math.PI - .2, .25], [4700, .7, -.04, 1.95, .8], [6300, -.04, .72, -.28, .35], [9000, 1.04, .62, Math.PI + .3, .5]];
    const comets: Comet[] = []; let next = 0, converged = false;
    const start = performance.now(); let last = start;
    const frame = (now: number) => {
      if (!paint(now, rm ? 12 : 60)) { raf = requestAnimationFrame(frame); return; }
      const t = now - start, dt = Math.min(.05, (now - last) / 1000); last = now;
      const st = stageRef.current; warp += ((st >= 5 ? 1 : st === 4 ? .18 : 0) - warp) * (1 - Math.exp(-dt * .9)); glow += ((st >= 4 ? 1 : 0) - glow) * (1 - Math.exp(-dt * .8));
      ctx.clearRect(0, 0, w, h);
      const reveal = Math.min(1, t / 2400), cx = w / 2, cy = h / 2, ts = t / 1000;
      for (const s of stars) { // autonomous drift; when the passage begins, stars stream outward by depth — moving forward through space
        let x = (((s.x + s.vx * ts * calm) % 1) + 1) % 1 * w - px * 10 * s.z, y = (((s.y + s.vy * ts * calm) % 1) + 1) % 1 * h - py * 7 * s.z;
        const dx = x - cx, dy = y - cy, push = 1 + warp * warp * s.z * 1.6 * calm;
        x = cx + dx * push; y = cy + dy * push;
        ctx.globalAlpha = s.a * reveal * (.75 + .25 * Math.sin(ts * .8 + s.tw)) * (1 + glow * .45) * (1 - Math.max(0, warp - .2) * .5); ctx.fillStyle = "#d9dde3";
        if (warp > .55 && s.z === 1 && !rm) { ctx.strokeStyle = "#d9dde3"; ctx.lineWidth = s.s * .8; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - dx * .04 * warp * s.z, y - dy * .04 * warp * s.z); ctx.stroke(); }
        else ctx.fillRect(x, y, s.s, s.s);
      }
      if (!rm && st >= 4 && !converged) { converged = true; const sx = -.04 * w, sy = h * .18, d = Math.hypot(cx - sx, cy - sy), sp = (rm ? 60 : 240) * (w / 1440); comets.push({ x: sx, y: sy, vx: (cx - sx) / d * sp, vy: (cy - sy) / d * sp, life: 0, max: d / sp - .25, z: .9, trail: rm ? 20 : 64 }); }
      while (!rm && next < plan.length && t > plan[next][0]) { const [, x, y, a, z] = plan[next++], sp = (70 + z * 200) * (w / 1440) * (rm ? .25 : 1); comets.push({ x: x * w, y: y * h, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: (5.5 - z * 2) / (rm ? .5 : 1), z, trail: (16 + z * 52) * (rm ? .4 : 1) }); }
      for (const m of comets) {
        m.life += dt; if (m.life > m.max) continue; m.x += m.vx * dt; m.y += m.vy * dt;
        const k = Math.max(0, Math.min(1, m.life / .8, (m.max - m.life) / 1.2)), n = Math.hypot(m.vx, m.vy), ex = m.x - (m.vx / n) * m.trail, ey = m.y - (m.vy / n) * m.trail;
        const g = ctx.createLinearGradient(m.x, m.y, ex, ey); g.addColorStop(0, `rgba(238,234,226,${(.16 + m.z * .42) * k})`); g.addColorStop(1, "rgba(238,234,226,0)");
        ctx.globalAlpha = 1; ctx.strokeStyle = g; ctx.lineWidth = .45 + m.z * .8; ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(ex, ey); ctx.stroke();
        const s = .7 + m.z * 1.3; ctx.fillStyle = `rgba(252,250,244,${(.35 + m.z * .5) * k})`; ctx.fillRect(m.x - s / 2, m.y - s / 2, s, s);
      }
      ctx.globalAlpha = 1;
      if (!rm) { px += (tx - px) * .06; py += (ty - py) * .06; }
      const el = root.current; if (el && !rm) { el.style.setProperty("--px", px.toFixed(4)); el.style.setProperty("--py", py.toFixed(4)); el.style.setProperty("--breath", Math.sin(t / 2600).toFixed(4)); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); removeEventListener("resize", resize); removeEventListener("pointermove", look); };
  }, []);

  return <div ref={root} className={`opening stage-${stage}`} role="presentation" onClick={advance}>
    <span className="opening-depth" aria-hidden="true" />
    <canvas ref={canvas} className="opening-sky" aria-hidden="true" />
    <div className="opening-core">
      <div ref={logo} className="opening-logo"><AurelisLogo size={46} /></div>
      <div className="opening-statement-depth">
        <p className="opening-statement is-first"><span>Your music</span> <span>has a universe.</span></p>
        <p className="opening-statement is-second"><span>Your universe begins.</span></p>
      </div>
    </div>
    <span className="opening-skip">{stage < 5 ? "enter" : ""}</span>
  </div>;
}
