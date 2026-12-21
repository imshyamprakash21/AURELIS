import Analyser from "../aurelis/Analyser"
import {encoding} from "../aurelis/encoding"
import { memo, useEffect, useRef, useState } from "react"
import type { Action, Measurement, Result, Transport } from "./bridge"
import { formatTime, type Track } from "../aurelis/library"

type Props = {
  track: Track
  state: Transport
  result: Result | null
  control: (action: Action) => void
  seek?: (s: number) => void
}
const hz = (n: number) =>
  n >= 1000 ? (n / 1000).toFixed(2) + " kHz" : n.toFixed(1) + " Hz"
const num = (n: number | null, unit: string) =>
  n === null ? "—" : (Math.abs(n) < 0.005 ? "0.00" : n.toFixed(2)) + " " + unit
const gradient = [
  [10, 13, 23],
  [32, 41, 68],
  [81, 74, 112],
  [161, 92, 117],
  [229, 141, 102],
  [255, 221, 156],
  [255, 252, 216],
]
const MapView = memo(function MapView({
  r,
  seek,
  elapsed,
}: {
  r: Measurement
  seek?: Props["seek"]
  elapsed: number | null
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [pos, inspect] = useState<[number, number] | null>(null)
  const h = r.edges.length - 1,
    w = r.map.length / h
  useEffect(() => {
    const ctx = ref.current?.getContext("2d")
    if (!ctx) return
    const image = ctx.createImageData(w, h)
    for (let x = 0; x < w; x++)
      for (let y = 0; y < h; y++) {
        const p = Math.max(0, Math.min(5.9999, (r.map[x * h + y] + 960) / 160))
        const a = Math.floor(p),
          t = p - a
        const j = 4 * ((h - y - 1) * w + x)
        for (let z = 0; z < 3; z++)
          image.data[j + z] = gradient[a][z] * (1 - t) + gradient[a + 1][z] * t
        image.data[j + 3] = 255
      }
    ctx.putImageData(image, 0, 0)
  }, [r, w, h])
  const [x, y] = pos ?? [0, 0]
  const value = r.map[x * h + y] / 10
  const at = (n: number) => Math.min(n * r.columnSeconds, r.seconds)
  const clamp = (v: number, size: number) =>
    Math.min(size - 1, Math.max(0, Math.floor(v)))
  return (
    <div className="spectro6">
      <div className="line6">
        <small>Spectrogram　/　Source PCM</small>
        <span id="bin-description">
          {pos
            ? at(x).toFixed(2) +
              "–" +
              at(x + 1).toFixed(2) +
              " s　·　" +
              hz(r.edges[y]) +
              " – " +
              hz(r.edges[y + 1]) +
              "　·　" +
              (value <= -120 ? "≤ −120" : value.toFixed(1)) +
              " dBFS"
            : "Inspect with pointer or arrow keys" +
              (seek ? "　·　Click to seek" : "")}
        </span>
      </div>
      <div className="map6">
        <canvas
          ref={ref}
          width={w}
          height={h}
          tabIndex={0}
          role="group"
          aria-describedby="bin-description"
          aria-label={"Spectrogram. Arrows inspect time and frequency. Shift moves ten bins. Home and End jump to the limits." + (seek ? " Enter seeks." : "")}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            inspect([
              clamp(((e.clientX - box.left) / box.width) * w, w),
              clamp(((box.bottom - e.clientY) / box.height) * h, h),
            ])
          }}
          onPointerLeave={() => inspect(null)}
          onBlur={() => inspect(null)}
          onFocus={() => {
            inspect((old) => old ?? [0, Math.floor(h / 2)])
          }}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            seek?.(at(((e.clientX - box.left) / box.width) * w))
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 1
            if (e.key === "Home" || e.key === "End") inspect([e.key === "Home" ? 0 : w - 1, y])
            else if (e.key === "Enter") seek?.(at(x))
            else if (e.key === "Escape") {
              inspect(null)
              e.currentTarget.blur()
            } else if (e.key.startsWith("Arrow"))
              inspect((previous) => {
                const [col, row] = previous ?? [0, Math.floor(h / 2)]
                return [
                  clamp(
                    col +
                      step * Number(e.key === "ArrowRight") -
                      step * Number(e.key === "ArrowLeft"),
                    w,
                  ),
                  clamp(
                    row +
                      step * Number(e.key === "ArrowUp") -
                      step * Number(e.key === "ArrowDown"),
                    h,
                  ),
                ]
              })
            else return
            e.stopPropagation()
            e.preventDefault()
          }}
        />
        {[0, 1, 2, 3, 4].map((i) => (
          <span
            key={i}
            style={{ bottom: (Math.round((i * h) / 4) / h) * 100 + "%" }}
          >
            {hz(r.edges[Math.round((i * h) / 4)])}
          </span>
        ))}
        {elapsed !== null && (
          <i
            style={{
              left: 100 * Math.min(elapsed / (w * r.columnSeconds), 1) + "%",
            }}
          />
        )}
        {pos && (
          <>
            <i style={{ left: ((x + 0.5) * 100) / w + "%" }} />
            <b style={{ bottom: ((y + 0.5) * 100) / h + "%" }} />
          </>
        )}
      </div>
      <div className="mapaxis6">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <span key={t}>{formatTime(at(t * w))}</span>
        ))}
      </div>
      <div className="line6">
        <p>
          {r.fft.toLocaleString()} samples · Hann ·{" "}
          {(r.rate / r.fft).toFixed(2)} Hz/bin · {r.columnSeconds.toFixed(3)}{" "}
          s/column
        </p>
        <span className="scale6">
          −96 <i /> 0 dBFS
        </span>
      </div>
    </div>
  )
})

function Fields({ rows }: { rows: [string, string][] }) {
  return (
    <dl>
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

const Findings = memo(function Findings({ r }: { r: Measurement }) {
  const bounds = [20, 250, 2000, 6000, 20000, r.rate / 2]
  const silent = r.rms === null
  return (
    <>
      <div className="columns6">
        <section>
          <small>Loudness &amp; dynamics</small>
          <Fields
            rows={[
              ["Integrated", num(r.lufs, "LUFS")],
              ["Loudness range", num(r.range, "LU")],
              ["Sample peak", num(r.peak, "dBFS")],
              ["True peak · estimate", num(r.truePeak, "dBTP")],
              ["RMS", num(r.rms, "dBFS")],
              ["Crest factor", num(r.crest, "dB")],
            ]}
          />
          <p>
            EBU R128 · LRA requires 10 s here. {r.rate >= 192000 ? "At this rate the peak estimate uses the sample peak." : `Peak estimate uses ${r.rate < 96000 ? 4 : 2}× interpolation.`} A dash means insufficient signal
            or an unavailable measurement.
          </p>
        </section>
        <section>
          <small>Frequency distribution</small>
          {r.bandPower.map(
            (v, i) =>
              bounds[i] < r.rate / 2 && (
                <div className="band6" key={i} title={v === null ? "No measurable power" : v.toFixed(5) + "% of measured spectral power"}>
                  <span>
                    {bounds[i].toLocaleString()}–
                    {Math.min(bounds[i + 1], r.rate / 2).toLocaleString()} Hz
                  </span>
                  <div>
                    <i style={{ width: (v ?? 0) + "%" }} />
                  </div>
                  <b>{v === null ? "—" : v.toFixed(2) + "%"}</b>
                </div>
              ),
          )}
          <p>
            Share of summed spectral power from 20 Hz to Nyquist. Bin centers
            determine membership.
          </p>
        </section>
        <section>
          <small>Stereo characteristics</small>
          {r.channels === 2 ? (
            <>
              <Fields
                rows={[
                  ["Left RMS", num(r.left, "dBFS")],
                  ["Right RMS", num(r.right, "dBFS")],
                  ["Balance · R − L", num(r.balance, "dB")],
                  ["Correlation", r.correlation?.toFixed(4) ?? "—"],
                ]}
              />
              <p>
                Positive balance favors the right. Correlation ranges from −1
                for opposite polarity to +1 for identical shape.
              </p>
            </>
          ) : (
            <p>Mono source. Stereo metrics are unavailable.</p>
          )}
        </section>
      </div>
      <section className="integrity6">
        <small>Audio integrity　/　Observations</small>
        <p>
          {silent
            ? "Decoded digital silence. "
            : r.truePeak !== null && r.truePeak > 0
              ? "Estimated intersample level exceeds digital full scale. "
              : ""}
          {r.nearRail.toLocaleString()} channel samples at or above 99.9% of
          full scale, including {r.over.toLocaleString()} above 100%. These
          counts alone cannot establish clipping or provenance.
        </p>
        <p>
          Decoded {r.seconds.toFixed(3)} s · {r.rate.toLocaleString()} Hz ·{" "}
          {r.channels} ch · Meter v{r.version}
        </p>
      </section>
      <details>
        <summary>Measurement references and limits</summary>
        <p>
          Source samples precede gain, channel conversion and resampling.
          Integrated loudness is gated and K-weighted. True peak uses{" "}
          {r.rate < 96000
            ? "4× interpolation"
            : r.rate < 192000
              ? "2× interpolation"
              : "sample peaks at this rate without interpolation"}
          . RMS averages channel power relative to a constant of magnitude 1.
          Crest factor compares the maximum absolute sample to that RMS.
        </p>
        <p>
          The spectrogram combines stereo power without downmix cancellation.
          Each row integrates a distinct set of FFT bins. Time columns average
          window power at 50% overlap. End windows use zero padding. The color
          scale saturates below −96 dBFS and the inspector floors at −120 dBFS.
          Narrow tones may spread across rows.
        </p>
      </details>
    </>
  )
})

// Remember only recently measured IDs. The native cache checks the file
// identity and algorithm again before returning any result.
const recent = new Set<string>()
export default function Laboratory({
  track,
  state,
  result,
  control,
  seek,
}: Props) {
  const f = track.format
  const job = result?.index === track.native!.index ? result : null
  const running = !!job && job.progress < 100
  const r = job?.report
  useEffect(()=>{
    if(r){
      recent.add(track.id)
      if(recent.size>8)recent.delete(recent.values().next().value!)
    }
  },[r,track.id])
  useEffect(()=>{
    if(!job && recent.delete(track.id))control({type:"analyse",index:track.native!.index})
  },[track.id])
  const resample =
    state.rate && f.sampleRate
      ? state.rate === f.sampleRate
        ? "Matching rates"
        : "Resampled"
      : "—"
  return (
    <section className="studio lab6">
      <div className="sheet6">
        <header className="heading6">
          {track.native?.image && <img alt="" src={track.native.image} />}
          <div>
            <small>Acoustic Observatory　/　{track.artist}</small>
            <h1>{track.title}</h1>
          </div>
          <div className="run6">
            <button
              className="pill6"
              onClick={() =>
                control(
                  running
                    ? { type: "cancelAnalysis" }
                    : { type: "analyse", index: track.native!.index },
                )
              }
            >
              {running
                ? "Cancel analysis"
                : r
                  ? "Check file again"
                  : "Analyse full track"}
            </button>
            <p role="status">
              {running
                ? job.progress < 10
                  ? "Checking file…"
                  : track.duration
                    ? "Decoding · " + job.progress + "%"
                    : "Decoding…"
                : (job?.error ??
                  (r
                    ? (job.cached ? "Cached · verified" : "Measured locally") +
                      " · " +
                      job.elapsed +
                      " ms"
                    : "On demand · local only"))}
            </p>
            {running && (
              <progress
                max={100}
                value={track.duration ? job.progress : undefined}
              />
            )}
          </div>
        </header>
        {r ? (
          <MapView r={r} seek={seek} elapsed={seek ? state.elapsed : null} />
        ) : (
          <div className="monitor">
            <small>Live output　/　Power spectrum</small>
            <Analyser variant="standard" active />
            <p>{running ? "Measuring the original recording in the background." : "Analyse the source to inspect its spectrogram, spectral balance, loudness and stereo image."}</p>
          </div>
        )}
        {r && <Findings r={r} />}
        <div className="source6">
          <section>
            <small>Source file　/　Library metadata</small>
            <Fields
              rows={[
                ["File", f.path],
                ["Container · codec", f.container + " · " + (f.codec || "—")],
                [
                  "Encoding",
                  encoding(f),
                ],
                [
                  "Source rate · depth",
                  (f.sampleRate ? hz(f.sampleRate) : "—") +
                    " · " +
                    (f.bitDepth ? f.bitDepth + " bit" : "—"),
                ],
                [
                  "Channels · duration",
                  f.channels +
                    " · " +
                    (track.duration ? formatTime(track.duration) : "—"),
                ],
                ["File average", f.bitrate ? f.bitrate + " kbps" : "—"],
              ]}
            />
            <p>
              File average includes tags and artwork. Format alone cannot
              establish source quality.
            </p>
          </section>
          <section>
            <small>Signal path　/　{state.status}</small>
            <Fields
              rows={[
                ["Decode", "Symphonia · f32"],
                ["Rate conversion", resample],
                ["App gain", Number((state.volume * 100).toFixed(2)) + "%"],
                [
                  "Output stream",
                  state.rate
                    ? hz(state.rate) + " · " + state.channels + " ch · f32"
                    : "Unavailable",
                ],
                ["Device", state.device ?? "Unavailable"],
                ["System mixer · DAC", "Unverified"],
              ]}
            />
            <p>
              Output measurements precede the system mixer. Bit-perfect delivery is unverified.
            </p>
          </section>
        </div>
      </div>
    </section>
  )
}
