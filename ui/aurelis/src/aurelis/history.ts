import type { Track } from "./library";
import { tracks } from "./demo";
// Deterministic listening history (stands in for the local play-log database).
export type Play = { trackId: string; day: number; hour: number; listened: number; skipped: boolean };
const rnd = (i: number) => { const v = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
const weight: Record<string, number> = { tide: 9, seventh: 6, unfold: 7, sundial: 4, harbour: 3, form: 5, moss: 3, echo: 5 };
const pool = tracks.flatMap((t) => Array(weight[t.id]).fill(t) as Track[]);
export const plays: Play[] = Array.from({ length: 1240 }, (_, i) => {
  const t = pool[Math.floor(rnd(i) * pool.length)], night = rnd(i + 3) < .55;
  const hour = night ? (21 + Math.floor(rnd(i + 5) * 6)) % 24 : 8 + Math.floor(rnd(i + 7) * 12);
  const skipped = rnd(i + 11) < .06 + t.profile.energy * .1;
  return { trackId: t.id, day: Math.floor(rnd(i + 13) * 90), hour, listened: skipped ? t.duration * (.1 + rnd(i + 17) * .3) : t.duration * (.88 + rnd(i + 19) * .12), skipped };
});
const byId = new Map(tracks.map((t) => [t.id, t]));
export const trackOf = (id: string) => byId.get(id)!;
export function summarize() {
  const count = (key: (p: Play) => string) => { const m = new Map<string, number>(); plays.forEach((p) => m.set(key(p), (m.get(key(p)) ?? 0) + 1)); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const hours = Array.from({ length: 24 }, (_, h) => plays.filter((p) => p.hour === h).length);
  const weekdays = Array.from({ length: 7 }, (_, d) => plays.filter((p) => p.day % 7 === d).length);
  const seconds = plays.reduce((s, p) => s + p.listened, 0), skips = plays.filter((p) => p.skipped).length;
  const genres = count((p) => trackOf(p.trackId).tags[0]);
  const avg = (f: (t: Track) => number) => plays.reduce((s, p) => s + f(trackOf(p.trackId)), 0) / plays.length;
  const tempo = Array.from({ length: 6 }, (_, i) => plays.filter((p) => { const b = trackOf(p.trackId).bpm; return b >= 60 + i * 10 && b < 70 + i * 10; }).length);
  const energy = Array.from({ length: 5 }, (_, i) => plays.filter((p) => Math.min(4, Math.floor(trackOf(p.trackId).profile.energy * 5)) === i).length);
  const firstDay = new Map<string, number>(); plays.forEach((p) => firstDay.set(p.trackId, Math.min(firstDay.get(p.trackId) ?? 99, p.day)));
  return { total: plays.length, hours, weekdays, seconds, skips, completion: 1 - skips / plays.length, tracks: count((p) => p.trackId), artists: count((p) => trackOf(p.trackId).artist), albums: count((p) => trackOf(p.trackId).album), genres,
    energy: avg((t) => t.profile.energy), warmth: avg((t) => t.profile.warmth), density: avg((t) => t.profile.density), motion: avg((t) => t.profile.motion), bpm: avg((t) => t.bpm), duration: avg((t) => t.duration),
    tempo, energyDist: energy, night: plays.filter((p) => p.hour >= 21 || p.hour < 4).length / plays.length, repeat: count((p) => p.trackId)[0][1] / plays.length, discoveries: [...firstDay.values()].filter((d) => d > 60).length, coverage: firstDay.size / tracks.length };
}
