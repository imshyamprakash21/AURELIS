import { useMemo } from "react";
import { summarize, trackOf } from "./history";
import { AurelisMark } from "./Logo";

const P = (r: number, a: number, c = 300) => [c + Math.cos(a - Math.PI / 2) * r, c + Math.sin(a - Math.PI / 2) * r] as const;
const path = (pts: (readonly [number, number])[]) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("") + "Z";

/** Listening DNA: one fingerprint built from when, what and how you listen. */
export default function Dna() {
  const s = useMemo(summarize, []);
  const maxH = Math.max(...s.hours);
  const dims = [["Energy", s.energy], ["Warmth", s.warmth], ["Density", s.density], ["Motion", s.motion], ["After dark", s.night], ["Devotion", s.repeat * 4], ["Completion", s.completion], ["Discovery", s.discoveries / 8]] as const;
  // Three intertwined strands: time of day, sonic profile, and devotion to specific recordings.
  const strandA = Array.from({ length: 96 }, (_, i) => P(150 + (s.hours[Math.floor(i / 4)] / maxH) * 80 + Math.sin(i * .9) * 4, (i / 96) * Math.PI * 2));
  const strandB = Array.from({ length: 96 }, (_, i) => { const d = dims[Math.floor(i / 12)][1], n = dims[(Math.floor(i / 12) + 1) % 8][1], k = (i % 12) / 12; return P(118 + (d + (n - d) * k) * 70, (i / 96) * Math.PI * 2 + .2); });
  const topTracks = s.tracks.slice(0, 8);
  const mood = s.energy < .42 ? "quiet intensity" : "restless light";
  return <section className="dna-view" aria-label="Listening DNA">
    <div className="view-heading"><span className="tiny-label">LISTENING DNA</span><h1>You listen with <em>{mood}</em>.</h1><p>Built from {s.total.toLocaleString()} listens across 90 days. Nothing here leaves this machine.</p></div>
    <div className="dna-figure">
      <svg viewBox="0 0 600 600" className="dna-svg" aria-label="Radial listening fingerprint">
        <defs><radialGradient id="dnaCore"><stop offset="0" stopColor="var(--env-light)" stopOpacity=".18" /><stop offset="1" stopColor="var(--env-light)" stopOpacity="0" /></radialGradient></defs>
        <circle cx="300" cy="300" r="250" fill="url(#dnaCore)" />
        {[110, 160, 210, 260].map((r) => <circle key={r} cx="300" cy="300" r={r} className="dna-guide" />)}
        <g className="dna-spin">
          <path d={path(strandA)} className="dna-strand a" />
          <path d={path(strandB)} className="dna-strand b" />
          {s.hours.map((h, i) => { const [x1, y1] = P(232, (i / 24) * Math.PI * 2), [x2, y2] = P(232 + (h / maxH) * 26, (i / 24) * Math.PI * 2); return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="dna-tick" />; })}
        </g>
        {topTracks.map(([id, n], i) => { const a = (i / topTracks.length) * Math.PI * 2 + .4, [x, y] = P(270 - i * 6, a), [cx, cy] = P(60, a), t = trackOf(id); return <g key={id} className="dna-node"><line x1={cx} y1={cy} x2={x} y2={y} /><circle cx={x} cy={y} r={3 + (n / topTracks[0][1]) * 7} fill={t.color} /><text x={x} y={y + (y > 300 ? 22 : -14)} textAnchor="middle">{t.title}</text></g>; })}
        {dims.map(([label], i) => { const [x, y] = P(292, (i / 8) * Math.PI * 2 + .2); return <text key={label} x={x} y={y} className="dna-dim" textAnchor="middle">{label.toUpperCase()}</text>; })}
      </svg>
      <span className="dna-center"><AurelisMark size={36} /></span>
    </div>
    <ul className="dna-traits">
      <li><b>{Math.round(s.night * 100)}%</b> of your listening happens after nine at night.</li>
      <li><b>{s.artists[0][0]}</b> is your gravitational constant — {s.artists[0][1]} listens.</li>
      <li>You return to <b>{trackOf(s.tracks[0][0]).title}</b> more than anything else.</li>
      <li>Your tempo settles near <b>{Math.round(s.bpm)} BPM</b> — the pace of walking, not running.</li>
      <li>You finish <b>{Math.round(s.completion * 100)}%</b> of what you start. You listen to albums, not moments.</li>
    </ul>
  </section>;
}
