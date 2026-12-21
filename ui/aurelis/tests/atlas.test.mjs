import test from "node:test"
import assert from "node:assert/strict"
import { entries } from "../src/native/atlasRows.ts"
test("Atlas preserves queue identity across filters, albums and large index IDs", () => {
  const rows = Array.from({ length: 50001 }, (_, i) => ({
    title: "Song " + i,
    id: String(9007199254740992n + BigInt(i)),
    artist: "Band " + (i % 5),
    genre: "Jazz",
    album: "Live",
  }))
  assert.equal(
    entries(rows, "Recently Added", undefined, "", "")[0].index,
    50000,
  )
  const groups = entries(rows, "Albums", undefined, "", "A–Z")
  assert.equal(groups.length, 5)
  assert.equal(entries(rows, "Artists", undefined, "", "A–Z").length, 5)
  assert.equal(entries(rows, "Genres", undefined, "", "A–Z").length, 1)
  const records = groups.flatMap((g) =>
    entries(rows, "Albums", g.group, "", "A–Z").map((e) => e.index),
  )
  assert.equal(new Set(records).size, 50001)
  assert.equal(
    entries(rows, "All Recordings", undefined, "song 49999", "Z–A")[0].index,
    49999,
  )
})
