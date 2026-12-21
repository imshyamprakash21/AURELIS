import test from "node:test"
import assert from "node:assert/strict"
import { lineAt, timed, wordProgress } from "../src/aurelis/lrc.ts"
import {
  NATIVE_BAND_COUNT as N, EXTENDED_COUNT as E, precisionX, Measurements, PlaybackClock, bandEdge, resolution, setExtended, setOutputRate,
} from "../src/aurelis/measurements.ts"

test("120 contiguous log intervals stay fixed across rates, including unresolved bands", () => {
  for (const rate of [32000,44100,48000,88200,96000,192000]) {
    setOutputRate(rate)
    assert.equal(bandEdge(0,N),20)
    assert.equal(bandEdge(120,N),20000)
    for (let i=0;i<120;i++) {
      const lo = bandEdge(i,N), hi = bandEdge(i+1,N)
      assert.ok(Math.abs(hi / lo - 1000**(1/120)) < 1e-12)
      const info = resolution(lo,hi,rate)
      if (hi > rate/2) assert.equal(info,undefined)
      else assert.ok((hi-lo)/info.spacing >= 2.5)
    }
  }
  assert.equal(resolution(20,bandEdge(1,N),48000).spacing,0.3662109375)
  assert.equal(resolution(20,bandEdge(1,N),0),undefined)
})

test("extended slots reach 20, 23 and 25 kHz only at supported output rates", () => {
  setExtended(true)
  try {
    setOutputRate(96000)
    assert.deepEqual([37,38,39,40].map(i=>bandEdge(i,40)),[18000,21500,24000,25000])
    setOutputRate(44100)
    assert.deepEqual([39,40].map(i=>bandEdge(i,40)),[18000,22050])
  } finally { setExtended(false) }
})

test("separate measurements, short peaks and reset retain true silence and unavailable states", () => {
  const data = new Measurements()
  const frame = Array(2*(N+E)).fill(-32768)
  frame[0] = -1200
  frame[N+E] = -1200
  frame[40] = -111
  frame[N+E+40] = -52
  frame[120] = -41
  frame[N+E+120] = -32
  data.accept(frame)
  assert.ok(Number.isNaN(data.current[1]))
  assert.equal(data.current[0], -120)
  assert.equal(data.current[120].toFixed(1), "-4.1")
  assert.equal(data.maximum[40].toFixed(1), "-5.2")
  data.accept(Array(2*(N+E)).fill(-1200))
  assert.equal(data.maximum[40].toFixed(1), "-5.2")
  assert.equal(data.peaks[40], -120)
  data.clear()
  assert.ok(data.current.every(Number.isNaN) && data.maximum.every(Number.isNaN))
  data.accept(Array(40).fill(1))
  assert.ok(data.current.every(Number.isNaN))
})

test("standard lines have no word timing, empty lines and end markers create instrumental gaps", () => {
  const lines = timed([
    { time: 1, text: "कहाँ", segments: [] },
    { time: 3, text: "", segments: [] },
    { time: 5, text: "新歌", segments: [[5,"新"],[5.5,"歌"],[6,""]] },
    { time: 10, text: "Last", segments: [[10,"Last"]] },
  ],0)
  assert.equal(lineAt(lines,0.99),-1)
  assert.equal(lines[0].words, undefined)
  assert.equal(lines[lineAt(lines,4)].text,"")
  assert.equal(lines[2].words.length,2)
  assert.equal(wordProgress(lines[2].words[1],5.625),.25)
  assert.equal(lines[lineAt(lines,6)].text,"")
  assert.equal(lines[4].words[0].end, Infinity)
  assert.equal(wordProgress(lines[4].words[0],10),1)
  assert.equal(lineAt(timed([],12),3),-1)
})

test("native clock follows playback, freezes on pause and rejects late seek and track frames", () => {
  let ms = 0
  const clock = new PlaybackClock(.35, () => ms)
  clock.set(0,true,1)
  ms = 400
  assert.equal(clock.now(),0)
  clock.sync(1.5,1)
  ms += 50
  assert.equal(clock.now(),1.55)
  clock.set(1.56,false,1)
  ms += 10000
  assert.equal(clock.sync(1.7,1),false)
  assert.equal(clock.now(),1.56)
  clock.set(1.56,true,1)
  ms += 100
  assert.ok(Math.abs(clock.now()-1.66)<1e-9)
  clock.set(12,true,2)
  assert.equal(clock.sync(2,1),false)
  clock.set(0,true,3)
  clock.set(0,true,4)
  assert.equal(clock.sync(12.1,2),false)
  assert.equal(clock.sync(.7,3),false)
  assert.equal(clock.sync(.25,4),true)
  ms += 5000
  assert.equal(clock.now(),.6)
})

test("upper intervals are equal columns with full-band Nyquist gating",()=>{
  setExtended(false)
  assert.equal(N,123)
  for(let i=0;i<=N;i++)assert.ok(Math.abs(precisionX(bandEdge(i,N))-i/N)<1e-10)
  assert.deepEqual([120,121,122,123].map(i=>bandEdge(i,N)),[20000,21000,22000,23000])
  assert.equal(resolution(22000,23000,44100),undefined)
  assert.ok(resolution(22000,23000,48000))
})
import { encoding } from "../src/aurelis/encoding.ts"
test("encoding policy requires measured source properties",()=>{
  for(const codec of ["FLAC","PCM","ALAC"]){
    for(const [sampleRate,bitDepth,label] of [[44100,16,"CD Resolution Lossless"],[44100,24,"Lossless"],[96000,16,"Lossless"],[48000,24,"Lossless"],[88200,24,"Hi-Res Lossless"],[96000,undefined,"Unverified"],[0,24,"Unverified"]])
      assert.equal(encoding({codec,sampleRate,bitDepth}),label)
  }
  for(const codec of ["AAC","MP3","Opus","Vorbis"]) assert.equal(encoding({codec,sampleRate:96000,bitDepth:24}),"Lossy")
  assert.equal(encoding({codec:"Unknown",sampleRate:96000,bitDepth:24}),"Unverified")
})
