import { useEffect, useRef, useState } from "react";
import { environment, playback, rgba } from "./audio";
import { BAND_REGION, BarAnalyser, DB_FLOOR, F_MAX, F_MIN, OCTAVES, bandAt, xOf } from "./analyser-engine";

const PEAK_KEY = "aurelis.analyser.peakHold";
const native = import.meta.env.MODE === "native";
const BANDS_PER_OCTAVE = native ? 4 : 12, BAND_COUNT = native ? 40 : Math.round(BANDS_PER_OCTAVE * OCTAVES);
const LABEL_FREQS = [20, 30, 40, 50, 60, 80, 100, 150, 200, 300, 400, 500, 600, 800, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 20000];
const CHAMPAGNE = [228, 200, 156];
const MONO = "10px ui-monospace, 'SF Mono', Menlo, monospace";

/**
 * One spectrum engine for the whole app. Every analyser view (standard, immersive edge, immersive detail)
 * reads the same FftSource → BarAnalyser state; the engine advances at most once per animation frame.
 */
const engine = {
  an: new BarAnalyser(), mags: new Float32Array(0), stamp: -1, idle: false, version: 0, track: "" as string | undefined,
  peaks: (() => { try { return localStorage.getItem(PEAK_KEY) !== "off"; } catch { return true; } })(),
  tick(now: number) {
    if (now === this.stamp) return; // another view already advanced this frame
    const dt = this.stamp < 0 ? 1 / 60 : Math.min(.05, Math.max(0, now - this.stamp) / 1000); this.stamp = now;
    const src = environment.fft;
    const length = native ? BAND_COUNT : src.fftSize / 2;
    if (this.mags.length !== length) this.mags = new Float32Array(length);
    this.an.configure(BAND_COUNT, src.sampleRate, src.fftSize);
    if (environment.track?.id !== this.track) { this.track = environment.track?.id; this.an.reset(); this.idle = false; } // new track: new analysis state
    if (playback.playing) { src.read(this.mags, playback.now()); this.idle = false; }
    else if (!this.idle) this.mags.fill(0); // paused: release to the floor, then stop working
    if (this.idle) return;
    if (this.an.update(this.mags, dt, now / 1000, environment.reduced, this.peaks) && !playback.playing) this.idle = true;
    this.version++;
  },
  setPeaks(on: boolean) { this.peaks = on; this.idle = false; this.version++; try { localStorage.setItem(PEAK_KEY, on ? "on" : "off"); } catch { /* storage unavailable */ } },
};

const hzLabel = (f: number) => (f < 1000 ? `${Math.round(f)}` : `${+(f / 1000).toFixed(f < 10000 && f % 1000 ? 1 : 0)}k`);
const hz = (f: number) => (f < 1000 ? `${f < 100 ? f.toFixed(1) : Math.round(f)} Hz` : `${(f / 1000).toFixed(f < 10000 ? 2 : 1)} kHz`);
const range = (lo: number, hi: number) => (hi < 1000 ? `${Math.round(lo)}–${Math.round(hi)} Hz` : lo >= 1000 ? `${(lo / 1000).toFixed(lo < 10000 ? 2 : 1)}–${(hi / 1000).toFixed(hi < 10000 ? 2 : 1)} kHz` : `${Math.round(lo)} Hz–${(hi / 1000).toFixed(2)} kHz`);
const db = (v: number) => (v <= DB_FLOOR + .05 ? `< −${-DB_FLOOR} dB` : `${v < -.05 ? "−" : ""}${Math.abs(v).toFixed(1)} dB`);
const khz = (v: number) => `${(v / 1000).toFixed(v % 1000 ? 1 : 0)} kHz`;
const mix = (a: number[], b: number[], k: number) => a.map((v, i) => v + (b[i] - v) * k);

export type AnalyserVariant = "standard" | "detail" | "edge" | "field";
type Props = { variant?: AnalyserVariant; active?: boolean; expanded?: boolean; onExpand?: () => void };

/** Precision spectrum analyser view. One canvas, one rAF, no per-frame React state. */
export default function Analyser({ variant = "standard", active = true, expanded, onExpand }: Props) {
  const plot = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), readout = useRef<HTMLSpanElement>(null);
  const [peaks, setPeaks] = useState(engine.peaks);
  const activeRef = useRef(active); activeRef.current = active;
  const axes = variant !== "edge", interactive = variant !== "edge";

  useEffect(() => {
    const cv = canvas.current!, ctx = cv.getContext("2d")!, el = plot.current!, fields = readout.current ? [...readout.current.children] as HTMLElement[] : [];
    const field = variant === "field"; // immersive spectral field: same bands and values, scale revealed on inspection
    const an = engine.an, GUTTER = field ? 0 : axes ? 50 : 0, TOP = field ? 14 : axes ? 7 : 0, AXIS = axes ? 22 : 0;
    let insp = 0, inside = false, lastT = 0;
    let W = 0, H = 0, dpr = 1, plotW = 0, plotH = 0, labels: { x: number; text: string }[] = [], hover: number | null = null, raf = 0, drawn = -1, dirty = true;
    let texts = ["", "", "", "", ""];

    const frequencies = () => [F_MIN, ...LABEL_FREQS.filter(f => f > F_MIN && f < F_MAX), F_MAX];
    let maxHz = F_MAX;
    const layout = () => {
      maxHz = F_MAX;
      dpr = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr));
      plotW = Math.max(1, W - GUTTER); plotH = Math.max(1, H - TOP - AXIS);
      // reference labels at true log positions, thinned so none collide; 20 Hz and 20 kHz always kept
      ctx.font = MONO; labels = []; let edge = -Infinity;
      for (const f of frequencies()) {
        const text = hzLabel(f), w = ctx.measureText(text).width, left = Math.min(Math.max(xOf(f) * plotW - w / 2, 0), plotW - w);
        if (f === F_MAX) { while (labels.length && labels[labels.length - 1].x + w + 10 > left) labels.pop(); labels.push({ x: left, text }); }
        else if (left > edge + 10) { labels.push({ x: left, text }); edge = left + w; }
      }
      dirty = true;
    };
    const ro = new ResizeObserver(layout); ro.observe(cv); layout();

    const setHover = (i: number | null) => { if (i !== hover) { hover = i; dirty = true; } };
    const move = (e: PointerEvent) => { const x = e.clientX - cv.getBoundingClientRect().left; setHover(x < 0 || x > plotW ? null : Math.min(an.count - 1, Math.floor((x / plotW) * an.count))); };
    const leave = () => { inside = false; dirty = true; if (document.activeElement !== el) setHover(null); };
    const enter = () => { inside = true; dirty = true; };
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault(); e.stopPropagation();
        const step = (e.shiftKey ? BANDS_PER_OCTAVE : 1) * (e.key === "ArrowRight" ? 1 : -1);
        setHover(hover === null ? Math.floor(an.count / 2) : Math.max(0, Math.min(an.count - 1, hover + step)));
      } else if (e.key === "Escape" && hover !== null) { e.stopPropagation(); setHover(null); }
    };
    const blur = () => setHover(null);
    if (interactive) { el.addEventListener("pointermove", move); el.addEventListener("pointerenter", enter); el.addEventListener("pointerleave", leave); el.addEventListener("keydown", key); el.addEventListener("blur", blur); }

    const write = (next: string[]) => { for (let i = 0; i < fields.length; i++) if (next[i] !== texts[i]) fields[i].textContent = next[i]; texts = next; readout.current?.classList.toggle("is-active", hover !== null); };

    const readoutFor = (n: number) => {
      if (!fields.length) return;
      if (hover === null && native) write([environment.fft.sampleRate ? range(F_MIN, F_MAX) : "Output idle", "40 bands · native", "", "", ""]);
      else if (hover === null) write([`20 Hz – 20 kHz`, `${n} bands · 1/${BANDS_PER_OCTAVE} octave`, "", "", ""]);
      else { const lo = an.lo[hover], hi = an.hi[hover]; write([hz(Math.sqrt(lo * hi)), range(lo, hi), db(an.level[hover]), engine.peaks ? `peak ${db(an.peak[hover])}` : "", BAND_REGION[bandAt(Math.sqrt(lo * hi))[0]]]); }
    };

    /** Spectral field: luminous columns in the album palette on a horizon line. Heights are the same dB levels. */
    const drawField = () => {
      const n = an.count; if (!n) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const base = TOP + plotH, y = (v: number) => base - ((v - DB_FLOOR) / -DB_FLOOR) * plotH, snap = (v: number) => Math.round(v * dpr) / dpr;
      const group = Math.max(1, Math.ceil(4 / (plotW / n))), cols = Math.ceil(n / group), bw = plotW / cols, gap = bw >= 9 ? 3 : bw >= 6 ? 2 : 1;
      const L = environment.light, M = environment.mid, hi = mix(L, [255, 250, 240], .45);
      const lv = (j: number, arr: Float32Array) => { let m = DB_FLOOR; for (let i = j * group, e = Math.min(n, i + group); i < e; i++) if (arr[i] > m) m = arr[i]; return m; };
      if (insp > .01) { // scale, revealed while inspecting
        if (hover !== null) { const [, blo, bhi] = bandAt(Math.sqrt(an.lo[hover] * an.hi[hover])); const xa = xOf(Math.max(F_MIN, blo)) * plotW, xb = xOf(Math.min(F_MAX, bhi)) * plotW; ctx.fillStyle = `rgba(255,255,255,${.03 * insp})`; ctx.fillRect(xa, TOP, xb - xa, plotH); }
        ctx.font = MONO; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
        for (let v = 0; v > DB_FLOOR; v -= 10) { const gy = snap(y(v)); ctx.fillStyle = `rgba(255,255,255,${.07 * insp})`; ctx.fillRect(0, gy, plotW, 1 / dpr); ctx.fillStyle = `rgba(205,208,212,${.62 * insp})`; ctx.fillText(v === 0 ? "0 dB" : `−${-v} dB`, 4, gy - 3); }
      }
      // horizon
      const hzg = ctx.createLinearGradient(0, 0, plotW, 0); hzg.addColorStop(0, rgba(L, 0)); hzg.addColorStop(.5, rgba(L, .4)); hzg.addColorStop(1, rgba(L, 0));
      ctx.fillStyle = hzg; ctx.fillRect(0, snap(base), plotW, 1);
      // columns of light: translucent bodies (brighter with level), a lit edge, a short glow above, a faint reflection below
      const grad = ctx.createLinearGradient(0, base, 0, TOP);
      grad.addColorStop(0, rgba(mix(L, M, .5), .2)); grad.addColorStop(.5, rgba(mix(L, M, .25), .5)); grad.addColorStop(1, rgba(hi, .82));
      const glowH = Math.max(6, plotH * .05), refl = Math.max(0, 1 - insp) * .14;
      for (let j = 0; j < cols; j++) {
        const top = y(lv(j, an.level)), hgt = base - top; if (hgt < .5) continue;
        const x0 = snap(j * bw), w0 = Math.max(1 / dpr, snap((j + 1) * bw - gap) - x0);
        ctx.fillStyle = grad; ctx.fillRect(x0, top, w0, hgt);
        const g = ctx.createLinearGradient(0, top - glowH, 0, top); g.addColorStop(0, rgba(L, 0)); g.addColorStop(1, rgba(L, .16 * Math.min(1, hgt / (plotH * .25))));
        ctx.fillStyle = g; ctx.fillRect(x0 - 1, top - glowH, w0 + 2, glowH);
        ctx.fillStyle = rgba(hi, .88); ctx.fillRect(x0, snap(top), w0, 1);
        if (refl > .01) { const rh = Math.min(AXIS - 4, hgt * .18); const r = ctx.createLinearGradient(0, base, 0, base + rh); r.addColorStop(0, rgba(L, refl)); r.addColorStop(1, rgba(L, 0)); ctx.fillStyle = r; ctx.fillRect(x0, base + 1, w0, rh); }
      }
      if (engine.peaks) { ctx.fillStyle = rgba(hi, .5); for (let j = 0; j < cols; j++) { const p = lv(j, an.peak); if (p - DB_FLOOR < .5) continue; const x0 = snap(j * bw), x1 = snap((j + 1) * bw - gap); ctx.fillRect(x0, snap(y(p) - 3), Math.max(1 / dpr, x1 - x0), 1); } }
      if (hover !== null) { const j = Math.floor(hover / group), x0 = snap(j * bw), x1 = snap((j + 1) * bw - gap), top = y(lv(j, an.level)); ctx.fillStyle = "rgba(255,255,255,.06)"; ctx.fillRect(x0, TOP, x1 - x0, plotH); ctx.fillStyle = "rgba(255,248,236,.45)"; ctx.fillRect(x0, top, x1 - x0, base - top); }
      if (insp > .01) {
        ctx.textBaseline = "top"; ctx.fillStyle = `rgba(255,255,255,${.16 * insp})`;
        for (const f of frequencies()) ctx.fillRect(snap(xOf(f) * plotW), base + 2, 1 / dpr, 3);
        ctx.fillStyle = `rgba(205,208,212,${.7 * insp})`; for (const l of labels) ctx.fillText(l.text, l.x, base + 8);
      }
      readoutFor(n);
    };

    const draw = () => {
      if (field) { drawField(); return; }
      const n = an.count; if (!n) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const base = TOP + plotH, y = (v: number) => base - ((v - DB_FLOOR) / -DB_FLOOR) * plotH, snap = (v: number) => Math.round(v * dpr) / dpr;
      // narrow views draw groups of bands (max of the group) so bars never collapse below ~3 px
      const group = Math.max(1, Math.ceil(3 / (plotW / n))), cols = Math.ceil(n / group), bw = plotW / cols, gap = bw >= 7 ? 2 : 1;
      const c = mix(CHAMPAGNE, environment.light, .3);
      if (axes) {
        if (hover !== null) { const [, blo, bhi] = bandAt(Math.sqrt(an.lo[hover] * an.hi[hover])); const xa = xOf(Math.max(F_MIN, blo)) * plotW, xb = xOf(Math.min(F_MAX, bhi)) * plotW; ctx.fillStyle = "rgba(255,255,255,.024)"; ctx.fillRect(xa, TOP, xb - xa, plotH); }
        ctx.font = MONO; ctx.textBaseline = "middle"; ctx.textAlign = "left";
        for (let v = 0; v >= DB_FLOOR; v -= 10) {
          const gy = snap(y(v));
          ctx.fillStyle = v === DB_FLOOR ? "rgba(255,255,255,.16)" : "rgba(255,255,255,.05)"; ctx.fillRect(0, gy, plotW, 1 / dpr);
          ctx.fillStyle = "rgba(255,255,255,.12)"; ctx.fillRect(plotW + 3, gy, 4, 1 / dpr);
          ctx.fillStyle = "#62666c"; ctx.fillText(v === 0 ? "0 dB" : `−${-v}`, plotW + 11, gy);
        }
      }
      const grad = ctx.createLinearGradient(0, base, 0, TOP);
      const alpha = variant === "edge" ? .5 : 1;
      grad.addColorStop(0, rgba(mix(c, [70, 48, 34], .55), .5 * alpha)); grad.addColorStop(.55, rgba(c, .7 * alpha)); grad.addColorStop(1, rgba(mix(c, [255, 246, 228], .4), .95 * alpha));
      ctx.fillStyle = grad;
      const lv = (j: number, arr: Float32Array) => { let m = DB_FLOOR; for (let i = j * group, e = Math.min(n, i + group); i < e; i++) if (arr[i] > m) m = arr[i]; return m; };
      for (let j = 0; j < cols; j++) { const top = y(lv(j, an.level)); if (base - top < .5) continue; const x0 = snap(j * bw), x1 = snap((j + 1) * bw - gap); ctx.fillRect(x0, top, Math.max(1 / dpr, x1 - x0), base - top); }
      if (hover !== null) {
        const j = Math.floor(hover / group), x0 = snap(j * bw), x1 = snap((j + 1) * bw - gap), top = y(lv(j, an.level));
        ctx.fillStyle = "rgba(255,255,255,.05)"; ctx.fillRect(x0, TOP, x1 - x0, plotH);
        ctx.fillStyle = "rgba(255,246,228,.35)"; ctx.fillRect(x0, top, x1 - x0, base - top);
      }
      if (engine.peaks) {
        ctx.fillStyle = rgba(mix(c, [255, 255, 255], .35), .6 * alpha);
        for (let j = 0; j < cols; j++) { const p = lv(j, an.peak); if (p - DB_FLOOR < .5) continue; const x0 = snap(j * bw), x1 = snap((j + 1) * bw - gap); ctx.fillRect(x0, snap(y(p) - 2), Math.max(1 / dpr, x1 - x0), Math.max(1, 1.5 * dpr) / dpr); }
      }
      if (axes) {
        ctx.textBaseline = "top"; ctx.fillStyle = "rgba(255,255,255,.14)";
        for (const f of frequencies()) ctx.fillRect(snap(xOf(f) * plotW), base + 1, 1 / dpr, 3);
        ctx.fillStyle = "#62666c"; for (const l of labels) ctx.fillText(l.text, l.x, base + 8);
        ctx.fillText("Hz", plotW + 11, base + 8);
      }
      readoutFor(n);
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!activeRef.current) return; // covered by another view: no analysis, no drawing
      if (F_MAX !== maxHz) layout();
      engine.tick(now);
      if (field) { // ease the inspection scale in and out
        const dt = lastT ? Math.min(.1, (now - lastT) / 1000) : 0; lastT = now;
        const target = hover !== null || inside || document.activeElement === el ? 1 : 0, next = insp + (target - insp) * (1 - Math.exp(-dt * 9));
        if (Math.abs(next - insp) > .002) { insp = Math.abs(target - next) < .004 ? target : next; dirty = true; }
        el.parentElement?.classList.toggle("is-inspecting", target === 1);
      }
      if (dirty || drawn !== engine.version) { dirty = false; drawn = engine.version; draw(); }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); if (interactive) { el.removeEventListener("pointermove", move); el.removeEventListener("pointerenter", enter); el.removeEventListener("pointerleave", leave); el.removeEventListener("keydown", key); el.removeEventListener("blur", blur); } };
  }, [axes, interactive, variant]);

  const togglePeaks = () => { engine.setPeaks(!peaks); setPeaks(!peaks); };
  const simulated = !native && environment.fft.kind === "simulated";
  const head = variant !== "edge" && <header className="an-head">
    <span ref={readout} className="an-readout" aria-hidden="true"><b /><span /><span /><span /><em /></span>
    <span className="an-tools">
      <span className="an-source" title={simulated ? "No audio engine is connected. Bars show a deterministic synthetic signal rendered into FFT bins — not a measurement of this file." : undefined}>{simulated ? `Simulated signal · FFT ${environment.fft.fftSize}` : environment.fft.sampleRate ? `Native FFT · ${khz(environment.fft.sampleRate)}` : "Native FFT"}</span>
      <button className={`an-peak ${peaks ? "is-on" : ""}`} onClick={togglePeaks} aria-pressed={peaks}><i aria-hidden="true" />Peak hold</button>
      {onExpand && <button className="an-peak an-expand" onClick={onExpand} aria-expanded={!!expanded}>{expanded ? "Compact" : "Expand"}</button>}
    </span>
  </header>;
  return <section className={`analyser an-${variant}`} aria-label="Spectrum analyser">
    {head}
    <div ref={plot} className="an-plot" tabIndex={interactive ? 0 : -1} role="img" aria-label={native ? "Native output spectrum, 40 measured bands. Arrow keys inspect bands." : `Frequency spectrum, 20 Hz to 20 kHz, 0 to −60 dB${simulated ? ", simulated signal" : ""}.${interactive ? " Arrow keys inspect bands; Shift+Arrow moves an octave." : ""}`}><canvas ref={canvas} /></div>
  </section>;
}
