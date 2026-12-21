import assert from "node:assert/strict"
import test from "node:test"
import {budget,paintClock,observeFrame,visuals} from "../src/aurelis/quality.ts"

test("adaptive changes only visual cadence, with explicit overrides",()=>{
  assert.equal(budget("Full",true,true),false)
  assert.equal(budget("Economy",false,false),true)
  assert.equal(budget("Adaptive",true,false),true)
  assert.equal(budget("Adaptive",false,false),false)
  for(let i=1;i<=120;i++)observeFrame(i*35,false)
  assert.equal(visuals.slow,true)
  observeFrame(8000,true)
  for(let i=1;i<=600;i++)observeFrame(8000+i*16,false)
  assert.equal(visuals.slow,false)
})

test("animation budgets follow irregular display refresh without catch-up bursts",()=>{
  for (const hz of [60,90,120,144,165]) {
    const paint=paintClock()
    let count=0
    for(let n=0;n<hz*10;n++)if(paint(n*1000/hz,60))count++
    assert.ok(Math.abs(count-600)<=1, String(count))
    assert.ok(paint(60000,30))
    assert.ok(!paint(60001,30))
  }
})
