import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Universe from "./Universe";
import NowPlaying from "./aurelis/NowPlaying";
import Opening from "./aurelis/Opening";
import Dna from "./aurelis/Dna";
import Analysis from "./aurelis/Analysis";
import { AurelisMark } from "./aurelis/Logo";
import CenterSymbol from "./aurelis/CenterSymbol";
import { environment, playback, startEnvironment, type OutputState } from "./aurelis/audio";
import { tracks } from "./aurelis/demo";

type Screen = "intro" | "universe" | "nowPlaying" | "dna" | "analysis";
const NAV: [Screen, string][] = [["universe", "Universe"], ["dna", "Listening DNA"], ["analysis", "Analysis"]];

const STORAGE_KEY = "aurelis-prototype-v2";
// The prototype has no native audio engine: playback is simulated and no output device has been verified.
const OUTPUT: OutputState = { engine: "simulated", device: null, sampleRate: null, mode: null, bitPerfect: null, dsp: [], volume: 1 };

export default function App() {
  const [screen, setScreen] = useState<Screen>("intro");
  const [trackId, setTrackId] = useState("tide");
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(48);
  const [showMenu, setShowMenu] = useState(false);
  const [forming, setForming] = useState(false);
  const [arrived, setArrived] = useState(false);
  useEffect(() => { if (screen !== "universe") setArrived(false); }, [screen]);
  const shell = useRef<HTMLElement>(null);
  const track = useMemo(() => tracks.find((t) => t.id === trackId) ?? tracks[0], [trackId]);

  useEffect(() => { startEnvironment(() => shell.current ?? document.querySelector<HTMLElement>(".intro")); }, []);
  useEffect(() => { environment.setTrack(track); }, [track]);
  useEffect(() => {
    try { const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); if (s.seen) { setScreen(["nowPlaying", "dna", "analysis"].includes(s.screen) ? s.screen : "universe"); if (tracks.some((t) => t.id === s.trackId)) setTrackId(s.trackId); if (typeof s.elapsed === "number") { setElapsed(s.elapsed); playback.set(s.elapsed, false); } } else playback.set(48, false); } catch { /* optional */ }
  }, []);
  useEffect(() => { if (screen !== "intro") localStorage.setItem(STORAGE_KEY, JSON.stringify({ seen: true, screen, trackId, elapsed: Math.floor(elapsed) })); }, [screen, trackId, Math.floor(elapsed)]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = useCallback((id: string, play = true) => { setTrackId(id); setElapsed(0); playback.set(0, play); setPlaying(play); }, []);
  const step = (dir: 1 | -1) => { const i = tracks.findIndex((t) => t.id === trackId); if (dir < 0 && playback.now() > 4) { seek(0); return; } change(tracks[(i + dir + tracks.length) % tracks.length].id, playing || true); };
  const seek = (t: number) => { const v = Math.max(0, Math.min(track.duration, t)); setElapsed(v); playback.set(v, playing); };
  const toggle = () => { playback.set(playback.now(), !playing); setPlaying(!playing); };

  // React sees the clock at 4 Hz; animation reads it directly every frame.
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      const now = playback.now();
      if (now >= track.duration) change(tracks[(tracks.findIndex((t) => t.id === trackId) + 1) % tracks.length].id);
      else setElapsed(now);
    }, 250);
    return () => window.clearInterval(timer);
  }, [playing, track.duration, trackId, change]);

  useEffect(() => { // keyboard: Space play/pause · N now playing · U universe · D dna · A analysis · Esc back
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || screen === "intro" || e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (e.key === " ") { e.preventDefault(); toggle(); }
      else if (document.querySelector(".imv")) return; // immersive owns the remaining keys (I / Esc)
      else if (k === "n") setScreen("nowPlaying"); else if (k === "u") setScreen("universe"); else if (k === "d") setScreen("dna"); else if (k === "a") setScreen("analysis");
      else if (e.key === "Escape" && screen === "nowPlaying") setScreen("universe");
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  });

  const reset = () => { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem("aurelis-universe-v2"); setScreen("intro"); setForming(false); setTrackId("tide"); setElapsed(48); playback.set(48, false); setPlaying(false); setShowMenu(false); };

  const intro = screen === "intro";
  const nav = (to: Screen) => { setScreen(to); setShowMenu(false); };
  return <main ref={shell} className={`app-shell view-${screen} ${intro ? (forming ? "is-forming" : "is-dark") : ""} ${arrived ? "just-arrived is-forming" : ""}`}>
    <div className="ambient-field" aria-hidden="true"><i className="ambient-core" /><i className="ambient-drift" /></div>
    <header className="topbar">
      <button className="brand" onClick={() => nav("universe")} aria-label="AURELIS — return to your universe"><AurelisMark size={22} /></button>
      <nav className="primary-nav" aria-label="Destinations">{NAV.map(([id, label]) => <button key={id} className={screen === id || (id === "universe" && screen === "nowPlaying") ? "is-active" : ""} aria-current={screen === id ? "page" : undefined} onClick={() => nav(id)}>{label}</button>)}</nav>
      <div className="top-actions">
        {screen !== "nowPlaying" && <button className="top-listening" onClick={() => nav("nowPlaying")} aria-label={`Now playing: ${track.title}`}><span className={`center-indicator ${playing ? "is-playing" : ""}`}><i /><i /><i /></span>{track.title}</button>}
        <button className="menu-button" onClick={() => setShowMenu(!showMenu)} aria-label="Environment menu" aria-expanded={showMenu}>•••</button>{showMenu && <div className="menu"><button onClick={() => { setForming(false); nav("intro"); }}>Replay opening</button><button onClick={reset}>Reset demo state</button><p>Space play · N now playing · I immersive · / search</p></div>}
      </div>
    </header>
    {(screen === "universe" || (intro && forming)) && <Universe tracks={tracks} key="u" track={track} playing={playing} onPlay={(t) => change(t.id)} onOpen={(t) => { if (t.id !== trackId) change(t.id); setScreen("nowPlaying"); }} />}
    {screen === "nowPlaying" && <NowPlaying key="np" track={track} playing={playing} elapsed={elapsed} output={OUTPUT} onToggle={toggle} onPrev={() => step(-1)} onNext={() => step(1)} onSeek={seek} onBack={() => setScreen("universe")} />}
    {screen === "dna" && <Dna />}
    {screen === "analysis" && <Analysis />}
    <CenterSymbol visible={intro || screen === "universe"} interactive={screen === "universe"} playing={playing} onOpen={() => setScreen("nowPlaying")} />
    {intro && <Opening onArrive={() => setForming(true)} onDone={() => { setArrived(true); setScreen("universe"); }} />}
  </main>;
}
