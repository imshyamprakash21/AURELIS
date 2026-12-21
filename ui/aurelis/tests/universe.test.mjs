import test from "node:test"
import assert from "node:assert/strict"
import {
  Catalog,
  fold,
  MAX_BODIES,
  PAGE_SIZE,
} from "../src/native/gravity.ts"
import { Orbits, steer, wheelMode } from "../src/native/orbits.ts"
import { fixture, base } from "./catalog-fixture.mjs"

function index(records) {
  const catalog = new Catalog()
  catalog.append(records)
  catalog.finish()
  return catalog
}
test("incremental song, artist, album, Unicode and paste follow the same order", () => {
  const rows = fixture(100)
  Object.assign(rows[99], {
    title: "Été Straße",
    artist: "ΛΟΓΟΣ",
    album: "東京",
    albumArtist: "Ирина",
  })
  const c = index(rows)
  for (const query of [
    "é",
    "E\u0301T",
    "ÉTÉ Str",
    "STRASSE",
    "λογος",
    "東",
    "東京",
    "ирИ",
    "fi",
    "fixture 1",
    "no match",
  ]) {
    const r = c.view({ ...base, query })
    assert.deepEqual(r, index(rows).view({ ...base, query }))
    if (!query.startsWith("fi") && query !== "no match")
      assert.equal(r.results[0].index, 99)
  }
  assert.equal(fold("İSTANBUL"), "istanbul")
  assert.equal(c.view({ ...base, query: "no match" }).total, 0)
})
test("albums distinguish owners, group compilation artists, and ignore absent tags", () => {
  const rows = fixture(4)
  rows[1].artist = "Another singer"
  rows[1].albumArtist = rows[0].artist
  rows[2].artist = "Unrelated"
  Object.assign(rows[3], { artist: null, genre: null, album: null })
  const c = index(rows)
  const result = c.view({
    ...base,
    scope: { index: 0, kind: "album", name: rows[0].album },
  })
  assert.deepEqual(
    result.results.map((b) => b.index),
    [0, 1],
  )
  assert.equal(
    c.view({ ...base, current: 3 }).bodies.find((b) => b.index === 3).weight,
    0.08,
  )
})
test("frequency saturates, recency halves after two weeks and unretained starts clear", () => {
  const c = index(fixture(16))
  const now = 2e9
  const find = () => c.view({ ...base, query: "Fixture 0" }).results[0]
  const before = find()
  c.history(Array(45).fill([0, now]), now)
  assert.ok(Math.abs(find().weight - 1) < 1e-9)
  c.history(Array(32).fill([0, now - 14 * 86400]), now)
  assert.ok(Math.abs(find().weight - 0.95) < 1e-9)
  c.history([[0, now + 100]], now)
  assert.ok(!find().reason.includes("Last played"))
  c.history([], now)
  assert.deepEqual(find(), before)
})
test("seeds survive reordering and listening, Explore reaches all recordings", () => {
  const rows = fixture(100)
  const c = index(rows),
    reversed = index([...rows].reverse())
  const lookup = { ...base, query: "fixture 73" }
  const old = c.view(lookup).results[0]
  c.history([[73, 100]], 101)
  for (const next of [c, reversed]) {
    const item = next.view(lookup).results[0]
    assert.equal(item.key, old.key)
    assert.equal(item.seed, old.seed)
  }
  const found = new Set()
  for (let explore = 0; explore < 34; explore++) {
    for (const b of c.view({ ...base, explore }).bodies)
      if (b.kind === "track") found.add(b.key)
  }
  assert.equal(found.size, 100)
})
test("pool and page sizes remain bounded including the final page", () => {
  const c = index(fixture(50001))
  assert.equal(c.finish(), 50001)
  assert.ok(c.view(base).bodies.length <= MAX_BODIES)
  const page = c.view({ ...base, query: "fixture" })
  assert.equal(page.total, 50001)
  assert.equal(page.results.length, PAGE_SIZE)
  const last = c.view({ ...base, query: "fixture", page: 6250 })
  assert.equal(last.results.length, 1)
  assert.equal(last.results[0].index, 50000)
})
test("camera input routes and bounds, smooth search and exact return to previous camera", () => {
  assert.equal(wheelMode(64, 2, false), "rotate")
  assert.equal(wheelMode(0, 60, false), "zoom")
  assert.equal(wheelMode(20, -4, true), "zoom")
  const o = new Orbits(),
    c = index(fixture(80))
  steer(o.goal, 50, 0, "rotate")
  steer(o.goal, 0, -5000, "zoom")
  assert.deepEqual(o.goal, { angle: 0.25, zoom: 1.85 })
  steer(o.goal, 0, 5000, "zoom")
  assert.equal(o.goal.zoom, 0.72)
  const saved = { ...o.goal }
  o.sync(c.view(base).bodies, false)
  o.frame(1280, 800, 0.016, "", "", 0, false, true, 0)
  const body = o.points.find(
    (p) => p.data.index === 0 && p.data.kind === "track",
  )
  o.sync(c.view({ ...base, query: "fixture 0" }).bodies, true)
  o.frame(1280, 800, 0.016, "", "", 0, true, false, 0)
  assert.ok(o.points.includes(body))
  assert.ok(o.eye.angle > 0 && o.eye.angle < saved.angle)
  steer(o.goal, 15, 0, "rotate")
  o.sync(c.view({ ...base, query: "fixture" }).bodies, true)
  o.sync(c.view(base).bodies, false)
  assert.deepEqual(o.goal, saved)
})
test("labels avoid the logo, planets and each other at desktop and minimum size", () => {
  const c = index(fixture(500))
  for (const [w, h] of [
    [960, 640],
    [1280, 800],
    [1920, 1080],
  ]) {
    const o = new Orbits()
    for (const query of ["", "fixture"]) {
      const scene = c.view({ ...base, query })
      o.sync(scene.bodies, !!query)
      for (let i = 0; i < 36; i++) {
        o.goal.angle = i * 0.17
        o.frame(w, h, 0.016, "", "", 0, !!query, true, 0)
        const visible = o.points.filter((p) => p.visible)
        assert.ok(visible.length >= 5)
        const blocks = [[w / 2 - 64, h / 2 - 64, 128, 128]]
        for (const p of visible)
          blocks.push([
            p.x - p.radius,
            p.y - p.radius,
            2 * p.radius,
            2 * p.radius,
          ])
        for (const { labelX: x, labelY: y, label } of visible) {
          if (!label) continue
          assert.ok(
            !blocks.some(
              ([a, b, c, d]) =>
                x < a + c && x + 156 > a && y < b + d && y + 40 > b,
            ),
          )
          blocks.push([x, y, 156, 40])
        }
      }
    }
  }
})

import { planeSize } from "../src/native/depth.ts"

test("all 191 or 192 recordings have a visible, full planet at every window size", () => {
  for (const count of [191, 192]) {
    const c = index(fixture(count))
    for (const [w, h] of [[960,640], [1024,576], [1280,720], [1536,938], [1600,1000], [2560,1440]]) {
      for (const query of ["", "Fixture 1"]) {
        const o = new Orbits()
        const layer = { start: 0, size: planeSize(w,h) }
        o.sync(c.view({ ...base, layer, query }).bodies, !!query)
        for (const zoom of [1, .72, 1.85]) {
          for (const angle of [0, .94, 3.28]) {
            Object.assign(o.goal, { zoom, angle })
            o.frame(w,h,.016,"","",0,!!query,true,0)
            const tracks = o.points.filter(p => p.data.kind === "track")
            assert.equal(tracks.length, count)
            assert.equal(new Set(tracks.map(p => p.data.index)).size, count)
            for (const [i,p] of tracks.entries()) {
              const {x,y,radius:r} = p
              const where = [w,h,query,zoom,angle,i].join(" ")
              assert.ok(p.visible && x>=r && y>=r && x+r<=w && y+r<=h, "bounds " + where)
              assert.ok(Math.hypot(x-o.system.cx,y-o.system.cy) > 36+r, "center " + where)
              if (zoom!==1) continue
              if (!query) assert.ok(2*r >= (w>=1536?30:18), "diameter " + 2*r + " at " + where)
              for (let j=0;j<i;j++) {
                const other = tracks[j]
                const dist = Math.hypot(x-other.x,y-other.y)
                assert.ok(dist >= r+other.radius, "overlap " + where + " by " + (r+other.radius-dist))
              }
            }
          }
        }
      }
    }
  }
})
test("large libraries can reach every recording without duplicate song planets", () => {
  const c = index(fixture(5001)), found = new Set()
  const size = planeSize(1280,720)
  for(let start=0;start<5001;start+=size) {
    const scene = c.view({...base,layer:{start,size}})
    const tracks = scene.bodies.filter(b => b.kind === "track").map(b => b.index)
    assert.equal(new Set(tracks).size,tracks.length)
    for(const i of tracks) found.add(i)
  }
  assert.equal(found.size,5001)
})

test("compact orbits keep each song visible after rotating into a crowded corner", () => {
  for (const count of [7, 12, 15, 19]) {
    const c = index(fixture(count))
    for (const query of ["", "fixture 1"]) {
      const o = new Orbits()
      o.sync(c.view({ ...base, query, layer: {start:0, size:200} }).bodies, !!query)
      for (let i=0; i<18; i++) {
        o.goal.angle = i/3
        o.frame(1024,576,.03,"","",0,!!query,true,0)
        assert.equal(o.points.filter(p => p.data.kind === "track" && p.visible).length,count)
      }
    }
  }
})
