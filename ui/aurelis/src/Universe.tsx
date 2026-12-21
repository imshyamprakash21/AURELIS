import { useEffect, useMemo, useRef, useState } from "react";
import { affinity, type Track } from "./aurelis/library";
import { Cover, PlayGlyph } from "./aurelis/Cover";
import { AurelisMark } from "./aurelis/Logo";
import { environment, rgba } from "./aurelis/audio";
import { spectralProfile, type SpectralProfile } from "./aurelis/spectrum";

type Kind = "track" | "album" | "artist";
type Planet = { key: string; kind: Kind; title: string; sub: string; track: Track; members: Track[]; strength: number; ring: number; speed: number; size: number };
type Body = { a: number; r: number; b: number; s: number; pull: number; x: number; y: number };

const TAU = Math.PI * 2;
export const CORE_MARK = 70; // AURELIS center symbol (px); the opening lands at this size
const FOCUS_ANGLE = -0.52; // upper right: the region the field turns a search result toward
const RING_FRACTIONS = [0.4, 0.67, 0.94];
const RING_SPEEDS = [0.05, 0.032, 0.019]; // radians per second, calm by design
const BASE_TILT = 0.56;
const SAVE_KEY = "aurelis-universe-v2";
const wrap = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));
const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

// Long-lived engine state outside React, so leaving for Now Playing and returning keeps the orbit continuous.
const engine = {
  bodies: new Map<string, Body>(),
  rot: 0, impulse: 0, energy: 0, mounted: false, hoverKey: null as string | null, idTarget: null as null | { key: string; x: number; y: number; rad: number; f: number; sw: number }, hoverAmt: 0, hov: new Map<string, Hover>(), ptr: { x: 0, y: 0 }, ringHov: [0, 0, 0, 0], field: null as HTMLElement | null, curA: -2.2, curPos: { x: 0, y: 0 }, dragTilt: 0, tilt: BASE_TILT,
  center: { x: 0, y: 0 }, centerOffset: { x: 0, y: 0 },
  w: 0, h: 0, R: 1, reduced: false, starsDirty: true, t: 0,
  focusKey: null as string | null,
  ox: 0, oy: 0, mx: 0, my: 0, pmx: 0, pmy: 0,
  // The library as a deep field: three depth layers, each star with its own slow drift vector.
  stars: (() => { const out: { x: number; y: number; z: number; size: number; alpha: number; vx: number; vy: number; tw: number; ts: number }[] = [];
    if (import.meta.env.MODE === "native") return out;
    const layers = [{ n: 2800, z: .18, size: .55, a: [.05, .2] }, { n: 560, z: .5, size: .9, a: [.14, .36] }, { n: 90, z: 1, size: 1.3, a: [.28, .55] }];
    // Low-frequency "dust" field: distant stars are partly veiled by darkness, so the sky has structure instead of uniform noise.
    const veil = (x: number, y: number) => { const v = Math.sin(x * 5.1 + 1.3) * Math.cos(y * 4.3 - .7) + Math.sin(x * 11.7 - y * 9.1) * .5; return .35 + .65 * Math.min(1, Math.max(0, (v + 1.2) / 2.4)); };
    let i = 0; for (const L of layers) for (let k = 0; k < L.n; k++, i++) { const r = (n: number) => { const v = Math.sin(i * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); };
      const dir = r(6) * TAU, sp = (.0005 + r(7) * .0012) * (.4 + L.z), x = r(1), y = r(2); out.push({ x, y, z: L.z, size: L.size * (.8 + r(5) * .5), alpha: (L.a[0] + r(4) * (L.a[1] - L.a[0])) * (L.z < .3 ? veil(x, y) : 1), vx: Math.cos(dir) * sp, vy: Math.sin(dir) * sp * .6, tw: r(8) * TAU, ts: .3 + r(9) * 1.2 }); }
    return out; })(),
};
try { const saved = JSON.parse(import.meta.env.MODE === "native" ? "{}" : localStorage.getItem(SAVE_KEY) || "{}"); if (typeof saved.rot === "number") engine.rot = saved.rot; if (typeof saved.focusKey === "string") engine.focusKey = saved.focusKey; if (saved.angles) Object.entries(saved.angles as Record<string, number>).forEach(([k, a]) => engine.bodies.set(k, { a, r: -1, b: 0, s: 1, pull: 0, x: 0, y: 0 })); } catch { /* optional */ }

// Hover lives in the engine, not React: pointer events set one key; the frame loop eases every body toward it.
const specCache = new Map<string, SpectralProfile>();
const planetSpec = (t: Track) => { let v = specCache.get(t.id); if (!v) { v = spectralProfile(t); specCache.set(t.id, v); } return v; };
type Hover = { a: number; f: number; h: number; px: number; py: number; sw: number; ang: number };
// Layers with their own tempi: awareness (fast), approach (main), atmosphere (lags), light sweep (one pass per approach).
const hoverEase = (key: string, dt: number) => {
  let v = engine.hov.get(key); const on = engine.hoverKey === key;
  if (!v) { if (!on) return null; v = { a: 0, f: 0, h: 0, px: 0, py: 0, sw: 0, ang: Math.atan2(engine.ptr.y, engine.ptr.x) }; engine.hov.set(key, v); }
  const e = (rate: number) => 1 - Math.exp(-dt * rate), t = on ? 1 : 0;
  v.a += (t - v.a) * e(on ? 26 : 9); v.f += (t - v.f) * e(on ? 11 : 7.5); v.h += (t - v.h) * e(on ? 5.5 : 6.5);
  if (v.a > .45 || v.sw > 0) v.sw = Math.min(1, v.sw + dt / .75); // the sweep, once started, always completes
  v.px += ((on ? engine.ptr.x : 0) - v.px) * e(8); v.py += ((on ? engine.ptr.y : 0) - v.py) * e(8);
  if (!on && v.a < .002 && v.f < .002 && v.h < .002 && v.sw >= 1) { engine.hov.delete(key); return null; }
  return v;
};
/** Writes the focus look onto a body. Never touches its orbital position: only scale, light and atmosphere. */
const paintHover = (el: HTMLElement, v: Hover | null, eff: number, depth: number) => {
  if (!v) { if (el.dataset.hv) { delete el.dataset.hv; for (const n of ["--hov", "--halo", "--aware", "--ppx", "--ppy", "--swA"]) el.style.setProperty(n, "0"); } return 1; }
  el.dataset.hv = "1";
  const ease = 1 - Math.pow(1 - v.sw, 3), swA = Math.sin(Math.PI * v.sw) * .5 * Math.max(v.f, v.a);
  el.style.setProperty("--hov", v.f.toFixed(3)); el.style.setProperty("--halo", v.h.toFixed(3)); el.style.setProperty("--aware", v.a.toFixed(3));
  el.style.setProperty("--ppx", v.px.toFixed(3)); el.style.setProperty("--ppy", v.py.toFixed(3));
  el.style.setProperty("--swAng", `${(v.ang * 180 / Math.PI + 180).toFixed(1)}deg`); el.style.setProperty("--swX", `${(-110 + ease * 220).toFixed(1)}%`); el.style.setProperty("--swA", swA.toFixed(3));
  el.style.setProperty("--lx", `${50 - Math.cos(eff) * 30 * (1 - v.f * .5) + v.px * 14 * v.f}%`); el.style.setProperty("--ly", `${50 - depth * 30 * (1 - v.f * .5) + v.py * 14 * v.f}%`);
  return 1 + v.a * .025 + v.f * .125; // ~1.15: closer, not bigger
};

/** The one identity lockup. Placed from the body's computed position on the clearest side; content swaps only when invisible. */
const identity = { last: null as null | { key: string; x: number; y: number; rad: number }, el: null as HTMLDivElement | null, shown: null as string | null, op: 0, side: "r", text: new Map<string, [string, string]>() };
const lockupSide = (x: number, y: number, rad: number, w: number, h: number, self: string) => {
  const gap = 16, cands: [string, number, number][] = [["r", x + rad + gap, y - h / 2], ["l", x - rad - gap - w, y - h / 2], ["t", x - w / 2, y - rad - gap - h], ["b", x - w / 2, y + rad + gap]];
  const circles: [number, number, number][] = [[engine.center.x, engine.center.y, 64]];
  engine.bodies.forEach((b, k) => { if (k !== self) circles.push([b.x, b.y, 34]); });
  if (self !== "current") circles.push([engine.curPos.x, engine.curPos.y, 48]);
  const ui: [number, number, number, number][] = [[0, 0, engine.w, 72]]; // navigation band
  for (const sel of [".orbit-search", ".field-intro", ".emergence"]) { const n = document.querySelector<HTMLElement>(sel); if (n) { const r = n.getBoundingClientRect(); ui.push([r.left - engine.ox, r.top - engine.oy, r.width, r.height]); } }
  let best = "r", bestCost = Infinity;
  for (const [side, lx, ly] of cands) {
    let cost = 0;
    for (const [cx, cy, cr] of circles) { const nx = Math.max(lx, Math.min(cx, lx + w)), ny = Math.max(ly, Math.min(cy, ly + h)), d = Math.hypot(cx - nx, cy - ny); if (d < cr) cost += (cr - d) * 4; }
    for (const [ux, uy, uw, uh] of ui) { const ox = Math.max(0, Math.min(lx + w, ux + uw) - Math.max(lx, ux)), oy = Math.max(0, Math.min(ly + h, uy + uh) - Math.max(ly, uy)); cost += ox * oy * .2; }
    cost += Math.max(0, 24 - lx) * 20 + Math.max(0, lx + w - engine.w + 24) * 20 + Math.max(0, 80 - ly) * 20 + Math.max(0, ly + h - engine.h + 24) * 20;
    if (side === "t" || side === "b") cost += 6; // slight preference for beside
    if (cost < bestCost) { bestCost = cost; best = side; }
  }
  return best;
};
const pointerAt = (e: React.PointerEvent<HTMLElement>) => { const r = e.currentTarget.getBoundingClientRect(); engine.ptr = { x: Math.max(-1, Math.min(1, (e.clientX - r.left) / r.width * 2 - 1)), y: Math.max(-1, Math.min(1, (e.clientY - r.top) / r.height * 2 - 1)) }; };
const setHover = (key: string | null, el?: Element | null) => { document.querySelectorAll(".is-hover").forEach((n) => n.classList.remove("is-hover")); engine.hoverKey = key; if (key && el) el.classList.add("is-hover"); };
const unHover = (key: string) => { if (engine.hoverKey === key) setHover(null); };
// Both renderers share the approved approach, light sweep and pointer parallax.
export const approach = {
  paintHover, hoverEase, pointerAt, setHover, unHover,
  retain(keys: Set<string>) {
    for (const key of engine.hov.keys()) if (!keys.has(key)) engine.hov.delete(key);
    if (engine.hoverKey && !keys.has(engine.hoverKey)) setHover(null);
  },
};
const initials = (name: string) => name.split(" ").map((p) => p[0]).join("");

function buildSystem(center: Track, tracks: Track[]): Planet[] {
  const albumKey = (t: Track) => t.native ? JSON.stringify([t.artist, t.album]) : t.album;
  const albums = [...new Set(tracks.filter(t => t.album !== "Unknown album").map(albumKey))];
  const artists = [...new Set(tracks.map(t => t.artist).filter(name => name !== "Unknown artist"))];
  const group = (members: Track[], bonus: number) => Math.min(.95, Math.max(...members.filter((m) => m.id !== center.id).map((m) => affinity(center, m)), .15) + bonus);
  const list: Omit<Planet, "ring" | "speed" | "size">[] = [
    ...tracks.filter((t) => t.id !== center.id).map((t) => ({ key: `track:${t.id}`, kind: "track" as Kind, title: t.title, sub: t.artist, track: t, members: [t], strength: affinity(center, t) })),
    ...albums.map((album) => { const members = tracks.filter((t) => albumKey(t) === album); return { key: `album:${album}`, kind: "album" as Kind, title: members[0].album, sub: `${members[0].artist} · album`, track: members[0], members, strength: group(members, album === albumKey(center) ? .18 : 0) }; }),
    ...artists.map((artist) => { const members = tracks.filter((t) => t.artist === artist); return { key: `artist:${artist}`, kind: "artist" as Kind, title: artist, sub: `${members.length} local recording${members.length > 1 ? "s" : ""}`, track: members[0], members, strength: group(members, artist === center.artist ? .2 : 0) }; }),
  ];
  return list.sort((a, b) => b.strength - a.strength).map((p, i) => {
    const ring = i < 5 ? 0 : i < 11 ? 1 : 2;
    const base = p.kind === "artist" ? 34 : p.kind === "album" ? 52 : 44;
    return { ...p, ring, speed: RING_SPEEDS[ring] * (0.9 + (i % 3) * 0.08), size: base * [1.12, .92, .74][ring] };
  });
}

const related = (a: Planet, b: Planet) => {
  if (a.key === b.key) return 1;
  const shared = a.members.some((m) => b.members.some((n) => n.id === m.id || n.album === m.album || n.artist === m.artist));
  return shared ? .9 : Math.max(...a.members.flatMap((m) => b.members.map((n) => affinity(m, n)))) > .62 ? .55 : 0;
};

function search(query: string, planets: Planet[], center: Track) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits: { key: string; label: string; kind: Kind | "center"; score: number }[] = [];
  const score = (text: string) => { const t = text.toLowerCase(); return t === q ? 3 : t.startsWith(q) ? 2 : t.includes(q) ? 1 : 0; };
  if (score(center.title)) hits.push({ key: "center", label: center.title, kind: "center", score: score(center.title) + .5 });
  planets.forEach((p) => { const s = score(p.title), via = p.kind === "track" ? Math.max(score(p.track.artist), score(p.track.album)) * .4 : 0; if (s || via) hits.push({ key: p.key, label: p.title, kind: p.kind, score: (s || via) + (p.kind === "track" ? .3 : p.kind === "album" ? .2 : .1) }); });
  return hits.sort((a, b) => b.score - a.score).slice(0, 6);
}

export default function Universe({ status, track, tracks, playing, onPlay, onOpen, onQuery, total }: { status?: string; tracks: Track[]; onQuery?: (q: string) => void; total?: number; track: Track; playing: boolean; onPlay: (t: Track) => void; onOpen: (t: Track) => void }) {
  const planets = useMemo(() => buildSystem(track, tracks), [track, tracks]);
  const [focusKey, setFocusKey] = useState<string | null>(() => engine.focusKey);
  const [query, setQuery] = useState("");
  const [phase, setPhase] = useState("");
  useEffect(() => { onQuery?.(query); }, [query, onQuery]);
  const history = useRef<(string | null)[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const centerRef = useRef<HTMLButtonElement>(null);
  const glowRef = useRef<HTMLSpanElement>(null);
  const linksRef = useRef<HTMLCanvasElement>(null);
  const coreRef = useRef<HTMLDivElement>(null), curRingRef = useRef<HTMLDivElement>(null);
  const ringRefs = useRef<(HTMLDivElement | null)[]>([]);
  const els = useRef(new Map<string, HTMLButtonElement>());
  const live = useRef({ planets, focusKey, playing, bpm: 90, prevCenter: track.id });
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);
  const focus = planets.find((p) => p.key === focusKey) ?? null;
  const hits = useMemo(() => search(query, planets, track), [query, planets, track]);

  live.current.planets = planets; live.current.focusKey = focus ? focusKey : null; live.current.playing = playing;
  live.current.bpm = track.bpm;

  // Gravitational migration: the old center enters orbit, the new center drifts in from where it was orbiting.
  useEffect(() => {
    const prev = live.current.prevCenter;
    if (prev === track.id) return;
    const arriving = engine.bodies.get(`track:${track.id}`);
    if (arriving && engine.w) engine.centerOffset = { x: arriving.x - engine.curPos.x, y: arriving.y - engine.curPos.y };
    engine.bodies.delete(`track:${track.id}`);
    engine.bodies.set(`track:${prev}`, { a: arriving ? Math.atan2(arriving.y - engine.center.y, arriving.x - engine.center.x) - engine.rot + Math.PI : Math.random() * TAU, r: 0, b: 1, s: 1.3, pull: 0, x: 0, y: 0 });
    live.current.prevCenter = track.id;
    if (focusKey === `track:${track.id}`) setFocusKey(null);
  }, [track.id, focusKey]);

  useEffect(() => {
    engine.focusKey = live.current.focusKey;
    if (track.native) return;
    const angles: Record<string, number> = {}; engine.bodies.forEach((b, k) => { angles[k] = b.a; });
    localStorage.setItem(SAVE_KEY, JSON.stringify({ rot: engine.rot, focusKey: live.current.focusKey, angles }));
  }, [focusKey, track.id]);

  useEffect(() => {
    if (!track.native) return;
    const visible = new Set(planets.map(p => p.key));
    for (const key of engine.bodies.keys()) if (!visible.has(key)) engine.bodies.delete(key);
    for (const key of engine.hov.keys()) if (!visible.has(key)) engine.hov.delete(key);
    if (specCache.size > 64) specCache.clear();
  }, [planets, track.native]);

  useEffect(() => () => setHover(null), []);
  // Identity text for the lockup: one title, one quiet line. Kept outside React's render path.
  identity.text = new Map([["current", [track.title, `${track.artist} · ${track.album} · now playing`]], ...planets.map((p) => [p.key, [p.title,
    p.kind === "track" ? `${p.track.artist} · ${p.track.album} · ${["inner", "middle", "outer"][p.ring]} orbit`
    : p.kind === "album" ? `${p.track.artist} · album · ${["inner", "middle", "outer"][p.ring]} orbit`
    : `artist · ${p.members.length} recording${p.members.length > 1 ? "s" : ""}`]] as [string, [string, string]])]);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => { engine.reduced = mq.matches; engine.starsDirty = true; };
    sync(); mq.addEventListener("change", sync);
    const field = fieldRef.current!, canvas = canvasRef.current!, ctx = canvas.getContext("2d")!;
    engine.mounted = true; engine.field = field;
    const resize = () => {
      // Layout size (clientWidth/Height), NOT getBoundingClientRect: the Universe's entry animation scales the field,
      // and measuring a scaled rect shifted the orbit origin ~4% right of the symbol.
      const rect = { width: field.clientWidth, height: field.clientHeight }, dpr = Math.min(2, window.devicePixelRatio || 1);
      engine.w = rect.width; engine.h = rect.height; engine.center = { x: rect.width / 2, y: rect.height / 2 };
      engine.R = Math.min(rect.width * .42, rect.height * .82);
      canvas.width = rect.width * dpr; canvas.height = rect.height * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); engine.starsDirty = true;
    };
    const observer = new ResizeObserver(resize); observer.observe(field); resize();
    // The Universe never zooms: block page pinch-zoom (ctrl+wheel) over the field, and ignore ordinary wheel input.
    const wheel = (e: WheelEvent) => { if (e.ctrlKey) e.preventDefault(); };
    field.addEventListener("wheel", wheel, { passive: false });
    const gesture = (e: Event) => e.preventDefault();
    window.addEventListener("wheel", wheel, { passive: false }); document.addEventListener("gesturestart", gesture);
    const look = (e: PointerEvent) => { engine.mx = e.clientX / innerWidth - .5; engine.my = e.clientY / innerHeight - .5; }; window.addEventListener("pointermove", look);
    field.addEventListener("gesturestart", gesture); field.addEventListener("gesturechange", gesture);

    let raf = 0, last = performance.now(), saveClock = 0;
    const frame = (now: number) => {
      const dt = Math.min(.05, (now - last) / 1000); last = now;
      const reduced = engine.reduced, motion = reduced ? .08 : 1, k = (rate: number) => ease(dt, rate);
      engine.t += dt * motion;
      const { planets: list, focusKey: fk, playing: isPlaying, bpm } = live.current;
      const focusPlanet = fk ? list.find((p) => p.key === fk) : undefined;
      engine.impulse *= Math.exp(-dt * 1.3);
      const af = environment.frame; engine.energy += ((isPlaying ? af.rms : 0) - engine.energy) * k(1.2);
      const drive = motion * (1 + engine.energy * .7); // music gently quickens the orbits
      if (!drag.current) engine.dragTilt += (0 - engine.dragTilt) * k(1.6);
      engine.tilt += (BASE_TILT + engine.dragTilt - engine.tilt) * k(3);
      engine.centerOffset.x += (0 - engine.centerOffset.x) * k(1.1); engine.centerOffset.y += (0 - engine.centerOffset.y) * k(1.1);

      for (const p of list) {
        let b = engine.bodies.get(p.key);
        if (!b) { b = { a: (p.ring * 2.1 + list.indexOf(p) * 2.39996) % TAU, r: -1, b: 0, s: 1, pull: 0, x: 0, y: 0 }; engine.bodies.set(p.key, b); }
        if (b.r < 0 || engine.starsDirty) b.r = engine.R * RING_FRACTIONS[p.ring]; // on its orbit from the first frame, and after every resize
        b.a = (b.a + (p.speed * drive + engine.impulse * (1.15 - p.ring * .2)) * dt) % TAU;
      }
      // Gentle separation so planets sharing a ring never stack.
      if (!reduced || engine.starsDirty) for (const p of list) for (const q of list) {
        if (p === q || p.ring !== q.ring) continue;
        const bp = engine.bodies.get(p.key)!, bq = engine.bodies.get(q.key)!, d = wrap(bp.a - bq.a), min = .62 - p.ring * .14;
        if (Math.abs(d) < min) bp.a += Math.sign(d || 1) * (min - Math.abs(d)) * (reduced ? .5 : dt * .8);
      }
      const fb = focusPlanet && engine.bodies.get(focusPlanet.key);
      if (fb) engine.rot += wrap(FOCUS_ANGLE - fb.a - engine.rot) * k(.9);
      const focusEff = fb ? fb.a + engine.rot : 0;
      const { x: cx, y: cy } = engine.center;

      engine.ringHov = [0, 0, 0, 0]; engine.idTarget = null;
      for (const p of list) {
        const b = engine.bodies.get(p.key)!, el = els.current.get(p.key);
        const rel = focusPlanet ? related(focusPlanet, p) : 0, isFocus = focusPlanet?.key === p.key;
        b.pull += ((isFocus ? 0 : rel) - b.pull) * k(1.1);
        const ringR = engine.R * RING_FRACTIONS[p.ring];
        // Radius is the orbit. Only a migrating body (old current track entering orbit) eases toward it; focus gathers bodies along their orbits, never off them.
        b.r = Math.abs(ringR - b.r) < .5 ? ringR : b.r + (ringR - b.r) * k(1.4);
        const eff = b.a + engine.rot + (fb && !isFocus ? wrap(focusEff - (b.a + engine.rot)) * .42 * b.pull : 0);
        const depth = Math.sin(eff);
        b.x = cx + Math.cos(eff) * b.r; b.y = cy + depth * b.r * engine.tilt;
        const bright = focusPlanet ? (isFocus ? 1 : rel > 0 ? .55 + rel * .45 : .18) : .3 + p.strength * .7;
        b.b += (bright - b.b) * k(1.5);
        b.s += ((isFocus ? 1.32 : 1 + (focusPlanet && rel ? .06 : 0)) - b.s) * k(2);
        if (el) {
          const hs = hoverEase(p.key, dt), hv = hs?.f ?? 0;
          const hp = engine.hoverKey && engine.hoverKey !== "current" ? list.find((q) => q.key === engine.hoverKey) : undefined;
          const quiet = engine.hoverAmt * (1 - hv) * (hp && related(hp, p) > .5 ? .04 : .08); // barely: related ~96%, others ~92%
          engine.ringHov[p.ring] = Math.max(engine.ringHov[p.ring], hv);
          el.style.opacity = String(Math.max(.08, Math.min(1, b.b * (.82 + depth * .18) * (1 - quiet) + hv * .35)));
          el.style.zIndex = String(isFocus || hv > .02 ? 300 : Math.round(100 + depth * 60 - p.ring * 10));
          // Light comes from the center (AURELIS): terminator faces away from it. Label hides when the body passes behind the center.
          el.style.setProperty("--lx", `${50 - Math.cos(eff) * 30}%`); el.style.setProperty("--ly", `${50 - depth * 30}%`);
          { const ur = environment.spectrum.response, sp = planetSpec(p.track), wave = .5 + .5 * Math.sin(eff * 2 - engine.t * .22);
            el.style.setProperty("--spec", ((ur.highlight * sp.air * .7 + ur.body * sp.body * .3) * (.35 + wave * .65) * (1 - p.ring * .25)).toFixed(3)); }
          const hScale = paintHover(el, hs, eff, depth); if (hs && engine.hoverKey === p.key) engine.idTarget = { key: p.key, x: b.x, y: b.y, rad: (el.offsetWidth / 2) * b.s * hScale, f: hs.f, sw: hs.sw };
          el.style.transform = `translate3d(${b.x}px, ${b.y}px, 0) translate(-50%, -50%) scale(${b.s * (1 + depth * .07 * (1 - p.ring * .2)) * hScale})`; // the body comes closer, on the same orbit
          el.style.setProperty("--cap", isFocus || depth > -.35 ? "1" : "0");
        }
      }
      const lc = linksRef.current;
      if (lc) {
        const g = lc.getContext("2d")!, dpr = Math.min(2, devicePixelRatio || 1);
        if (lc.width !== Math.round(engine.w * dpr)) { lc.width = Math.round(engine.w * dpr); lc.height = Math.round(engine.h * dpr); }
        g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, engine.w, engine.h); g.lineWidth = .7;
        engine.hov.forEach((v, key) => {
          const b = key === "current" ? null : engine.bodies.get(key), pl = b ? list.find((q) => q.key === key) : null;
          const R0 = key === "current" ? engine.R * .21 : pl ? engine.R * RING_FRACTIONS[pl.ring] : 0; if (!R0) return;
          const end = key === "current" ? Math.atan2((engine.curPos.y - cy) / engine.tilt, engine.curPos.x - cx) : Math.atan2((b!.y - cy) / engine.tilt, b!.x - cx);
          const len = .55 * (1 - Math.pow(1 - v.sw, 2)), strength = Math.max(v.f, v.a) * .32; if (strength < .01) return;
          for (let i = 0; i < 18; i++) { const a0 = end - len * (1 - i / 18), a1 = end - len * (1 - (i + 1) / 18); g.strokeStyle = rgba(environment.light, strength * Math.pow((i + 1) / 18, 1.6)); g.setLineDash([]); g.lineWidth = 1;
            g.beginPath(); g.moveTo(cx + Math.cos(a0) * R0, cy + Math.sin(a0) * R0 * engine.tilt); g.lineTo(cx + Math.cos(a1) * R0, cy + Math.sin(a1) * R0 * engine.tilt); g.stroke(); }
        });
        g.lineWidth = .7;
        for (const p of list) {
          if (p.kind !== "artist") continue; const a = engine.bodies.get(p.key)!;
          const pts = p.members.map((m) => m.id === live.current.prevCenter ? engine.curPos : engine.bodies.get(`track:${m.id}`)).filter(Boolean) as { x: number; y: number }[];
          const lit = focusPlanet && (focusPlanet.key === p.key || related(focusPlanet, p) > .5);
          g.strokeStyle = rgba(environment.light, (lit ? .22 : .07) * Math.min(1, a.b + .2)); g.setLineDash([1.5, 4]);
          for (const q of pts) { g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(q.x, q.y); g.stroke(); }
        }
      }
      { const ur = environment.spectrum.response, fs = fieldRef.current!.style; fs.setProperty("--u-pressure", ur.pressure.toFixed(3)); fs.setProperty("--u-body", ur.body.toFixed(3)); }
      ringRefs.current.forEach((ring, i) => { if (!ring) return; ring.style.setProperty("--oh", engine.ringHov[i].toFixed(3)); const d = engine.R * RING_FRACTIONS[i] * 2; ring.style.width = `${d}px`; ring.style.height = `${d}px`; ring.style.transform = `translate(${cx - d / 2}px, ${cy - d / 2}px) scaleY(${engine.tilt})`; });
      // Current track: the first body around AURELIS, on its own innermost orbit.
      engine.curA = (engine.curA + .045 * drive * dt) % TAU;
      const curR = engine.R * .21, ce = engine.curA + engine.rot * .35, cDepth = Math.sin(ce);
      engine.curPos = { x: cx + Math.cos(ce) * curR, y: cy + cDepth * curR * engine.tilt }; // same center as every other orbit
      engine.hoverAmt += ((engine.hoverKey ? 1 : 0) - engine.hoverAmt) * (1 - Math.exp(-dt * 12));
      const chs = hoverEase("current", dt), chv = chs?.f ?? 0; engine.ringHov[3] = chv;
      if (centerRef.current) centerRef.current.style.opacity = String(1 - engine.hoverAmt * (1 - chv) * .1);
      if (centerRef.current) { centerRef.current.style.transform = `translate3d(${engine.curPos.x + engine.centerOffset.x}px, ${engine.curPos.y + engine.centerOffset.y}px, 0) translate(-50%, -50%) scale(${(1 + cDepth * .05 + (isPlaying ? af.bass * .03 : 0)) * (centerRef.current ? paintHover(centerRef.current, chs, ce, cDepth) : 1)})`; if (!chs) { centerRef.current.style.setProperty("--lx", `${50 - Math.cos(ce) * 30}%`); centerRef.current.style.setProperty("--ly", `${50 - cDepth * 30}%`); } centerRef.current.style.zIndex = String(cDepth > 0 ? 260 : 190); }
      if (chs && engine.hoverKey === "current" && centerRef.current) engine.idTarget = { key: "current", x: engine.curPos.x, y: engine.curPos.y, rad: 25 * (1 + chv * .125), f: chs.f, sw: chs.sw };
      { // identity lockup: fade out before content changes, then place on the clearest side of the actual body position
        const id = identity, n = id.el, tg = engine.idTarget;
        if (n) {
          const want = tg?.key ?? null, ease = (rate: number) => 1 - Math.exp(-dt * rate);
          if (want !== id.shown) { id.op += (0 - id.op) * ease(22); if (id.op < .04 && want) { const t = id.text.get(want); if (t) { n.children[0].textContent = t[0]; n.children[1].textContent = t[1]; } id.shown = want; id.side = ""; } else if (id.op < .04) id.shown = null; }
          else if (tg) id.op += (Math.min(1, Math.max(0, (tg.sw - .15) / .5)) * tg.f - id.op) * ease(14);
          if (id.shown === null) id.op = Math.max(0, id.op - dt * 6);
          const pos = tg && tg.key === id.shown ? tg : id.last;
          if (pos && id.shown) {
            if (!id.side) id.side = lockupSide(pos.x, pos.y, pos.rad, n.offsetWidth, n.offsetHeight, pos.key);
            const w = n.offsetWidth, h = n.offsetHeight, g = 16 + (1 - id.op) * 4; // emerges from the body by a few px
            const [lx, ly] = id.side === "r" ? [pos.x + pos.rad + g, pos.y - h / 2] : id.side === "l" ? [pos.x - pos.rad - g - w, pos.y - h / 2] : id.side === "t" ? [pos.x - w / 2, pos.y - pos.rad - g - h] : [pos.x - w / 2, pos.y + pos.rad + g];
            n.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`; n.dataset.side = id.side; id.last = pos;
          }
          n.style.opacity = id.op.toFixed(3); n.style.setProperty("--id2", Math.min(1, Math.max(0, id.op * 1.4 - .4)).toFixed(3));
        }
      }
      if (curRingRef.current) { curRingRef.current.style.setProperty("--oh", engine.ringHov[3].toFixed(3)); const d = curR * 2; curRingRef.current.style.width = `${d}px`; curRingRef.current.style.height = `${d}px`; curRingRef.current.style.transform = `translate(${cx - d / 2}px, ${cy - d / 2}px) scaleY(${engine.tilt})`; }
      if (coreRef.current) coreRef.current.style.transform = `translate3d(${cx}px, ${cy}px, 0) translate(-50%, -50%)`;
      if (glowRef.current) {
        const ur = environment.spectrum.response; void bpm;
        const beat = ur.pressure * .8 + ur.illumination * .4 - .2; // slow pressure, never a beat-bounce
        glowRef.current.style.opacity = String((isPlaying ? .78 : .5) + beat * .12);
        glowRef.current.style.transform = `translate(-50%, -50%) scale(${1 + ur.pressure * .03})`;
      }
      engine.pmx += (engine.mx - engine.pmx) * k(1.5); engine.pmy += (engine.my - engine.pmy) * k(1.5);
      {
        engine.starsDirty = false;
        ctx.clearRect(0, 0, engine.w, engine.h);
        const tint = rgba(environment.light.map((v) => v * .6 + 235 * .4), 1);
        const par = engine.rot * 14, tiltPar = (engine.tilt - BASE_TILT) * 60;
        const W = engine.w + 40, H = engine.h + 40, T = engine.t;
        for (const s of engine.stars) { // depth-dependent drift + orbital/pointer parallax; near stars move most
          const x = (((s.x * W + s.vx * T * W + par * s.z - engine.pmx * 14 * s.z) % W) + W) % W - 20;
          const y = (((s.y * H + s.vy * T * H + tiltPar * s.z - engine.pmy * 9 * s.z) % H) + H) % H - 20;
          const sk = environment.spectrum.response.sparkle;
          const tw = s.z === .5 ? .86 + .14 * Math.sin(T * s.ts * .6 + s.tw) : s.z < .3 && s.ts > 1.25 ? 1 + sk * .3 * (.5 + .5 * Math.sin(T * 2.1 + s.tw)) : 1; // ~4% of distant stars carry the air
          ctx.globalAlpha = Math.min(1, s.alpha * tw * (1 + (s.z === 1 ? sk * .25 : 0)));
          ctx.fillStyle = s.z === 1 ? tint : s.z === .5 ? "#c3c8cf" : "#8e949c"; ctx.fillRect(x, y, s.size, s.size);
          if (s.z === 1) { ctx.globalAlpha = s.alpha * tw * .08; ctx.fillRect(x - 1.5, y - 1.5, s.size + 3, s.size + 3); }
        }
        ctx.globalAlpha = 1;
      }
      saveClock += dt; if (import.meta.env.MODE !== "native" && saveClock > 4) { saveClock = 0; const angles: Record<string, number> = {}; engine.bodies.forEach((b, key) => { angles[key] = b.a; }); localStorage.setItem(SAVE_KEY, JSON.stringify({ rot: engine.rot, focusKey: live.current.focusKey, angles })); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { engine.mounted = false; engine.field = null; cancelAnimationFrame(raf); observer.disconnect(); mq.removeEventListener("change", sync); field.removeEventListener("wheel", wheel); window.removeEventListener("wheel", wheel); document.removeEventListener("gesturestart", gesture); window.removeEventListener("pointermove", look); field.removeEventListener("gesturestart", gesture); field.removeEventListener("gesturechange", gesture); };
  }, []);

  const focusOn = (key: string | null, label?: string) => {
    if (key === "center") { setFocusKey(null); setPhase(`${label} is already at the center`); return; }
    if (key !== focusKey) history.current = [...history.current.slice(-8), focusKey];
    setFocusKey(key);
    if (key && label) { setPhase(`Found ${label}`); window.setTimeout(() => setPhase("The field reorients"), 700); window.setTimeout(() => setPhase("Its neighbourhood gathers"), 1900); window.setTimeout(() => setPhase(""), 3600); }
  };
  useEffect(() => {
    if (!hits[0] || query.trim().length < 2) return;
    const timer = window.setTimeout(() => focusOn(hits[0].key, hits[0].label), 450);
    return () => window.clearTimeout(timer);
  }, [query, hits[0]?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const goBack = () => { const prev = history.current.pop() ?? null; setQuery(""); setFocusKey(prev); setPhase(prev ? "Previous gravity restored" : "The center holds again"); window.setTimeout(() => setPhase(""), 2200); };
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === "/" && document.activeElement?.tagName !== "INPUT") { e.preventDefault(); inputRef.current?.focus(); } }; window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key); }, []);

  const relationText = (p: Planet) => {
    if (track.native) return [p.track.tags[0], p.track.format.codec, p.track.year].filter(Boolean).join(" · ");
    const shared = p.members.some((m) => m.artist === track.artist) ? `shares an artist with ${track.title}` : p.members.some((m) => m.tags.some((t) => track.tags.includes(t))) ? `shares a ${p.members.flatMap((m) => m.tags).find((t) => track.tags.includes(t))} texture with the center` : `orbits at a distance from ${track.title}`;
    return `${["Inner", "Middle", "Outer"][p.ring]} orbit · ${Math.round(p.strength * 100)}% affinity · ${shared}`;
  };

  return <section className="universe" aria-label="AURELIS music universe">
    <div className="field-intro"><span className="tiny-label">IN YOUR ORBIT NOW</span><p>{track.title}</p><small>{track.artist}{track.mood && ` · ${track.mood}`}</small></div>
    <form className="orbit-search" role="search" onSubmit={(e) => { e.preventDefault(); if (hits[0]) focusOn(hits[0].key, hits[0].label); }}>
      <label className="tiny-label" htmlFor="orbit-search-input">SEARCH YOUR UNIVERSE <kbd>/</kbd></label>
      <input ref={inputRef} id="orbit-search-input" maxLength={200} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A song, an album, an artist" autoComplete="off" onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); setFocusKey(null); } }} />
      {query.trim().length > 1 && <div className="orbit-hits">{hits.length ? hits.map((h) => <button type="button" key={h.key} onClick={() => focusOn(h.key, h.label)} className={h.key === focusKey ? "is-active" : ""}><span>{h.label}</span><small>{h.kind === "center" ? track.native && !playing ? "CENTER" : "PLAYING" : h.kind.toUpperCase()}</small></button>) : <span className="orbit-none">Nothing in this library answers to that.</span>}</div>}
      <p className="orbit-phase" aria-live="polite">{phase}</p>
    </form>
    <div ref={fieldRef} className={`orbit-field ${focus ? "has-focus" : ""}`} tabIndex={0} aria-label="Orbital music field. Left and right arrows move focus between orbiting music; Escape releases focus."
      onKeyDown={(e) => {
        if (e.key === "Escape") { setFocusKey(null); return; }
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return; e.preventDefault();
        const i = focus ? planets.indexOf(focus) : -1; const next = planets[(i + (e.key === "ArrowRight" ? 1 : planets.length - 1) + (i < 0 ? 1 : 0)) % planets.length]; focusOn(next.key);
      }}
      onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: 0 }; }}
      onPointerMove={(e) => {
        const d = drag.current; if (!d || engine.reduced) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y; d.x = e.clientX; d.y = e.clientY; d.moved += Math.abs(dx) + Math.abs(dy);
        engine.impulse = Math.max(-.9, Math.min(.9, engine.impulse + dx * .004));
        engine.dragTilt = Math.max(-.16, Math.min(.2, engine.dragTilt - dy * .0018));
      }}
      onPointerUp={() => { window.setTimeout(() => { drag.current = null; }, 0); }} onPointerLeave={() => { drag.current = null; }}
      onClick={(e) => { if (e.target === e.currentTarget && (drag.current?.moved ?? 0) < 6) setFocusKey(null); }}>
      <canvas ref={canvasRef} className="star-field" aria-hidden="true" />
      <div className="orbit-haze" aria-hidden="true" /><div className="orbit-atmosphere" aria-hidden="true" />
      {[0, 1, 2].map((i) => <div key={i} ref={(el) => { ringRefs.current[i] = el; }} className={`orbit-ring ring-${i}`} aria-hidden="true" />)}
      <div ref={(el) => { identity.el = el; }} className="orbit-identity" aria-hidden="true"><strong /><span /></div>
      {planets.map((p) => {
        const isFocus = p.key === focusKey, rel = focus ? related(focus, p) : 0;
        return <button key={p.key} ref={(el) => { if (el) els.current.set(p.key, el); else els.current.delete(p.key); }}
          className={`planet planet-${p.kind} ring-${p.ring} ${isFocus ? "is-focused" : ""} ${rel > 0 && !isFocus ? "is-related" : ""} ${p.ring === 0 || isFocus || rel > .5 ? "show-caption" : ""}`}
          style={{ "--i": planets.indexOf(p), "--size": `${p.size}px`, "--object-color": p.track.color, "--deep": p.track.colorDeep } as React.CSSProperties}
          onClick={(e) => { e.stopPropagation(); if ((drag.current?.moved ?? 0) > 6) return; focusOn(isFocus ? null : p.key); }}
          onPointerEnter={(e) => { pointerAt(e); setHover(p.key, e.currentTarget); }} onPointerMove={pointerAt} onPointerLeave={() => unHover(p.key)}
          onDoubleClick={() => onPlay(p.track)} aria-pressed={isFocus} aria-label={`${p.kind} ${p.title}, ${p.sub}`}>
          <span className="planet-aura" />
          <span className="planet-body">{p.kind === "artist"
            ? <span className="artist-cluster" aria-hidden="true"><i /><i /><i /><i /></span>
            : <><span className="planet-surface"><Cover track={p.track} /><span className="planet-sweep" /></span><span className="planet-shade" />{p.kind === "album" && <span className="planet-ring" />}</>}</span>
          <span className="planet-caption"><strong>{p.title}</strong><small>{p.kind === "track" ? p.sub : p.kind.toUpperCase()}</small></span>
        </button>;
      })}
      <canvas ref={linksRef} className="orbit-links" aria-hidden="true" />
      <div ref={curRingRef} className="orbit-ring ring-current" aria-hidden="true" />
      <div ref={coreRef} className="orbit-core"><span ref={glowRef} className="center-glow" aria-hidden="true" /></div>
      <button ref={centerRef} className="orbit-current" onPointerEnter={(e) => { pointerAt(e); setHover("current", e.currentTarget); }} onPointerMove={pointerAt} onPointerLeave={() => unHover("current")} style={{ "--object-color": track.color } as React.CSSProperties} onClick={(e) => { e.stopPropagation(); onOpen(track); }} aria-label={`Now playing: ${track.title} by ${track.artist}. Open Now Playing`}>
        <div className="center-art planet-body" key={track.id}><span className="planet-surface"><Cover track={track} /><span className="planet-sweep" /></span><span className="planet-shade" /></div>
        <div className="center-caption"><span className={`center-indicator ${playing ? "is-playing" : ""}`}><i /><i /><i /></span><strong>{track.title}</strong><small>{track.artist}</small><em>{playing ? "Now playing" : status === "stopped" ? "Ready" : status === "finished" ? "Finished" : "Paused"} · open ↗</em></div>
      </button>
      <span className="library-scale" aria-hidden="true">{track.native ? `${total} local tracks` : `${tracks.length} recordings in orbit · the rest of your library, at a distance`}</span>
    </div>
    {focus && <aside className="emergence" key={focus.key} aria-live="polite">
      <div className="emergence-art">{focus.kind === "artist" ? <span className="artist-orb" style={{ "--object-color": focus.track.color, "--deep": focus.track.colorDeep } as React.CSSProperties}>{initials(focus.title)}</span> : <Cover track={focus.track} />}</div>
      <div className="emergence-copy">
        <span className="tiny-label">{focus.kind.toUpperCase()} · {focus.track.album.toUpperCase()}</span>
        <h2>{focus.kind === "track" ? focus.track.title : focus.title}</h2>
        <p>{focus.track.artist}{focus.kind !== "track" && ` · begins with “${focus.track.title}”`}</p>
        <p className="emergence-relation">{relationText(focus)}</p>
        <div className="emergence-actions"><button onClick={() => onPlay(focus.track)}><PlayGlyph playing={false} /><span>Play</span></button><button onClick={() => onOpen(focus.track)}>Open Now Playing <span>↗</span></button><button className="emergence-release" onClick={goBack}>← Previous</button><button className="emergence-release" onClick={() => { setQuery(""); setFocusKey(null); }} aria-label="Release focus">Release</button></div>
      </div>
    </aside>}
  </section>;
}

/** Viewport coordinates of the Universe's gravitational center (used by the opening to land the mark exactly). */
// Before the Universe is laid out, its container is the viewport, so the viewport center is the same point.
export const universeCenter = () => {
  // The one center: the orbit origin (field-local w/2, h/2) mapped to the screen through the field's live box.
  // Any transform on the field scales about its center, so the box center is exactly the orbit origin on screen.
  const f = engine.field; if (!f) return { x: innerWidth / 2, y: innerHeight / 2 };
  const r = f.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
