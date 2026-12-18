import { useMemo } from "react";
import { summarize, trackOf } from "./history";
import { formatTime } from "./library";
import { tracks } from "./demo";

const arc = (r: number, a0: number, a1: number) => { const p = (a: number) => `${200 + Math.cos(a - Math.PI / 2) * r} ${200 + Math.sin(a - Math.PI / 2) * r}`; return `M${p(a0)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}`; };

/** Analysis: precise readings of the listening, drawn in the same orbital language as the Universe. */
export default function Analysis() {
  const s = useMemo(summarize, []);
  const maxH = Math.max(...s.hours), maxW = Math.max(...s.weekdays), top = s.tracks[0][1];
  const readout = [["Listening time", `${Math.round(s.seconds / 3600)} h`], ["Listens", s.total.toLocaleString()], ["Skips", String(s.skips)], ["Completion", `${(s.completion * 100).toFixed(1)}%`], ["Avg. duration", formatTime(s.duration)], ["Avg. tempo", `${Math.round(s.bpm)} BPM`], ["Library coverage", `${Math.round(s.coverage * 100)}%`], ["New in 30 days", String(s.discoveries)]];
  let acc = 0;
  return <section className="analysis-view" aria-label="Listening analysis">
    <div className="view-heading"><span className="tiny-label">ANALYSIS · LAST 90 DAYS</span><h1>What is happening in your listening.</h1></div>
    <dl className="readout">{readout.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    <div className="analysis-grid">
      <figure className="an-clock">
        <svg viewBox="0 0 400 400" aria-label="Listening by hour">
          {[90, 130, 170].map((r) => <circle key={r} cx="200" cy="200" r={r} className="dna-guide" />)}
          {s.hours.map((h, i) => <path key={i} d={arc(92 + (h / maxH) * 78, (i / 24) * Math.PI * 2 + .02, ((i + 1) / 24) * Math.PI * 2 - .02)} className="an-hour" style={{ opacity: .25 + (h / maxH) * .75 }} />)}
          {s.genres.map(([g, n], i) => { const a0 = (acc / s.total) * Math.PI * 2; acc += n; const a1 = (acc / s.total) * Math.PI * 2 - .03; return <path key={g} d={arc(56 - i * 0, a0, a1)} className={`an-genre g${i % 5}`} />; })}
          {["00", "06", "12", "18"].map((l, i) => { const a = (i / 4) * Math.PI * 2 - Math.PI / 2; return <text key={l} x={200 + Math.cos(a) * 190} y={204 + Math.sin(a) * 190} textAnchor="middle" className="an-label">{l}</text>; })}
          <text x="200" y="196" textAnchor="middle" className="an-center">{String(s.hours.indexOf(maxH)).padStart(2, "0")}:00</text>
          <text x="200" y="212" textAnchor="middle" className="an-label">PEAK HOUR</text>
        </svg>
        <figcaption><span>By hour</span> · inner ring: {s.genres.map(([g, n]) => `${g} ${Math.round((n / s.total) * 100)}%`).join(" · ")}</figcaption>
      </figure>
      <div className="an-orbits">
        <h2 className="tiny-label">MOST RETURNED TO</h2>
        {s.tracks.slice(0, 6).map(([id, n], i) => { const t = trackOf(id); return <div key={id} className="an-row"><span className="an-rank">{String(i + 1).padStart(2, "0")}</span><span className="an-name">{t.title}<small>{t.artist}</small></span><span className="an-bar"><i style={{ width: `${(n / top) * 100}%`, background: t.color }} /></span><span className="an-num">{n}</span></div>; })}
        <h2 className="tiny-label">ARTISTS · ALBUMS</h2>
        <p className="an-inline">{s.artists.map(([a, n]) => <span key={a}>{a} <b>{n}</b></span>)}</p>
        <p className="an-inline">{s.albums.map(([a, n]) => <span key={a}>{a} <b>{n}</b></span>)}</p>
      </div>
      <div className="an-spectra">
        <h2 className="tiny-label">BY WEEKDAY</h2>
        <div className="an-hist">{s.weekdays.map((v, i) => <i key={i} style={{ height: `${(v / maxW) * 100}%` }} title={`${v}`}><span>{"MTWTFSS"[i]}</span></i>)}</div>
        <h2 className="tiny-label">TEMPO · 60 → 120 BPM</h2>
        <div className="an-hist">{s.tempo.map((v, i) => <i key={i} style={{ height: `${(v / Math.max(...s.tempo, 1)) * 100}%` }}><span>{60 + i * 10}</span></i>)}</div>
        <h2 className="tiny-label">ENERGY · CALM → INTENSE</h2>
        <div className="an-hist">{s.energyDist.map((v, i) => <i key={i} style={{ height: `${(v / Math.max(...s.energyDist, 1)) * 100}%` }}><span>{i + 1}</span></i>)}</div>
        <p className="an-note">{tracks.length} recordings indexed · replay rate {(s.repeat * 100).toFixed(1)}% on the top track</p>
      </div>
    </div>
  </section>;
}
