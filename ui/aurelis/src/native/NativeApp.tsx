import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { getCurrentWindow } from "@tauri-apps/api/window"
import LivingUniverse from "./LivingUniverse"
import NowPlaying from "../aurelis/NowPlaying"
import Opening from "../aurelis/Opening"
import CenterSymbol from "../aurelis/CenterSymbol"
import { AurelisMark } from "../aurelis/Logo"
import { environment, startEnvironment } from "../aurelis/audio"
import { formatTime, type Track } from "../aurelis/library"
import { usePlayer } from "./bridge"
import "./native.css"
import Listening from "./Listening"
import Laboratory from "./Laboratory"
import "./studio.css"
import LibraryPanel,{restoreType,type Panel} from "./LibraryPanel"
import "./refinement.css"
import "./founder.css"
import Atlas from "./Atlas"
import type {Scope} from "./gravity"
import type {Entry} from "./atlasRows"

const playerWindow=getCurrentWindow()

type Screen = "intro" | "universe" | "nowPlaying" | "library" | "dna" | "analysis"
const nav = [
  ["universe", "Universe"],
  ["library", "Library"],
  ["dna", "Listening DNA"],
  ["analysis", "Analysis"],
] as const

export default function NativeApp() {
  const [screen, setScreen] = useState<Screen>("intro")
  const [explore,setExplore]=useState("")
  const {
    collection,
    sky,
    covers,
    history,
    lab,
    privacy,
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
  } = usePlayer(screen==="dna")
  const [forming, setForming] = useState(false)
  const [arrived, setArrived] = useState(false)
  const [panel,setPanel]=useState<Panel|null>(null)
  function show(section:Panel["section"],song=track){
    setMenu(false)
    setError("")
    setPanel({section,song:song?.native?{index:song.native.index,title:song.title}:undefined})
  }
  useEffect(()=>setPanel(null),[library.generation])
  const [menu, setMenu] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const outside = (e: Event) => {
      if (e.target instanceof Node && !popover.current?.contains(e.target) &&
          !menuButton.current?.contains(e.target)) setMenu(false)
    }
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.preventDefault()
      e.stopPropagation()
      setMenu(false)
      menuButton.current?.focus()
    }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside, true)
    window.addEventListener("keydown", dismiss, true)
    return () => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside, true)
      window.removeEventListener("keydown", dismiss, true)
    }
  }, [menu])
  const [locate,setLocate]=useState<Scope>()
  const [offsets, setOffsets] = useState<number[]>([])
  const lastSwipe = useRef(0)
  const shell = useRef<HTMLElement>(null)
  const intro = screen === "intro"
  const busy = choosing || library.scanning
  const playing = state.status === "playing"
  const active = playing || state.status === "paused"
  const canPrev = (state.cursor ?? 0) > 0
  const canNext = (state.cursor ?? 0) + 1 < state.queueLength
  const volume = Math.round(state.volume * 100)
  const duration = state.duration ?? track?.duration ?? 0
  const current = useMemo(
    () =>
      track && duration !== track.duration ? { ...track, duration } : track,
    [track, duration],
  )
  const visit = useCallback((to: Screen) => {
    setMenu(false)
    setArrived(false)
    setScreen(to)
    setLocate(undefined)
    setExplore("")
    setQuery("")
    setOffsets([])
    if (!query && offsets.length) void list(0, "")
  }, [list, offsets.length, query, setQuery])
  const locateInSky=useCallback((e:Entry)=>{visit("universe");setLocate({kind:"track",index:e.index,name:e.name})},[visit])
  const playIndex=useCallback((index:number)=>{void control({type:"play",index});visit("nowPlaying")},[control,visit])
  const openPlaying = useCallback(() => visit("nowPlaying"), [visit])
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
    restoreType()
    startEnvironment(() => shell.current)
  }, [])
  // Let the last opening transition finish, then stop applying its stagger
  // to new planets as the user searches or explores.
  useEffect(() => {
    if (!arrived) return
    const timer = window.setTimeout(() => setArrived(false), 1200)
    return () => clearTimeout(timer)
  }, [arrived])
  useEffect(() => {
    if (track) environment.setTrack(track)
  }, [track])
  useEffect(() => {
    setOffsets([])
  }, [library.generation, query])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        panel || menu || intro ||
        e.defaultPrevented ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return
      const k = e.key.toLowerCase()
      // Handle Space on keydown even after a click leaves the play button focused.
      if (
        k === " " &&
        (!(e.target instanceof HTMLButtonElement) ||
          e.target.classList.contains("ctl-play"))
      ) {
        e.preventDefault()
        if (!e.repeat) toggle()
      } else if (screen === "universe" && (k.startsWith("arrow") || k === "escape")) {
        return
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
        panel || menu || !active ||
        screen === "universe" ||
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
        setArrived(false)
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
  const empty = !track && !intro && !(screen==="dna" && library.generation)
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
            ref={menuButton}
            aria-controls={menu ? "environment-menu" : undefined}
            className="menu-button"
            aria-label="Environment menu"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            •••
          </button>
          {menu && (
            <div ref={popover} className="menu" id="environment-menu">
              <button onClick={()=>show("settings")}>Settings</button>
              {library.generation>0 && <>
                <button onClick={()=>show("queue")}>Play queue</button>
                <button onClick={()=>show("playlists")}>Playlists</button>
              </>}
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
      {track && (screen === "universe" || screen === "nowPlaying" || (intro && forming)) && (
        <LivingUniverse
          covered={screen === "nowPlaying"}
          initialQuery={explore}
          locate={locate}
          status={state.status}
          key={library.generation}
          track={track}
          sky={sky}
          covers={covers}
          control={control}
          total={library.count}
          onOpen={openPlaying}
        />
      )}
      {track && screen==="library" && sky && <Atlas key={library.generation} rows={sky.rows} covers={covers} active={state.index}
        control={control} manage={setPanel} locate={locateInSky}
        play={playIndex}/>}
      {track && screen==="library" && !sky && !error && <section className="studio"><div className="sheet6">Mapping your library…</div></section>}
      {track && screen === "library" && !sky && !!error && (
        <section className="analysis-view native-library">
          <div className="view-heading">
            <span className="tiny-label">{library.count} LOCAL TRACKS</span>
            <h1>Library</h1>
          </div>
          <div className="native-tools">
            {folder}
            <button className="player-link" onClick={()=>show("queue")}>Play queue</button>
            <button className="player-link" onClick={()=>show("playlists")}>Playlists</button>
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
            <div className="song7" key={t.id}>
            <button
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
            <button aria-label={"Queue "+t.title} title="Add to queue" onClick={()=>show("queue",t)}>Queue</button>
            <button aria-label={"Collect "+t.title} title="Add to playlist" onClick={()=>show("playlists",t)}>Playlist</button>
            </div>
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
          importLyrics={text=>void control({type:"importLyrics",index:current.native!.index,text})}
          track={current}
          playing={playing}
          elapsed={state.elapsed}
          output={{
            engine: "native",
            device: state.device,
            channels: state.channels,
            sampleRate: state.rate,
            mode: null,
            bitPerfect: null,
            dsp: state.rate && current.format.sampleRate && state.rate !== current.format.sampleRate ? ["Resampling"] : [],
            volume: state.volume,
          }}
          canSeek={active}
          canPrev={canPrev}
          canNext={canNext}
          windowControl={playerWindow}
          onVolume={value => void control({ type: "volume", value })}
          onToggle={toggle}
          onSeek={seek}
          onBack={() => visit("universe")}
          onPrev={() => void control({ type: "previous" })}
          onNext={()=>void control({type:"next"})}
        />
      )}
      {!!library.generation && screen==="dna" && <Listening
        key={library.generation} history={history} privacy={privacy} liveMs={state.liveMs} control={control}
        play={playIndex}
        explore={name=>{visit("universe");setExplore(name)}}/>}
      {current && screen==="analysis" && <Laboratory key={current.id}
        track={current} state={state} control={control} result={lab} seek={active && duration?seek:undefined}/>}
      <CenterSymbol
        visible={(intro || screen === "universe" || empty) && !panel}
        interactive={screen === "universe" && !!track && !panel}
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
      {panel && <LibraryPanel panel={panel} close={()=>setPanel(null)} page={collection} control={control}
        state={state} busy={busy} count={library.count} loaded={!!library.generation}
        choose={()=>{setPanel(null);void choose()}} review={()=>{setPanel(null);visit("dna")}}
        privacy={privacy} error={error} dismiss={()=>setError("")}/>}
      {error && !panel && (
        <div role="alert" className="native-error">
          {error}
          <button onClick={() => setError("")}>Dismiss</button>
        </div>
      )}
    </main>
  )
}
