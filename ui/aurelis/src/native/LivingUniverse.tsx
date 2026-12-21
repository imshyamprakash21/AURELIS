import {planeSize} from "./depth"
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react"
import { approach } from "../Universe"
import type { Track } from "../aurelis/library"
import type { Sky, Thumbnail, usePlayer } from "./bridge"
import { mountField, type Field } from "./field"
import {
  MAX_BODIES,
  PAGE_SIZE,
  type Scene,
  type Scope,
  type ObjectInfo,
} from "./gravity"
import { camera, Orbits, steer, wheelMode, sizeOf } from "./orbits"
import "./living.css"

type Props = {
  initialQuery?:string
  locate?:Scope
  covered: boolean
  sky: Sky | null
  track: Track
  status: string
  total: number
  covers: Map<number, Thumbnail | null>
  control: ReturnType<typeof usePlayer>["control"]
  onOpen: () => void
}
const empty: Scene = { bodies: [], results: [], total: 0, page: 0 }
let serial = 0

function Surface({ b, image }: { b: ObjectInfo; image?: string }) {
  if (b.kind === "artist")
    return (
      <span className="artist-cluster">
        <i />
        <i />
        <i />
        <i />
      </span>
    )
  if (b.kind === "genre")
    return (
      <span className="genre-mist">
        <i />
        <i />
        <i />
      </span>
    )
  return (
    <>
      <span className="planet-surface">
        <span className="cover cover-native">
          {image ? <img src={image} alt="" /> : <i className="bare-world">{Array.from(b.name.trim())[0]}</i>}
        </span>
        <span className="planet-sweep" />
      </span>
      <span className="planet-shade" />
      {b.kind === "album" && <span className="planet-ring" />}
    </>
  )
}

// Position and FFT ticks have no React work in the field.
export default memo(function LivingUniverse({
  covered,
  initialQuery="",locate,
  sky,
  track,
  status,
  total,
  covers,
  control,
  onOpen,
}: Props) {
  const current = track.native!.index
  const input = useRef<HTMLInputElement>(null),
    field = useRef<HTMLDivElement>(null)
  const [live] = useState<Field>(() => ({
    model: new Orbits(),
    current,
    focus: "",
    hover: "",
    search: false,
  }))
  const tip=useRef<HTMLDivElement>(null)
  const [plane,setPlane]=useState(0)
  const [budget,setBudget]=useState(()=>planeSize(innerWidth,innerHeight))
  useEffect(()=>{
    const resize=()=>{
      const size = planeSize(innerWidth, innerHeight)
      setBudget(size)
      setPlane(previous => Math.min(previous, Math.max(0, Math.ceil(total/size)-1)))
    }
    window.addEventListener("resize",resize)
    return ()=>window.removeEventListener("resize",resize)
  },[total])
  const [query, setQuery] = useState(initialQuery),
    [scope, setScope] = useState<Scope | null>(locate??null)
  const [page, setPage] = useState(0),
    [explore, setExplore] = useState(0)
  const [focus, setFocus] = useState(""),
    [scene, setScene] = useState<Scene>(empty)
  const [pending, setPending] = useState(true)
  const [retired, setRetired] = useState<ObjectInfo[]>([])
  const prior = useRef<Scene>(empty)
  const search = !!query.trim() || !!scope
  const selected = scene.bodies.find((b) => b.key === focus)
  const drag = useRef<null | {
    x: number
    y: number
    distance: number
  }>(null)
  const clickedDrag = useRef(false)

  const play = (b: ObjectInfo) => {
    if (b.kind === "track") void control({ type: "play", index: b.index })
  }
  const clear = () => {
    setQuery("")
    setPage(0)
    setFocus("")
    setScope(null)
  }
  const browse = (s: Scope) => {
    clear()
    setScope(s)
  }
  const rotate = (dx: number) => steer(live.model.goal, dx, 0, "rotate")
  const zoom = (dy: number) => steer(live.model.goal, 0, dy, "zoom")
  useLayoutEffect(() => {
    if (!sky) return
    let revision = 0
    const request = () => {
      revision = ++serial
      setPending(true)
      sky.worker.postMessage({
        kind: "view",
        revision,
        request: { query, scope, page, explore, current, layer:{start:plane*budget,size:budget} },
      })
    }
    const receive = ({ data }: MessageEvent) => {
      if (data.kind === "changed") request()
      if (data.kind !== "scene" || data.revision !== revision) return
      const next: Scene = data.scene
      live.search = search
      setPending(false)
      setScene(next)
      setFocus((key) => scope?.kind==="track" && next.results[0] ? next.results[0].key : (next.bodies.some((b) => b.key === key) ? key : ""))
    }
    sky.worker.addEventListener("message", receive)
    request()
    return () => sky.worker.removeEventListener("message", receive)
  }, [sky, query, page, scope, explore, current, live, search, plane,budget])

  // The native thumbnail owner accepts 24 indices and replaces its queue on
  // every request. Drain each batch before asking for the next. Re-evaluate
  // only when a batch completes, the scene changes, or a request stalls.
  const batch=useRef<number[]>([])
  useEffect(()=>{batch.current=[]},[scene,current,covered])
  useEffect(()=>{
    if(covered||!sky||!scene.bodies.length)return
    const fetch=()=>{
      const indices=scene.bodies.filter(b=>b.kind==="track"&&b.index!==current&&!covers.has(b.index))
        .slice(0,24).map(b=>b.index)
      batch.current=indices
      if(indices.length)void control({type:"covers",indices})
    }
    if(batch.current.every(i=>covers.has(i)))fetch()
    if(!batch.current.length)return
    const retry=window.setTimeout(fetch,3500)
    return ()=>clearTimeout(retry)
  },[scene,current,covered,sky,covers,control])

  useLayoutEffect(() => {
    if (covered) return
    return mountField(field.current!, live)
  }, [live, sky, covered])

  useLayoutEffect(() => {
    const keys = new Set(scene.bodies.map((b) => b.key))
    if (!keys.has(live.hover)) live.hover = ""
    approach.retain(keys)
    live.model.sync(scene.bodies, live.search)
    const outgoing = prior.current.bodies.filter((b) => !keys.has(b.key))
    prior.current = scene
    setRetired((old) =>
      [...outgoing, ...old.filter((b) => !keys.has(b.key))].slice(
        0,
        MAX_BODIES,
      ),
    )
    const t = window.setTimeout(() => setRetired([]), 450)
    return () => clearTimeout(t)
  }, [scene, live])

  live.current = current
  live.focus = selected?.key || ""

  useEffect(() => {
    const fieldEl = field.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1
      const dx = e.deltaX * unit,
        dy = e.deltaY * unit
      const mode = wheelMode(dx, dy, e.ctrlKey)
      if (mode === "zoom") zoom(Math.max(-180, Math.min(180, dy * (e.ctrlKey ? 3 : 1))))
      else rotate(Math.max(-160, Math.min(160, dx)))
    }
    let scale = 1
    const pinch = (e: Event) => {
      e.preventDefault()
      const next = (e as Event & { scale: number }).scale
      if (e.type === "gesturechange" && next > 0)
        zoom(Math.log(scale / next) * 400)
      scale = next || 1
    }
    fieldEl.addEventListener("wheel", wheel, { passive: false })
    fieldEl.addEventListener("gesturestart", pinch)
    fieldEl.addEventListener("gesturechange", pinch)
    return () => {
      fieldEl.removeEventListener("wheel", wheel)
      fieldEl.removeEventListener("gesturestart", pinch)
      fieldEl.removeEventListener("gesturechange", pinch)
    }
  }, [live])

  const cycle = (step: number) => {
    const items = search ? scene.results : scene.bodies
    if (!items.length || pending) return
    const at = items.findIndex((b) => b.key === focus)
    if (document.activeElement !== input.current)
      field.current?.focus({ preventScroll: true })
    setFocus(
      items[
        at < 0
          ? step > 0
            ? 0
            : items.length - 1
          : (at + step + items.length) % items.length
      ].key,
    )
  }
  useLayoutEffect(() => {
    const list = input.current?.parentElement?.querySelector(".sky-list")
    if (!list) return
    const row = list.querySelector(".selected")
    if (row) row.scrollIntoView({ block: "nearest" })
    else list.scrollTop = 0
  }, [scene.page, focus, query])
  useEffect(() => {
    if (covered) return
    const key = (e: KeyboardEvent) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.defaultPrevented ||
        document.querySelector("#environment-menu, dialog[open]") ||
        e.isComposing
      )
        return
      const typing = e.target instanceof HTMLInputElement
      if (e.key === "/" && !typing) {
        e.preventDefault()
        input.current?.focus()
        return
      }
      if (e.key === "Escape") {
        e.preventDefault()
        if (focus) setFocus("")
        else if (search) clear()
        else input.current?.blur()
        return
      }
      if (typing && e.target !== input.current) return
      if (search && !pending && (e.key === "PageDown" || e.key === "PageUp")) {
        e.preventDefault()
        const next = scene.page + (e.key === "PageDown" ? 1 : -1)
        if (next >= 0 && next * PAGE_SIZE < scene.total) {
          setPage(next)
          setFocus("")
        }
        return
      }
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        (!typing && (e.key === "ArrowRight" || e.key === "ArrowLeft"))
      ) {
        e.preventDefault()
        cycle(e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1)
      } else if (typing && e.key === "Enter" && !pending) {
        e.preventDefault()
        if (selected && selected.kind === "track") play(selected)
        else if (scene.results[0]) setFocus(scene.results[0].key)
      } else if (
        !typing &&
        !pending &&
        e.target === field.current &&
        e.key === "Enter" &&
        selected
      ) {
        e.preventDefault()
        if (selected.kind === "track") play(selected)
        else browse(selected)
      } else if (!typing && (e.key === "+" || e.key === "=" || e.key === "-")) {
        e.preventDefault()
        zoom(e.key === "-" ? 65 : -65)
      }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  })

  const fullLibrary = scene.bodies.length > 24
  const planet = (b: ObjectInfo, i: number) => {
    const retiring = i >= scene.bodies.length
    const isCurrent = current === b.index && b.kind === "track"
    const art = covers.get(b.index)
    const image = isCurrent ? track.native?.image || art?.src : art?.src
    const color = isCurrent
      ? track.color
      : art?.color || "hsl(" + Math.round(b.seed * 360) + " 35% 76%)"
    const style = {
      "--size": (fullLibrary?44:sizeOf(b)) + "px",
      "--planet-hue": Math.round(b.seed*360),
      "--i": i,
      "--object-color": color,
      "--deep": art?.deep || "#221e27",
    } as CSSProperties
    return (
      <button
        key={b.key}
        data-planet={b.key}
        data-recording={b.kind==="track"?b.index:undefined}
        title={fullLibrary ? undefined : b.name+" · "+b.subtitle}
        style={style}
        inert={retiring}
        aria-label={b.kind + " " + b.name + ", " + b.subtitle}
        aria-pressed={b.key === focus}
        aria-current={isCurrent || undefined}
        className={[
          "planet",
          "planet-" + b.kind,
          b.featured && b.kind==="track" && !search ? "is-featured" : "",
          retiring ? "is-retired" : "",
          b.key === focus ? "is-focused" : "",
          isCurrent ? "is-current" : "",
        ].join(" ")}
        onClick={(e) => {
          e.stopPropagation()
          if (!clickedDrag.current || e.detail === 0) setFocus(b.key)
        }}
        onDoubleClick={() => {
          if (!pending && !clickedDrag.current && b.kind === "track") play(b)
        }}
        onPointerEnter={(e) => {
          if (!drag.current) {
            const tipEl=tip.current
            if(tipEl && fullLibrary){
              const r=e.currentTarget.getBoundingClientRect()
              tipEl.textContent=b.name+" · "+b.subtitle
              tipEl.hidden=false
              tipEl.style.left=Math.max(10,Math.min(innerWidth-285,r.left+r.width/2-78))+"px"
              tipEl.style.top=Math.max(70,r.top-50)+"px"
            }
            live.hover = b.key
            approach.pointerAt(e)
            approach.setHover(b.key, e.currentTarget)
          }
        }}
        onPointerMove={approach.pointerAt}
        onPointerLeave={() => {
          if(tip.current)tip.current.hidden=true
          if (live.hover === b.key) live.hover = ""
          approach.unHover(b.key)
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) setFocus(b.key)
        }}
      >
        {fullLibrary && b.kind === "track" ? (
          <span className="planet-body recording-surface" aria-hidden="true">
            {image ? <img src={image} draggable={false} alt="" /> :
              <i className="bare-world">{Array.from(b.name.trim())[0]}</i>}
          </span>
        ) : (
          <>
            <span className="planet-aura" />
            <span className="planet-body" aria-hidden="true">
              <Surface b={b} image={image} />
            </span>
          </>
        )}
      </button>
    )
  }
  return (
    <section style={covered ? {display:"none"} : undefined} inert={covered} className="universe living" aria-label="AURELIS music universe">
      <div className="field-intro">
        <span className="tiny-label">
          {status === "playing"
            ? "NOW PLAYING"
            : status === "paused"
              ? "PAUSED"
              : "IN YOUR ORBIT"}
        </span>
        <p title={track.title}>{track.title}</p>
        <small>{track.artist}</small>
      </div>
      <div className="orbit-search" role="search">
        <label className="tiny-label" htmlFor="orbit-search-input">
          SEARCH YOUR UNIVERSE <kbd>/</kbd>
        </label>
        <input
          ref={input}
          id="orbit-search-input"
          maxLength={200}
          value={query}
          aria-controls="sky-results"
          aria-describedby="sky-tips"
          placeholder="A song, an album, an artist"
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value)
            setScope(null)
            setPage(0)
            setFocus("")
          }}
        />
        {search && (
          <button
            className="sky-clear"
            onClick={clear}
            aria-label="Clear search"
          >
            ×
          </button>
        )}
        <span id="sky-tips" hidden>
          Up and down select a song. Enter plays the selection. Page Up and Page
          Down change results. Escape releases focus or clears search.
        </span>
        <div id="sky-results" aria-busy={pending}>
          {search && (
            <>
              <p role="status">
                {scope?.name || "Results"} ·{" "}
                {pending
                  ? "Searching…"
                  : scene.total +
                    (scene.total === 1 ? " recording" : " recordings")}
              </p>
              {!pending && !scene.total && (
                <p>No local matches. Try fewer letters.</p>
              )}
              <div className="sky-list" inert={pending}>
                {scene.results.map((b) => (
                  <div
                    className={focus === b.key ? "selected" : ""}
                    key={b.key}
                  >
                    <button
                      onClick={() => setFocus(b.key)}
                      onDoubleClick={() => play(b)}
                    >
                      <strong>{b.name}</strong>
                      <small>{b.subtitle}</small>
                    </button>
                    <button
                      aria-label={"Play " + b.name}
                      onClick={() => play(b)}
                    >
                      ▷
                    </button>
                  </div>
                ))}
              </div>
              {scene.total > PAGE_SIZE && (
                <div className="sky-pages">
                  <button
                    disabled={pending || !scene.page}
                    onClick={() => {
                      setFocus("")
                      setPage(scene.page - 1)
                    }}
                  >
                    Previous
                  </button>
                  <span>
                    {scene.page + 1} / {Math.ceil(scene.total / PAGE_SIZE)}
                  </span>
                  <button
                    disabled={
                      pending || (scene.page + 1) * PAGE_SIZE >= scene.total
                    }
                    onClick={() => {
                      setFocus("")
                      setPage(scene.page + 1)
                    }}
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      <div
        className={fullLibrary?"orbit-field whole-library":"orbit-field"}
        tabIndex={0}
        data-loaded={scene.bodies.filter(b =>
          b.kind === "track" && (covers.has(b.index) || b.index === current)
        ).length}
        ref={field}
        aria-label="Arrow keys select. Plus and minus zoom. Enter plays or explores. Escape releases focus."
        onPointerDown={(e) => {
          if (e.button !== 0) return
          if(tip.current)tip.current.hidden=true
          clickedDrag.current = false
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            distance: 0,
          }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const dx = e.clientX - d.x,
            dy = e.clientY - d.y
          d.x = e.clientX
          d.y = e.clientY
          d.distance += Math.hypot(dx, dy)
          if (d.distance <= 5) return
          clickedDrag.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          rotate(dx)
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onPointerLeave={() => {
          if(tip.current)tip.current.hidden=true
          drag.current = null
        }}
        onClick={(e) => {
          if(tip.current)tip.current.hidden=true
          if (clickedDrag.current) return
          setFocus("")
        }}
      >
        <div ref={tip} className="orbit-tip" hidden/>
        <canvas className="star-field" aria-hidden="true" />
        <canvas className="sky-dust" aria-hidden="true" />
        <div className="orbit-haze" />
        <div className="orbit-atmosphere" />
        <div className="orbit-core">
          <span className="center-glow" />
        </div>
        {[...scene.bodies, ...retired].map(planet)}
        {scene.bodies.filter(b => !fullLibrary || b.index === current || b.key === focus).map((b) => (
          <span
            key={"caption:" + b.key}
            data-caption={b.key}
            className="sky-caption"
            aria-hidden="true"
          >
            <strong>{b.name}</strong>
            <small>
              {b.kind === "track"
                ? b.subtitle
                : b.kind === "genre"
                  ? "Genre"
                  : b.kind}
            </small>
          </span>
        ))}
      </div>
      {selected ? (
        <aside className="emergence" aria-live="polite">
          <div className="emergence-copy">
            <span className="tiny-label">
              {selected.kind.toUpperCase()} · {selected.subtitle}
            </span>
            <h2 title={selected.name}>{selected.name}</h2>
            <p className="emergence-relation">{selected.reason}</p>
            <div className="emergence-actions">
              {selected.kind === "track" ? (
                <>
                  <button onClick={() => play(selected)}>▷ Play</button>
                  <button
                    onClick={() => {
                      if (current !== selected.index || status === "stopped")
                        play(selected)
                      onOpen()
                    }}
                  >
                    Open Now Playing ↗
                  </button>
                </>
              ) : (
                <button onClick={() => browse(selected)}>
                  Browse recordings →
                </button>
              )}
              <button
                className="emergence-release"
                onClick={() => setFocus("")}
              >
                Release · Esc
              </button>
            </div>
          </div>
        </aside>
      ) : (
        <div className="sky-legend">
          <span>
            {sky
              ? total.toLocaleString() + " local recordings"
              : "Mapping your library…"}
          </span>
          <small>
            Drag to rotate · Select a planet · Double-click to play
          </small>
        </div>
      )}
      <div className="sky-camera" role="group" aria-label="Universe navigation">
        <button
          onClick={() => {
            clear()
            setExplore((n) => n + 1)
            live.model.goal.angle += Math.PI / 3
          }}
          disabled={!sky}
        >
          Explore more ↗
        </button>
        {total>budget && <button className="depth-switch" title="Show next orbital layer" onClick={()=>setPlane((plane+1)%Math.ceil(total/budget))}>Layer {plane+1} / {Math.ceil(total/budget)}</button>}
        <button aria-label="Zoom out" onClick={() => zoom(75)}>
          −
        </button>
        <button
          aria-label="Reset camera"
          onClick={() => {
            live.model.goal = camera()
          }}
        >
          Reset
        </button>
        <button aria-label="Zoom in" onClick={() => zoom(-75)}>
          +
        </button>
      </div>
    </section>
  )
})
