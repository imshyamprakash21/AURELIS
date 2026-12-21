import test from "node:test"
import assert from "node:assert/strict"
import { portrait, timeLabel } from "../src/native/portrait.ts"

const now = 1_800_000_000,
  day = 86400
const row = (key, days, artist = "A", genre = "Soul", session = null) => ({
  at: now - days * day,
  title: key,
  artist,
  genre,
  key,
  album: "",
  index: 0,
  session,
})
test("empty, missing and legacy data never imply measured time", () => {
  assert.equal(portrait([], 0, now).diversity, null)
  const d = portrait([row("one", 1, "Unknown artist", null)], 0, now)
  assert.equal(d.measured.length, 0)
  assert.equal(d.genres.length + d.artists.length, 0)
  assert.equal(d.tracks, 1)
  assert.equal(d.discoveries.length, 1)
  assert.equal(d.diversity, null)
})
test("retained identities, diversity, sessions and periods", () => {
  const rows = [
    row("x", 6),
    row("z", 4, "a", "soul", { ms: 420, outcome: "skipped" }),
    row("x", 0, "B", "Folk", { ms: 50000, outcome: "completed" }),
  ]
  const d = portrait(rows, 7, now)
  assert.equal(d.ms, 50420)
  assert.equal(d.artists[0].rows.length, 2)
  assert.equal(d.genres[0].rows.length, 2)
  assert.equal(d.tracks, 2)
  assert.ok(Math.abs(d.diversity - 2 / 3) < 1e-8)
  assert.equal(d.skipped.length, 1)
  assert.equal(d.completed.length, 1)
  assert.equal(
    d.periods.reduce((sum, g) => sum + g.rows.length, 0),
    3,
  )
  assert.equal(
    d.periods[Math.floor(new Date(now * 1000).getHours() / 6)].rows.length,
    3,
  )
  assert.equal(timeLabel(d.ms), "50s")
  assert.notDeepEqual(d.shape, portrait(rows.slice(0, 2), 7, now).shape)
})
test("filters retain first-ever context and rediscovery excludes missing and recent tracks", () => {
  const old = [
    row("a", 99),
    row("b", 93),
    row("c", 87),
    row("b", 55),
    { ...row("c", 38), index: null },
  ]
  const d = portrait(
    [...old, row("a", 7), row("today", 0), row("future", -1)],
    7,
    now,
  )
  assert.deepEqual(
    d.rows.map((r) => r.key),
    ["today", "a"],
  )
  assert.deepEqual(
    d.discoveries.map((r) => r.key),
    ["today"],
  )
  assert.deepEqual(
    d.forgotten.map((g) => g.name),
    ["b"],
  )
  assert.equal(d.milestones.length, 0)
  assert.ok(portrait(old, 0, now).months.length >= 2)
})
