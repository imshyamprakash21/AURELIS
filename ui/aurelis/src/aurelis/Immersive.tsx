import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Cover, PlayGlyph } from "./Cover";
import { environment, playback } from "./audio";
import { formatTime, type Track } from "./library";
import { Lyrics, resolutionOf } from "./NowPlaying";
import Analyser from "./Analyser";

type Props = {
  canNext: boolean; canPrev: boolean; canSeek: boolean;
  track: Track; playing: boolean; elapsed: number; closing: boolean; origin: RefObject<HTMLElement | null>;
  onToggle: () => void; onPrev: () => void; onNext: () => void; onSeek: (t: number) => void; onExit: () => void; onClosed: () => void;
};
type View = "atmosphere" | "spectrum";
const DURATION = 900, VIEW_KEY = "aurelis.immersive.view";
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Transform that places `el` (laid out at `to`) exactly over `from`; transform-origin is the top-left corner. */
const flip = (from: DOMRect, to: DOMRect) => `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})`;

/**
 * Immersive Mode — the album's environment. One stage holds the suspended artwork, cinematic lyrics and an
 * optional spectral field; Atmosphere and Spectrum are two arrangements of that same stage, so switching never
 * remounts the lyrics or touches playback. The environment is driven by the shared analysis state
 * (smoothed, clamped) and settles when playback pauses.
 */
export default function Immersive({ canNext, canPrev, canSeek, track, playing, elapsed, closing, origin, onToggle, onPrev, onNext, onSeek, onExit, onClosed }: Props) {
  const root = useRef<HTMLDivElement>(null), art = useRef<HTMLDivElement>(null), current = useRef(track); current.current = track;
  const [view, setView] = useState<View>(() => { try { return localStorage.getItem(VIEW_KEY) === "spectrum" ? "spectrum" : "atmosphere"; } catch { return "atmosphere"; } });
  const [fieldMounted, setFieldMounted] = useState(view === "spectrum");
  // artwork crossfade on track change (adjusting state during render, so the new face never flashes in uncovered)
  const [faces, setFaces] = useState<{ cur: Track; prev: Track | null }>({ cur: track, prev: null });
  if (faces.cur.id !== track.id) setFaces({ cur: track, prev: faces.cur });
  useEffect(() => { if (!faces.prev) return; const t = window.setTimeout(() => setFaces((f) => ({ ...f, prev: null })), 1000); return () => window.clearTimeout(t); }, [faces.prev]);

  useEffect(() => { // the spectral field stays mounted while it collapses
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* storage unavailable */ }
    if (view === "spectrum") { setFieldMounted(true); return; }
    const t = window.setTimeout(() => setFieldMounted(false), environment.reduced ? 0 : 750); return () => window.clearTimeout(t);
  }, [view]);

  useLayoutEffect(() => { // enter: the artwork starts where the standard player's artwork is
    const el = art.current!; let raf = 0;
    el.style.transition = "none"; el.style.transform = "";
    const from = origin.current?.getBoundingClientRect(), to = el.getBoundingClientRect();
    if (from && from.width && to.width && !environment.reduced) {
      el.style.transform = flip(from, to); el.getBoundingClientRect();
      raf = requestAnimationFrame(() => { el.style.transition = ""; el.style.transform = ""; });
    } else el.style.transition = "";
    root.current?.focus({ preventScroll: true });
    const top = document.querySelector(".topbar"); top?.setAttribute("inert", "");
    return () => { cancelAnimationFrame(raf); top?.removeAttribute("inert"); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // exit: the same path in reverse, then hand back to the standard player
    if (!closing) return;
    const el = art.current, to = origin.current?.getBoundingClientRect();
    if (el && to && to.width && !environment.reduced) {
      const current = getComputedStyle(el).transform;
      el.style.transition = "none"; el.style.transform = ""; const base = el.getBoundingClientRect();
      el.style.transform = current === "none" ? "" : current; el.getBoundingClientRect();
      el.style.transition = ""; el.style.transform = flip(to, base);
    }
    const t = window.setTimeout(onClosed, environment.reduced ? 260 : DURATION);
    return () => window.clearTimeout(t);
  }, [closing]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // the living environment: one loop, a handful of custom properties, no React updates
    const el = root.current!, a = art.current!; let raf = 0, last = performance.now();
    let low = 0, mid = 0, high = 0, beat = 0, motion = playback.playing ? 1 : 0, phase = (current.current.id.length * 7.3) % 50, px = 0, py = 0, tx = 0, ty = 0;
    const follow = (cur: number, target: number, dt: number, attack: number, release: number) => cur + (target - cur) * (1 - Math.exp(-dt * (target > cur ? attack : release)));
    const written = new Map<string, string>(); // write a custom property only when its rounded value changes
    const put = (name: string, value: string) => { if (written.get(name) !== value) { written.set(name, value); el.style.setProperty(name, value); } };
    const point = (e: PointerEvent) => { tx = (e.clientX / innerWidth - .5) * 2; ty = (e.clientY / innerHeight - .5) * 2; };
    el.addEventListener("pointermove", point);
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(.1, Math.max(0, (t - last) / 1000)); last = t;
      const r = environment.spectrum.response, f = environment.frame, still = environment.reduced, k = still ? .35 : 1;
      const rect = a.getBoundingClientRect(); // read before writing: the light falloff follows the artwork
      low = follow(low, clamp01(r.pressure), dt, 2.2, .8);                          // lows → slow atmospheric pressure
      mid = follow(mid, clamp01(r.body), dt, 2.6, 1.1);                             // mids → environmental illumination
      high = follow(high, clamp01((r.highlight + r.sparkle) * .5), dt, 5, 2.2);     // highs → fine detail
      beat = follow(beat, clamp01(f.onset) * (still ? 0 : .7), dt, 16, 3.4);        // onsets → brief emphasis
      motion = follow(motion, playback.playing ? 1 : 0, dt, .9, .55);               // playing moves the scene; pause lets it come to rest
      phase += dt * motion * (still ? .08 : 1) * (.5 + current.current.profile.motion * .6);  // track metadata sets the tempo of drift
      if (!still) { px = follow(px, tx, dt, 2.4, 2.4); py = follow(py, ty, dt, 2.4, 2.4); } else { px = py = 0; }
      const w = innerWidth, h = innerHeight;
      put("--ax", `${(rect.left + rect.width / 2).toFixed(0)}px`); put("--ay", `${(rect.top + rect.height / 2).toFixed(0)}px`); put("--aw", `${rect.width.toFixed(0)}px`);
      put("--im-low", (low * k).toFixed(2)); put("--im-mid", (mid * k).toFixed(2)); put("--im-high", (high * k).toFixed(2)); put("--im-beat", beat.toFixed(2));
      put("--c1", `${(Math.sin(phase * .23) * w * .03 - px * 16).toFixed(0)}px ${(Math.cos(phase * .17) * h * .025 - py * 10).toFixed(0)}px`);
      put("--c2", `${(Math.cos(phase * .19 + 1.7) * w * .035 - px * 26).toFixed(0)}px ${(Math.sin(phase * .13 + .6) * h * .03 - py * 16).toFixed(0)}px`);
      put("--c3", `${(Math.sin(phase * .11 + 2.9) * w * .02 - px * 8).toFixed(0)}px ${(Math.cos(phase * .21 + 2.2) * h * .02 - py * 6).toFixed(0)}px`);
      put("--float", `${(px * 7).toFixed(1)}px ${(py * 5).toFixed(1)}px`);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); el.removeEventListener("pointermove", point); };
  }, []);

  useEffect(() => { // calm during passive listening; any pointer or keyboard activity brings the chrome forward
    const el = root.current!; let t = 0;
    const wake = () => { el.classList.add("is-awake"); window.clearTimeout(t); t = window.setTimeout(() => el.classList.remove("is-awake"), 3200); };
    const key = (e: KeyboardEvent) => { if (e.key.toLowerCase() === "v" && !(e.target instanceof HTMLInputElement) && !e.metaKey && !e.ctrlKey) setView((v) => (v === "spectrum" ? "atmosphere" : "spectrum")); };
    wake(); const evs = ["pointermove", "pointerdown", "keydown", "focusin", "wheel"] as const;
    evs.forEach((e) => el.addEventListener(e, wake, { passive: true })); el.addEventListener("keydown", key);
    return () => { window.clearTimeout(t); evs.forEach((e) => el.removeEventListener(e, wake)); el.removeEventListener("keydown", key); };
  }, []);

  const remaining = Math.max(0, track.duration - elapsed), simulated = import.meta.env.MODE !== "native" && environment.fft.kind === "simulated";
  return <div ref={root} className={`imv view-${view} ${playing ? "is-playing" : "is-paused"} ${closing ? "is-closing" : ""}`} role="dialog" aria-modal="true" aria-label={`Immersive: ${track.title}`} tabIndex={-1}>
    <div className="imv-env" aria-hidden="true">
      <i className="imv-base" /><i className="imv-cloud c1" /><i className="imv-cloud c2" /><i className="imv-cloud c3" />
      <i className="imv-halo" /><i className="imv-beam" /><i className="imv-grain" /><i className="imv-veil" />
    </div>

    <header className="imv-top">
      <button className="imv-link" onClick={onExit}><span aria-hidden="true">←</span> Now Playing <kbd>Esc</kbd></button>
      <div className="imv-views" role="group" aria-label="Presentation (V)">
        <button aria-pressed={view === "atmosphere"} onClick={() => setView("atmosphere")}>Atmosphere</button>
        <button aria-pressed={view === "spectrum"} onClick={() => setView("spectrum")}>Spectrum</button>
      </div>
      <p className="imv-format"><b className={track.format.lossless ? "is-lossless" : ""}>{track.format.container}</b> {resolutionOf(track)}{simulated && <span className="imv-sim" title="No audio engine is connected: the environment's light and the spectrum follow a deterministic simulated signal, not a measurement of this file.">Simulated signal</span>}</p>
    </header>

    <main className="imv-stage">
      <figure className="imv-anchor">
        <div className="imv-float">
          <div ref={art} className="imv-art">
            <i className="imv-edge" aria-hidden="true" />
            {faces.prev && <div key={faces.prev.id} className="imv-face is-leaving" aria-hidden="true"><Cover track={faces.prev} large /></div>}
            <div key={faces.cur.id} className={`imv-face ${faces.prev ? "is-entering" : ""}`}><Cover track={track} large /></div>
            <i className="imv-rim" aria-hidden="true" />
          </div>
        </div>
        <figcaption><strong>{track.title}</strong><span>{track.artist}<i aria-hidden="true">·</i>{track.album}</span></figcaption>
      </figure>
      <div className="imv-lyrics"><Lyrics track={track} onSeek={onSeek} variant="immersive" /></div>
      <div className="imv-field" aria-hidden={view !== "spectrum"} inert={view !== "spectrum"}>{fieldMounted && <Analyser variant="field" />}</div>
    </main>

    <div className="imv-dock-row">
      <div className="imv-dock" role="group" aria-label="Playback controls">
        <button className="ctl" disabled={!canPrev} onClick={onPrev} aria-label="Previous track"><span className="skip-glyph is-prev" /></button>
        <button className="ctl ctl-play" onClick={onToggle} aria-label={playing ? "Pause" : "Play"}><PlayGlyph playing={playing} /></button>
        <button className="ctl" disabled={!canNext} onClick={onNext} aria-label="Next track"><span className="skip-glyph" /></button>
        <time>{formatTime(elapsed)}</time>
        <input disabled={!canSeek || !track.duration} aria-label="Seek" type="range" min="0" max={track.duration} step=".1" value={elapsed} onChange={(e) => onSeek(Number(e.target.value))} style={{ "--p": `${(elapsed / (track.duration || 1)) * 100}%` } as React.CSSProperties} aria-valuetext={`${formatTime(elapsed)} of ${formatTime(track.duration)}`} />
        <time>{track.duration ? `−${formatTime(remaining)}` : "—"}</time>
      </div>
    </div>
  </div>;
}
