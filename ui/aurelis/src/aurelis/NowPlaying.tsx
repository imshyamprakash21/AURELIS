import {encoding} from "./encoding";
import { useEffect, useMemo, useRef, useState } from "react";
import { Cover, PlayGlyph } from "./Cover";
import { environment, playback, type OutputState } from "./audio";
import { formatTime, type Track } from "./library";
import { lineAt, parseLrc, wordProgress } from "./lrc";
import Immersive, {type WindowControl} from "./Immersive";
import Analyser from "./Analyser";

type Props = { importLyrics?: (text:string)=>void; windowControl?: WindowControl; onVolume?: (value:number)=>void; track: Track; playing: boolean; elapsed: number; output: OutputState; onToggle: () => void; onPrev: () => void; onNext: () => void; onSeek: (t: number) => void; onBack: () => void; canNext?: boolean; canPrev?: boolean; canSeek?: boolean };
type ImmersiveState = "closed" | "open" | "closing";

const khz = (hz?: number) => !hz ? "—" : `${hz / 1000} kHz`;
export const qualityOf = (t: Track) => encoding(t.format);
export const resolutionOf = (t: Track) => `${t.format.bitDepth ? `${t.format.bitDepth}-bit / ` : ""}${khz(t.format.sampleRate)}`;

const LEAD = import.meta.env.MODE === "native" ? 0 : .12;
const APPROACH = .7;       // s — the next line starts to gather focus this long before it begins
const RESUME_AFTER = 8000; // ms — manual browsing suspends auto-follow this long after the last gesture
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (v: number) => v * v * (3 - 2 * v);

/**
 * Lyrics as an interactive listening surface. Everything derives from the single playback clock
 * (`playback.now()`): React hears only line changes; line approach, ELRC word progress, follow-scrolling
 * and the music-reactive light are written straight to the DOM in one rAF loop.
 * Word highlighting exists only when the file carries word stamps — line-timed LRC is never split into words.
 */
export function Lyrics({ track, onSeek, variant = "field" }: { track: Track; onSeek: (t: number) => void; variant?: "field" | "immersive" }) {
  const lines = useMemo(() => track.native?.lines ?? parseLrc(track.lyrics), [track.native?.lines, track.lyrics]);
  // The active line is always derived from the clock. The rAF loop only requests a render at line boundaries;
  // any other render (seek, pause, track change) reads the clock directly, so the lyric updates in the same commit.
  const [, setBoundary] = useState(-2);
  const index = lineAt(lines, playback.now() + LEAD);
  const [following, setFollowing] = useState(true);
  const scroller = useRef<HTMLDivElement>(null), field = useRef<HTMLElement>(null), resume = useRef(0);
  const live = useRef({ following }); live.current.following = following;

  useEffect(() => {
    const box = scroller.current, el = field.current; if (!box || !el) return;
    let revision = playback.revision, raf = 0, current = -2, last = performance.now(), lastNow = playback.now(), pos = box.scrollTop, snap = true, seekJump = false, approachEl: HTMLElement | null = null;
    const nodes = box.querySelectorAll<HTMLElement>("[data-line]");
    let wordNodes: NodeListOf<HTMLElement> | undefined;
    let nextPaint = 0;
    // Scrolling changes neither offsetTop nor the lyric line heights. Avoid
    // forcing layout after each word fill. Invalidate on font or viewport changes.
    let heights = new WeakMap<HTMLElement, number>();
    const centerOf = (e: HTMLElement) => {
      let y = heights.get(e);
      if (y === undefined) {
        y = e.offsetTop + e.offsetHeight / 2 - box.clientHeight / 2;
        heights.set(e, y);
      }
      return y;
    };
    // publish the viewport's measured size: immersive type and centring padding derive from it (nested cq units can go stale)
    // measured on the field, not the scroll box: the box's own height includes the padding derived from this value
    const measure = () => { heights = new WeakMap(); box.style.setProperty("--ly-w", `${el.clientWidth}px`); box.style.setProperty("--ly-h", `${el.clientHeight}px`); snap = true; };
    const ro = new ResizeObserver(measure); ro.observe(el); ro.observe(box); measure(); document.fonts.addEventListener("loadingdone", measure);
    const written = new Map<string, string>(); // only touch a custom property when its rounded value changes
    const put = (target: HTMLElement, name: string, value: string) => { const key = name + (target === el ? "" : "@"); if (written.get(key) !== value) { written.set(key, value); target.style.setProperty(name, value); } };

    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (document.hidden || (t < nextPaint - 1 && revision === playback.revision)) return;
      const interval = 1000 / 60;
      nextPaint = t - nextPaint > interval ? t + interval : nextPaint + interval;
      const real = Math.max(0, (t - last) / 1000), dt = Math.min(.25, real); last = t; // the spring is exponential: stable for any step
      const now = playback.now(), expected = lastNow + (playback.playing ? real : 0); // compare against real time, so slow frames never look like seeks
      if (revision !== playback.revision || Math.abs(now - expected) > .75) { seekJump = true; if (!live.current.following) setFollowing(true); } // seek: follow the music again
      revision = playback.revision; lastNow = now;

      const i = lineAt(lines, now + LEAD);
      const cur = nodes[Math.max(0, i)], next = lines[i + 1], nxt = next ? nodes[i + 1] : null;
      if (i !== current) {
        heights = new WeakMap();
        current = i;
        wordNodes = lines[i]?.words ? cur?.querySelectorAll<HTMLElement>("[data-w]") : undefined;
        setBoundary(i);
      }

      // the next line gathers focus as it approaches — written as one custom property, styled in CSS
      const approach = next ? ease(clamp01(1 - (next.time - LEAD - now) / APPROACH)) : 0;
      if (approachEl !== nxt) { approachEl?.style.removeProperty("--approach"); approachEl = nxt; written.delete("--approach@"); }
      if (nxt) put(nxt, "--approach", approach.toFixed(2));

      // ELRC: progressive word fill from the file's own stamps
      const words = lines[i]?.words;
      if (words && wordNodes) wordNodes.forEach((w, k) => {
        const wd = words[k]; if (!wd) return;
        const p = wordProgress(wd, now).toFixed(3);
        if (w.dataset.p !== p) { w.dataset.p = p; w.style.setProperty("--wp", p); }
      });

      // follow-scroll: a damped spring toward the active line, drifting slightly toward the next as it approaches
      if (Math.abs(box.scrollTop - pos) > 2) pos = box.scrollTop; // someone else moved it (user, browser)
      if (live.current.following && cur) {
        let target = i < 0 ? 0 : centerOf(cur);
        if (i >= 0 && nxt && !environment.reduced) target += (centerOf(nxt) - target) * approach * .3;
        target = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, target));
        const d = target - pos;
        if (snap || environment.reduced || (seekJump && Math.abs(d) > box.clientHeight * 1.5)) pos = target;
        else if (Math.abs(d) > .25) pos += d * (1 - Math.exp(-dt * (environment.reduced ? 14 : 5.5)));
        box.scrollTop = pos; snap = false; seekJump = false;
      }

      // music-reactive light (shared analysis state; simulated unless a real source is connected)
      const r = environment.spectrum.response, f = environment.frame, calm = environment.reduced ? .3 : 1;
      const measured = environment.source.kind === "native";
      const bass = measured ? .8 * r.pressure + .2 * Math.min(1, 3 * f.bass) : r.pressure;
      const voice = measured ? .8 * r.body + .2 * Math.min(1, 3 * f.mid) : r.body;
      put(el, "--ly-bass", (bass * calm).toFixed(2));
      put(el, "--ly-voice", (voice * calm).toFixed(2));
      put(el, "--ly-onset", (f.onset * calm * .6).toFixed(2));
      put(el, "--lyric-pulse", f.onset.toFixed(2));
      put(el, "--lyric-energy", (f.rms * environment.response.lyric).toFixed(2));
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); document.fonts.removeEventListener("loadingdone", measure); approachEl?.style.removeProperty("--approach"); };
  }, [lines,variant,track.id]);

  useEffect(() => { setFollowing(true); }, [track.id]);
  const browse = () => { setFollowing(false); window.clearTimeout(resume.current); resume.current = window.setTimeout(() => setFollowing(true), RESUME_AFTER); };
  const follow = () => { window.clearTimeout(resume.current); setFollowing(true); };
  useEffect(() => () => window.clearTimeout(resume.current), []);

  if (track.native?.plain) return <section className={`lyric-field lyric-${variant} native-plain`} aria-label="Lyrics">{track.native.plain}</section>;
  if (!lines.length && track.native && !track.native.lines) return <section className={`lyric-field lyric-${variant} is-empty`} aria-label="Lyrics"><p>Looking for lyrics…</p></section>;
  if (!lines.length) return <section className={`lyric-field lyric-${variant} is-empty`} aria-label="Lyrics"><p>No local lyrics found.</p><small>{track.native ? "Use Import Lyrics or place a matching LRC or ELRC file beside the recording." : "Place a matching LRC file beside the recording."}</small></section>;
  return <section ref={field} className={`lyric-field lyric-${variant} ${following ? "is-following" : "is-browsing"}`} aria-label="Synchronized lyrics">
    <div ref={scroller} className="lyric-scroll" tabIndex={0} aria-label="Lyrics. Select a line to play from it."
      onWheel={browse} onTouchMove={browse} onPointerDown={(e) => { if (e.target === e.currentTarget) browse(); }}
      onKeyDown={(e) => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) browse(); }}>
      {lines.map((line, i) => {
        const d = i - index, cls = d === 0 ? "is-current" : d < 0 ? "is-past" : d === 1 ? "is-next" : "is-upcoming";
        return line.text ? <button key={`${track.id}-${i}`} tabIndex={variant === "immersive" && d !== 0 ? -1 : undefined} data-line={i} className={`lyric-line ${cls}`} style={{ "--d": Math.min(5, Math.abs(d)) } as React.CSSProperties} onClick={() => { onSeek(line.time); follow(); }} aria-current={d === 0 ? "true" : undefined}>
          <span className="lyric-text">{line.words ? line.words.map((w, k) => <span key={k} data-w={k} className="lyric-word">{w.text}{!track.native && k < line.words!.length - 1 ? " " : ""}</span>) : line.text}</span><time>{formatTime(line.time)}</time>
        </button> : <span key={`${track.id}-${i}`} title="Instrumental passage" data-line={i} className={`lyric-rest ${d === 0 ? "is-current" : ""}`} aria-hidden="true"><i /><i /><i /></span>;
      })}
    </div>
    {!following && index >= 0 && <button className="lyric-return" onClick={follow}>Return to current lyric <span aria-hidden="true">↵</span></button>}
  </section>;
}

/** Source on the left, output on the right — only what the application actually knows. */
function SignalStrip({ track, output }: { track: Track; output: OutputState }) {
  const f = track.format, simulated = output.engine === "simulated";
  const source: [string, string, string?][] = [
    [simulated ? "Format" : "Container", f.container, f.codec],
    ...(!simulated ? [["Codec", f.codec || "—"], ["Duration", track.duration ? formatTime(track.duration) : "—"]] as [string, string][] : []),
    ["Quality", qualityOf(track), "Encoding resolution only. This cannot verify the provenance of a master."],
    ["Bit depth", f.bitDepth ? `${f.bitDepth}-bit` : "—", f.bitDepth ? undefined : "Bit depth unavailable"],
    [simulated ? "Sample rate" : "Source rate", khz(f.sampleRate)],
    [simulated ? "Bitrate" : "File avg", f.bitrate ? `${f.bitrate.toLocaleString()} kbps` : "—",
      simulated ? undefined : "Average file bitrate including tags, artwork and container overhead"],
    ["Channels", f.channels],
    ["ReplayGain", f.replayGain ?? (simulated ? "Not tagged" : "—")],
    ["File", f.path.split("/").pop() ?? f.path, f.path],
  ];
  const out: [string, string, string?][] = [
    ["Output", simulated ? "None · simulated playback" : output.device ?? "Not reported", simulated ? "The prototype has no audio engine; nothing is sent to a device." : output.device ?? undefined],
    ...(!simulated && output.channels ? [["Stream", `f32 · ${output.channels} ch`, "Application output stream before the system mixer"]] as [string, string, string][] : []),
    ["Output rate", output.sampleRate ? khz(output.sampleRate) : "Not reported"],
    ["DSP", output.dsp.length ? output.dsp.join(" → ") : simulated ? "Off" : "—"],
    ...(!simulated && output.bitPerfect === true ? [["Path", "Bit-perfect (reported)"] as [string, string]] : []),
  ];
  const row = (items: [string, string, string?][], cls: string) => <dl className={cls} aria-label={cls === "meta-source" ? "Source file" : "Application output"}>{items.map(([k, v, title]) => <div key={k} title={title || v}><dt>{k}</dt><dd className={(k === "Format" || k === "Quality") && f.lossless ? "is-lossless" : ""}>{v}</dd></div>)}</dl>;
  return <footer className="player-meta" aria-label="Signal path">{row(source, "meta-source")}{row(out, "meta-output")}</footer>;
}

function ImportLyrics({send}:{send:(text:string)=>void}){
  const picker=useRef<HTMLInputElement>(null)
  const [error,setError]=useState("")
  return <><button className="player-link import-lyrics" title="Choose UTF-8 LRC or ELRC up to 256 KiB. Keeps the last eight imports until you rescan or close AURELIS." onClick={()=>picker.current?.click()}>Import Lyrics</button>
    <input hidden type="file" ref={picker} accept=".lrc,.elrc" onChange={async e=>{
      const file=e.target.files?.[0]; e.target.value=""
      if(!file)return
      try{
        if(!/\.e?lrc$/i.test(file.name)||file.size>262144)throw Error()
        const text=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer())
        if(picker.current){setError("");send(text)}
      }catch{setError("Choose UTF-8 LRC or ELRC up to 256 KiB.")}
    }}/>{error && <small role="alert">{error}</small>}</>
}

function useKey(fn: (e: KeyboardEvent) => void) { useEffect(() => { window.addEventListener("keydown", fn); return () => window.removeEventListener("keydown", fn); }); }

export default function NowPlaying({importLyrics,windowControl, onVolume, track, playing, elapsed, output, onToggle, onPrev, onNext, onSeek, canNext = true, canPrev = true, canSeek = true }: Props) {
  const [immersive, setImmersive] = useState<ImmersiveState>("closed");
  const [spectrumOpen, setSpectrumOpen] = useState(false);
  const enter = useRef<HTMLButtonElement>(null), scroll = useRef<HTMLDivElement>(null);
  const open = () => setImmersive((s) => (s === "closed" ? "open" : s));
  const close = () => setImmersive((s) => (s === "open" ? "closing" : s));
  useKey((e) => {
    if (document.querySelector("dialog[open]") || e.defaultPrevented || e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.toLowerCase() === "i") { if (immersive === "closed") open(); else close(); }
    else if (e.key === "Escape" && immersive === "open") close();
  });
  useEffect(() => { // once the analyser has finished growing, bring its full height (and the signal strip) into view
    if (!spectrumOpen) return;
    const t = window.setTimeout(() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: environment.reduced ? "auto" : "smooth" }), environment.reduced ? 0 : 520);
    return () => window.clearTimeout(t);
  }, [spectrumOpen]);

  const lines = useMemo(() => track.native?.lines ?? parseLrc(track.lyrics), [track.native?.lines, track.lyrics]);
  const words = lines.some((l) => l.words), sync = track.native?.plain ? "Plain text" : !lines.length ? (track.native && !track.native.lines ? "Loading" : "No lyrics file") : words ? "Word-synced" : "Line-synced";
  const live = environment.source.kind !== "simulated";
  const remaining = Math.max(0, track.duration - elapsed);
  return <section className={`player is-${immersive} ${spectrumOpen ? "has-open-spectrum" : ""}`} aria-label="Now playing">
    <div className="player-atmos" aria-hidden="true"><i className="pa-key" /><i className="pa-fill" /><i className="pa-floor" /></div>
    <div ref={scroll} className="player-scroll" inert={immersive !== "closed"}>
      <div className="player-frame">
        <div className="player-stage"><div className="stage-grid">
          <div className="player-deck">
            <div className="deck">
              <div className="deck-art" key={track.id}><Cover track={track} large /></div>
              <div className="deck-id" key={"credit-" + track.id}>
                <h1 key={track.id} title={track.title}>{track.title}</h1>
                <p className="deck-artist" title={track.artist}>{track.artist}</p>
                <p className="deck-album" title={[track.album, track.year].filter(Boolean).join(" · ")}>{track.album}{track.year && <><i aria-hidden="true">·</i>{track.year}</>}</p>
              </div>
              <div className="deck-seek">
                <input disabled={!canSeek || !track.duration} aria-label="Seek" type="range" min="0" max={track.duration} step=".1" value={elapsed} onChange={(e) => onSeek(Number(e.target.value))} style={{ "--p": `${(elapsed / (track.duration || 1)) * 100}%` } as React.CSSProperties} aria-valuetext={`${formatTime(elapsed)} of ${formatTime(track.duration)}`} />
              </div>
              <div className="deck-controls">
                <time aria-label="Elapsed">{formatTime(elapsed)}</time>
                <button className="ctl ctl-glass" disabled={!canPrev} onClick={onPrev} aria-label="Previous track"><span className="skip-glyph is-prev" /></button>
                <button className="ctl ctl-play" onClick={onToggle} aria-label={playing ? "Pause" : "Play"}><PlayGlyph playing={playing} /></button>
                <button className="ctl ctl-glass" disabled={!canNext} onClick={onNext} aria-label="Next track"><span className="skip-glyph" /></button>
                <time aria-label="Remaining">{track.duration ? `−${formatTime(remaining)}` : "—"}</time>
              </div>
            </div>
          </div>
          <div className="player-lyrics">
            <header className="lyrics-head">
              <p><b>Lyrics</b><span title={lines.length ? (words ? "Enhanced LRC with per-word timestamps" : "LRC with line timestamps only") : undefined}>{sync}{lines.length > 0 && <i className="lyrics-format"> · {words ? "ELRC" : "LRC"}</i>}</span></p>
              <p>
                {importLyrics ? <ImportLyrics key={track.id} send={importLyrics}/> : <span className="lyrics-light">Light · {live ? "live" : "simulated"}</span>}
                <button ref={enter} className="player-link" onClick={open} aria-keyshortcuts="I"><span className="immersive-glyph" aria-hidden="true" />Immersive<kbd>I</kbd></button>
              </p>
            </header>
            {immersive === "closed" && <Lyrics track={track} onSeek={onSeek} />}
          </div>
          {track.native && <SignalStrip track={track} output={output} />}
        </div></div>

        <Analyser variant="standard" active={immersive === "closed"} expanded={spectrumOpen} onExpand={() => setSpectrumOpen(!spectrumOpen)} />
        {!track.native && <SignalStrip track={track} output={output} />}
      </div>
    </div>
    {immersive !== "closed" && <Immersive canSeek={canSeek} canPrev={canPrev} canNext={canNext} track={track} playing={playing} volume={output.volume} onVolume={onVolume} windowControl={windowControl} closing={immersive === "closing"} onToggle={onToggle} onPrev={onPrev} onNext={onNext} onSeek={onSeek} onExit={close} onClosed={() => { setImmersive("closed"); requestAnimationFrame(() => enter.current?.focus({ preventScroll: true })); }} />}
  </section>;
}
