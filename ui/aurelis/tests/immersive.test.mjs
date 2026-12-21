import test from "node:test"
import assert from "node:assert/strict"
import {
  PaletteCache, Response, fallback, intensityOf, legiblePalette, modes, readMode, scenePose,
} from "../src/aurelis/immersion.ts"

const loud = { bass:.8, mid:.7, high:.4, rms:.92, onset:1 }
const silent = { bass:0, mid:0, high:0, rms:0, onset:0 }
const channels = ["bass","mid","treble","energy","flash"]

test("settings migrate the previous spectrum mode and bound intensity", () => {
  assert.equal(readMode("spectrum"),"Spectral")
  assert.equal(readMode("atmosphere"),"Celestial")
  assert.equal(readMode("Lyrical"),"Lyrical")
  assert.equal(readMode(null),"Celestial")
  assert.equal(intensityOf(null),.72)
  assert.equal(intensityOf("0"),0)
  assert.equal(intensityOf("-1"),0)
  assert.equal(intensityOf("1.2"),1)
  assert.equal(intensityOf("bad"),.72)
  for (const narrow of [true,false]) {
    const layouts=modes.map(name=>scenePose(name,narrow))
    assert.equal(new Set(layouts.map(String)).size,3)
    for(const pose of layouts) assert.ok(pose.every(Number.isFinite) && pose[2]>0)
  }
})

test("palette extraction is bounded, cached and separated by resolution and scan", () => {
  const cache=new PaletteCache()
  let reads=0
  function extract() { reads++; return fallback }
  for(let i=0;i<96;i++) cache.get("g-"+i,extract)
  cache.get("g-0",extract)
  cache.get("g-0-small",extract)
  cache.get("g-0",extract)
  assert.equal(reads,97)
  cache.get("g-1",extract)
  assert.equal(reads,98)
  cache.clear()
  cache.get("g-0",extract)
  assert.equal(reads,99)
})

test("pale and dark covers preserve contrast, invalid art gets a fallback",()=>{
  const rgb=color=>color.slice(1).match(/../g).map(c=>parseInt(c,16))
  for(const value of ["#000000","#ffffff","#777777","#f00000","#001aff"]) {
    const out=legiblePalette({ light:value, mid:value, deep:value })
    assert.ok(Math.min(...rgb(out.light))>=152)
    assert.ok(Math.max(...rgb(out.deep))<=99)
  }
  assert.equal(legiblePalette({ ...fallback, deep:"bad" }),fallback)
})

test("regional cues use the corresponding measured features",()=>{
  for(const [input,channel] of [["bass","bass"],["mid","mid"],["high","treble"],["onset","flash"]]) {
    const r=new Response()
    r.update({ ...silent,rms:.12,[input]:.3 },true,.04,1,false)
    for(const key of channels) assert.equal(r[key]>0,key===channel || key==="energy")
  }
  const r=new Response()
  r.update(loud,true,.04,1,false)
  assert.ok(r.flash>r.bass && r.energy>r.mid)
})

test("pause, silence and intensity zero decay without drift or new flashes",()=>{
  for(const [features,playing,amount] of [[loud,false,1],[silent,true,1],[loud,true,0]]) {
    const r=new Response()
    for(let i=0;i<90;i++) r.update(loud,true,.025,.85,false)
    for(const key of channels) assert.ok(r[key]>0 && r[key]<=.85)
    for(let i=0;i<200;i++) r.update(features,playing,.025,amount,false)
    for(const key of channels) assert.ok(r[key]<.001)
    const phase=r.phase
    r.update(features,playing,.05,amount,false)
    assert.ok(r.phase-phase<.0001)
  }
})

test("reduced motion freezes drift, suppresses transients and bounds the light",()=>{
  const r=new Response()
  for(let i=0;i<120;i++) r.update(loud,true,.05,1,true)
  assert.equal(r.phase,0)
  assert.equal(r.flash,0)
  for(const key of channels) assert.ok(r[key]<=.24)
  const a=new Response(), b=new Response()
  for(let i=0;i<30;i++) a.update(loud,true,1/30,1,false)
  for(let i=0;i<120;i++) b.update(loud,true,1/120,1,false)
  for(const key of channels) assert.ok(Math.abs(a[key]-b[key])<1e-6)
})
