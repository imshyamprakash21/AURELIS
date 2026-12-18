import { useEffect, useMemo, useRef, useState } from "react"
import Universe from "../Universe"
import NowPlaying from "../aurelis/NowPlaying"
import Opening from "../aurelis/Opening"
import CenterSymbol from "../aurelis/CenterSymbol"
import { AurelisMark } from "../aurelis/Logo"
import { environment, startEnvironment } from "../aurelis/audio"
import { formatTime, type Track } from "../aurelis/library"
import { usePlayer } from "./bridge"
import "./native.css"

type Screen = "intro" | "universe" | "nowPlaying" | "library" | "dna" | "analysis"
const nav = [
  ["universe", "Universe"],
  ["library", "Library"],
  ["dna", "Listening DNA"],
  ["analysis", "Analysis"],
] as const

function Ranking({ label, rows }: { label: string; rows: [string, number][] }) {
  return (
    <div className="an-orbits native-ranking">
      <h2 className="tiny-label">{label.toUpperCase()}</h2>
      {!rows.length && <p>No recorded starts for this group.</p>}
      {rows.map(([name, count], i) => (
        <div className="an-row" key={i}>
          <span className="an-rank">{i + 1}</span>
          <span className="an-name" title={name}>
            {name}
          </span>
          <span className="an-bar">
            <i
              style={{
                width: `${(100 * count) / rows[0][1]}%`,
                background: "#e9c3a0",
              }}
            />
          </span>
          <span className="an-num">{count}</span>
        </div>
      ))}
    </div>
  )
}

export default function NativeApp() {
  const {
    history,
    state,
    track,
    library,
    page,
    error,
    setError,
    control,
    choose,
    choosing,
    query,
    setQuery,
    list,
  } = usePlayer()
  const [screen, setScreen] = useState<Screen>("intro")
  const [forming, setForming] = useState(false)
  const [arrived, setArrived] = useState(false)
  const [menu, setMenu] = useState(false)
  const [offsets, setOffsets] = useState<number[]>([])
  const lastSwipe = useRef(0)
  const shell = useRef<HTMLElement>(null)
  const intro = screen === "intro"
  const busy = choosing || library.scanning
  const playing = state.status === "playing"
  const active = playing || state.status === "paused"
  const canPrev = (state.index ?? 0) > 0
  const canNext = (state.index ?? 0) + 1 < library.count
  const volume = Math.round(state.volume * 100)
  const duration = state.duration ?? track?.duration ?? 0
  const current = useMemo(
    () =>
      track && duration !== track.duration ? { ...track, duration } : track,
    [track, duration],
  )
  // Bound pairwise orbit layout. Search and pagination cover the entire collection.
  const orbit = useMemo(
    () =>
      current
        ? [
            current,
            ...page.songs.filter((t) => t.id !== current.id).slice(0, 8),
          ]
        : [],
    [current, page.songs],
  )
  const visit = (to: Screen) => {
    setMenu(false)
    setArrived(false)
    setScreen(to)
    setQuery("")
    setOffsets([])
    if (!query && offsets.length) void list(0, "")
  }
  const select = (t: Track) => {
    setError("")
    void control({ type: "play", index: t.native!.index })
  }
  const open = (t: Track) => {
    if (t.id !== track?.id || state.index === null || screen === "library")
      select(t)
    visit("nowPlaying")
  }
  const toggle = () => {
    if (track) void control({ type: "toggle" })
  }
  const seek = (seconds: number) => {
    if (active && state.index !== null && duration)
      void control({
        type: "seek",
        index: state.index,
        seconds: Math.max(0, Math.min(duration, seconds)),
      })
  }

  useEffect(() => {
    startEnvironment(() => shell.current)
  }, [])
  useEffect(() => {
    if (track) environment.setTrack(track)
  }, [track])
  useEffect(() => {
    setOffsets([])
  }, [library.generation, query])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        intro ||
        e.defaultPrevented ||
        e.target instanceof HTMLInputElement ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return
      const k = e.key.toLowerCase()
      if (k === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        if (!e.repeat) toggle()
      } else if (k === "arrowleft" || k === "arrowright") {
        if (active) {
          e.preventDefault()
          seek(state.elapsed + (k === "arrowleft" ? -5 : 5))
        }
      } else if (!document.querySelector(".imv")) {
        if (k === "n" && track) visit("nowPlaying")
        if (k === "u" || k === "escape") visit("universe")
        if (k === "d") visit("dna")
        if (k === "a") visit("analysis")
      }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  })

  // Route a deliberate horizontal trackpad gesture through the same absolute seek.
  useEffect(() => {
    const wheel = (event: WheelEvent) => {
      if (
        !active ||
        intro ||
        event.ctrlKey ||
        Math.abs(event.deltaX) < 6 ||
        Math.abs(event.deltaX) < Math.abs(event.deltaY) * 1.5 ||
        event.target instanceof HTMLInputElement
      )
        return
      event.preventDefault()
      if (performance.now() - lastSwipe.current > 450) {
        lastSwipe.current = performance.now()
        seek(state.elapsed + Math.sign(event.deltaX) * 5)
      }
    }
    window.addEventListener("wheel", wheel, { passive: false })
    return () => window.removeEventListener("wheel", wheel)
  })

  const folder = (
    <button
      className="player-link native-folder"
      disabled={busy}
      onClick={() => {
        setMenu(false)
        void choose()
      }}
    >
      {library.scanning
        ? "Scanning…"
        : choosing
          ? "Choosing…"
          : "Choose folder"}
    </button>
  )
  const empty = !track && !intro
  return (
    <main
      ref={shell}
      className={`app-shell native view-${screen} ${
        intro
          ? forming
            ? "is-forming"
            : "is-dark"
          : arrived
            ? "just-arrived is-forming"
            : ""
      }`}
    >
      <div className="ambient-field" aria-hidden="true">
        <i className="ambient-core" />
        <i className="ambient-drift" />
      </div>
      <header className="topbar" inert={intro}>
        <button
          className="brand"
          onClick={() => visit("universe")}
          aria-label="AURELIS — return to your universe"
        >
          <AurelisMark size={22} />
        </button>
        <nav className="primary-nav" aria-label="Destinations">
          {nav.map(([id, label]) => (
            <button
              key={id}
              className={
                screen === id || (id === "universe" && screen === "nowPlaying")
                  ? "is-active"
                  : ""
              }
              onClick={() => visit(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          {library.scanning && <span role="status">Scanning…</span>}
          {track && screen !== "nowPlaying" && (
            <button
              className="top-listening"
              onClick={() => visit("nowPlaying")}
            >
              <span
                className={`center-indicator ${playing ? "is-playing" : ""}`}
              >
                <i />
                <i />
                <i />
              </span>
              {track.title}
            </button>
          )}
          <label className="native-volume">
            Volume{" "}
            <input
              aria-label="Volume"
              type="range"
              min="0"
              max="100"
              value={volume}
              onChange={(e) =>
                void control({
                  type: "volume",
                  value: Number(e.target.value) / 100,
                })
              }
            />
            {volume}%
          </label>
          <button
            className="menu-button"
            aria-label="Environment menu"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            •••
          </button>
          {menu && (
            <div className="menu">
              {folder}
              <button
                onClick={() => {
                  setForming(false)
                  visit("intro")
                }}
              >
                Replay opening
              </button>
            </div>
          )}
        </div>
      </header>
      {empty && (
        <section className="native-empty" aria-live="polite">
          <h1>
            {busy
              ? "Opening your library…"
              : library.generation
                ? "No playable tracks found"
                : "Your universe begins."}
          </h1>
          <p>Choose a folder of local music to explore.</p>
          {folder}
        </section>
      )}
      {track && (screen === "universe" || (intro && forming)) && (
        <Universe
          status={state.status}
          key={library.generation}
          track={track}
          tracks={orbit}
          total={library.count}
          playing={playing}
          onPlay={select}
          onOpen={open}
          onQuery={setQuery}
        />
      )}
      {track && screen === "library" && (
        <section className="analysis-view native-library">
          <div className="view-heading">
            <span className="tiny-label">{library.count} LOCAL TRACKS</span>
            <h1>Library</h1>
          </div>
          <div className="native-tools">
            {folder}
            <input
              type="search"
              aria-label="Search library"
              maxLength={200}
              placeholder="A song, an album, an artist"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {!page.songs.length && (
            <p role="status">No tracks match this search.</p>
          )}
          {page.songs.map((t) => (
            <button
              key={t.id}
              className="native-row"
              aria-current={t.native!.index === state.index}
              title={`${t.title} · ${t.artist} · ${t.album}`}
              onClick={() => open(t)}
            >
              <span>{t.title}</span>
              <span>{t.artist}</span>
              <span>{t.album}</span>
              <span>{t.format.codec}</span>
              <time>{t.duration ? formatTime(t.duration) : "—"}</time>
            </button>
          ))}
          <div className="native-tools">
            {!!offsets.length && (
              <button
                className="player-link"
                onClick={() => {
                  setOffsets(offsets.slice(0, -1))
                  void list(offsets[offsets.length - 2] ?? 0, query)
                }}
              >
                Previous page
              </button>
            )}
            {page.more && (
              <button
                className="player-link"
                onClick={() => {
                  setOffsets([...offsets, page.next])
                  void list(page.next, query)
                }}
              >
                Next page
              </button>
            )}
          </div>
        </section>
      )}
      {current && screen === "nowPlaying" && (
        <NowPlaying
          track={current}
          playing={playing}
          elapsed={state.elapsed}
          output={{
            engine: "native",
            device: null,
            sampleRate: state.rate,
            mode: null,
            bitPerfect: null,
            dsp: [],
            volume: state.volume,
          }}
          canSeek={active}
          canPrev={canPrev}
          canNext={canNext}
          onToggle={toggle}
          onSeek={seek}
          onBack={() => visit("universe")}
          onPrev={() => void control({ type: "previous" })}
          onNext={() =>
            void control(
              state.index === null
                ? { type: "play", index: 1 }
                : { type: "next" },
            )
          }
        />
      )}
      {track && (screen === "dna" || screen === "analysis") && (
        <section className="analysis-view">
          <div className="view-heading">
            <span className="tiny-label">
              LOCAL HISTORY · RETAINED PLAY STARTS
            </span>
            <h1>{screen === "dna" ? "Listening DNA" : "Analysis"}</h1>
          </div>
          <dl className="readout">
            {" "}
            {[
              ["Play starts", state.starts],
              ["Tracks", state.unique],
              ["Artist labels", state.artists],
              ["Repeat starts", state.repeats],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p>Saved history can use folder names when artist tags are missing.</p>
          {screen === "dna" ? (
            <>
              <Ranking label="Top artist labels" rows={history.artists} />
              <Ranking label="Genre tags" rows={history.genres} />
            </>
          ) : (
            <Ranking label="Most played tracks" rows={history.tracks} />
          )}
        </section>
      )}
      <CenterSymbol
        visible={intro || screen === "universe" || empty}
        interactive={screen === "universe" && !!track}
        playing={playing}
        onOpen={() => visit("nowPlaying")}
      />
      {intro && (
        <Opening
          onArrive={() => setForming(true)}
          onDone={() => {
            setArrived(true)
            setScreen("universe")
          }}
        />
      )}
      {error && (
        <div role="alert" className="native-error">
          {error}
          <button onClick={() => setError("")}>Dismiss</button>
        </div>
      )}
    </main>
  )
}
