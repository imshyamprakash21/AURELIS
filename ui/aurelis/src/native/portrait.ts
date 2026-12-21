import { fold, seedOf } from "./gravity.ts"

export type Listen = {
  seq: number
  key: string
  index: number | null
  title: string
  artist: string
  genre: string | null
  album: string
  at: number
  session: {
    ms: number
    outcome: "open" | "completed" | "skipped" | "stopped" | "interrupted" | "disabled"
  } | null
}
export type Group = { name: string; rows: Listen[] }
const day = 86400
const artist = (r: Listen) =>
  fold(r.artist) === "unknown artist" ? "" : r.artist.trim()
const genre = (r: Listen) =>
  fold(r.genre ?? "") === "unknown genre" ? "" : (r.genre ?? "").trim()
export const timeLabel = (ms: number) => {
  const s = Math.floor(ms / 1000)
  if (ms < 1000 && ms > 0) return "<1s"
  if (s < 60) return s + "s"
  if (s < 3600) return Math.floor(s / 60) + "m " + (s % 60) + "s"
  return Math.floor(s / 3600) + "h " + (Math.floor(s / 60) % 60) + "m"
}
function group(rows: Listen[], label: (r: Listen) => string) {
  const map = new Map<string, Group>()
  for (const row of rows) {
    const name = label(row)
    if (!name) continue
    const key = fold(name)
    if (!map.has(key)) map.set(key, { name, rows: [] })
    map.get(key)!.rows.push(row)
  }
  return [...map.values()].sort(
    (a, b) => b.rows.length - a.rows.length || b.rows[0].at - a.rows[0].at,
  )
}

export function portrait(history: Listen[], days: number, now: number) {
  const start = days ? now - days * day : 0
  const all = history
    .filter((r) => r.at >= 0 && r.at <= now)
    .reverse()
    .sort((a, b) => b.at - a.at)
  const rows = all.filter((r) => r.at >= start)
  const artists = group(rows, artist),
    genres = group(rows, genre)
  const tracks = new Set(rows.map((r) => r.key)).size
  const measured = rows.filter((r) => r.session)
  const ms = measured.reduce((s, r) => s + r.session!.ms, 0)
  const completed = rows.filter((r) => r.session?.outcome === "completed")
  const skipped = rows.filter((r) => r.session?.outcome === "skipped")
  const named = artists.reduce((s, g) => s + g.rows.length, 0)
  // Probability two distinct, uniformly sampled labelled starts differ in artist.
  const diversity =
    named < 2
      ? null
      : 1 -
        artists.reduce((s, g) => s + g.rows.length * (g.rows.length - 1), 0) /
          (named * (named - 1))
  const periods = [
    "Night · 00–06",
    "Morning · 06–12",
    "Afternoon · 12–18",
    "Evening · 18–24",
  ].map((name) => ({ name, rows: [] as Listen[] }))
  for (const row of rows)
    periods[Math.floor(new Date(row.at * 1000).getHours() / 6)].rows.push(row)
  const seen = new Set<string>(),
    discoveries: Listen[] = [],
    milestones: { at: number; count: number; row: Listen }[] = []
  for (let i = all.length - 1; i >= 0; i--) {
    const r = all[i]
    if (seen.has(r.key)) continue
    seen.add(r.key)
    if (r.at >= start) {
      discoveries.unshift(r)
      if (
        [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2000, 4000].includes(seen.size)
      )
        milestones.unshift({ at: r.at, count: seen.size, row: r })
    }
  }
  const months = group(rows, (r) => {
    const d = new Date(r.at * 1000)
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0")
  })
    .sort((a, b) => b.name.localeCompare(a.name))
    .map((g) => ({ ...g, lead: group(g.rows, artist)[0]?.name }))
  const forgotten = group(all, (r) => r.key).filter(
    (g) =>
      g.rows.length >= 2 &&
      g.rows[0].index !== null &&
      g.rows[0].at <= now - 30 * day,
  )
  const tone = (groups: Group[]) =>
    groups
      .slice(0, 8)
      .reduce((s, g) => s + seedOf(fold(g.name)) * g.rows.length, 0) /
    Math.max(1, rows.length)
  return {
    rows,
    artists,
    genres,
    tracks,
    ms,
    completed,
    skipped,
    measured,
    diversity,
    periods,
    discoveries,
    milestones,
    months,
    forgotten,
    shape: [
      tone(artists),
      tone(genres),
      diversity ?? 0,
      tracks / Math.max(1, rows.length),
      ...periods.map((g) => g.rows.length / Math.max(1, rows.length)),
    ],
  }
}
