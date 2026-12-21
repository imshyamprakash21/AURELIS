// Run with Node 24. Separate processes keep heap figures independent of suite order.
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { Catalog } from "../src/native/gravity.ts"
import { Orbits } from "../src/native/orbits.ts"
import { base, fixture } from "./catalog-fixture.mjs"

const n = Number(process.argv[2])
if (!n) {
  for (const count of [100, 1000, 10000, 50000]) {
    const result = spawnSync(
      process.execPath,
      ["--expose-gc", fileURLToPath(import.meta.url), String(count)],
      { stdio: "inherit" },
    )
    if (result.status !== 0) process.exit(1)
  }
} else {
  const start = performance.now.bind(performance)
  const round = (v) => Math.round(v * 1000) / 1000
  const summary = (values) => {
    const sorted = values.toSorted((a, b) => a - b)
    return {
      median: round(sorted[Math.floor(values.length * 0.5)]),
      p95: round(sorted[Math.floor(values.length * 0.95)]),
    }
  }
  global.gc()
  const heap = process.memoryUsage().heapUsed
  const cat = new Catalog()
  let t = start()
  const source = fixture(n)
  for (let i = 0; i < n; i += 384) cat.append(source.slice(i, i + 384))
  cat.history(
    Array.from({ length: Math.min(4096, n) }, (_, i) => [
      i,
      1_700_000_000 - i * 86400,
    ]),
    1_700_000_000,
  )
  const recordings = cat.finish()
  const loadMs = round(start() - t)
  source.length = 0
  global.gc()
  const heapMiB = round((process.memoryUsage().heapUsed - heap) / 2 ** 20)
  const model = new Orbits()
  const request = {...base, layer:{start:0,size:200}}
  const scene = cat.view(request)
  model.sync(scene.bodies, false)
  const project = () =>
    model.frame(1280, 800, 1 / 60, "", "", 0, false, false, 0.25)
  for (let i = 0; i < 80; i++) project()
  const projection = [],
    first = [],
    incremental = []
  const cpu0 = process.cpuUsage()
  for (let i = 0; i < 1000; i++) {
    t = start()
    project()
    projection.push(start() - t)
  }
  const cpu = process.cpuUsage(cpu0)
  const projectionCpuMs = round((cpu.user + cpu.system) / 1000)
  for (let i = 0; i < 24; i++) {
    for (const query of [
      "f",
      "fi",
      "fix",
      "fixture ",
      "fixture 8",
      "a",
      "ar",
      "art",
      "artist 2",
      "s",
      "se",
      "set 3",
    ]) {
      t = start()
      cat.view({ ...request, query })
      if (i >= 4) (query.length === 1 ? first : incremental).push(start() - t)
    }
  }
  console.log(
    JSON.stringify({
      n,
      recordings,
      bodies: scene.bodies.length,
      loadMs,
      heapMiB,
      firstMs: summary(first),
      incrementalMs: summary(incremental),
      projectionMs: summary(projection),
      projectionCpuMs,
    }),
  )
}
