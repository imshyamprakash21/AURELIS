import {
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
  useLayoutEffect,
  useDeferredValue,
} from "react"
import { entries, views, type View, type Entry } from "./atlasRows"
import type { Recording } from "./gravity"
import type { Action, Thumbnail } from "./bridge"
import type { Panel } from "./LibraryPanel"

type Props = {
  rows: Recording[]
  covers: Map<number, Thumbnail | null>
  active: number | null
  control: (a: Action) => void
  locate: (e: Entry) => void
  play: (i: number) => void
  manage: (p: Panel) => void
}
const pitch = 66
const alphabet = (e: Entry) =>
  e.name.trim().charAt(0).toLocaleUpperCase() || "#"
export default memo(function Atlas({
  rows,
  covers,
  active,
  control,
  play,
  locate,
  manage,
}: Props) {
  const [view, setView] = useState<View>("All Recordings")
  const [sort, setSort] = useState("A–Z"),
    [filter, setFilter] = useState("")
  const query = useDeferredValue(filter)
  const [group, setGroup] = useState<Entry>()
  const [start, setStart] = useState(0),
    [size, setSize] = useState(12)
  const list = useRef<HTMLDivElement>(null)
  const items = useMemo(
    () => entries(rows, view, group?.group, query, sort),
    [rows, view, group, query, sort],
  )
  const recent = view === "Recently Added"
  const letters = useMemo(() => {
    const jumps = new Map<string, number>()
    if (!recent && (sort === "A–Z" || sort === "Z–A"))
      items.forEach((e, i) => {
        const l = alphabet(e)
        if (!jumps.has(l)) jumps.set(l, i)
      })
    return Array.from(jumps)
  }, [items, recent, sort])
  useLayoutEffect(() => {
    const el = list.current!
    const watch = new ResizeObserver(() =>
      setSize(Math.ceil(el.clientHeight / pitch)),
    )
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  useLayoutEffect(() => {
    list.current!.scrollTop = 0
    setStart(0)
  }, [items])
  const first = Math.max(0, start - 4)
  const visible = useMemo(
    () => items.slice(first, start + size + 4),
    [items, start, first, size],
  )
  const ids = visible
    .filter((e) => !covers.has(e.index))
    .slice(0, 24)
    .map((e) => e.index)
  const pending = ids.join()
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(
      () =>
        control({ type: "covers", indices: pending.split(",").map(Number) }),
      95,
    )
    return () => clearTimeout(timer)
  }, [pending, control])
  const switchTo = (v: View, g?: Entry) => {
    setGroup(g)
    setView(v)
    setSort("A–Z")
    setFilter("")
  }
  const handle = (section: Panel["section"], e: Entry) =>
    manage({ section, song: { index: e.index, title: e.name } })
  return (
    <section className="studio atlas" aria-label="Star Atlas">
      <div className="atlas-inner">
        <header>
          <div>
            <small>
              Library　/　{rows.length.toLocaleString()} local recordings
            </small>
            <h1>Star Atlas</h1>
          </div>
          <input
            type="search"
            placeholder="Filter titles, artists, albums or genres"
            aria-label="Search library"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {!recent && (
            <select
              value={sort}
              aria-label="Sort library"
              onChange={(e) => setSort(e.target.value)}
            >
              <option>A–Z</option>
              <option>Z–A</option>
              <option>
                {group || view === "All Recordings" ? "Artist" : "Most tracks"}
              </option>
            </select>
          )}
        </header>
        <nav aria-label="Library views">
          {views.map((v) => (
            <button
              key={v}
              aria-pressed={view === v}
              onClick={() => switchTo(v)}
            >
              {v}
            </button>
          ))}
          <button onClick={() => manage({ section: "playlists" })}>
            Playlists
          </button>
          <button onClick={() => manage({ section: "queue" })}>
            Play queue
          </button>
        </nav>
        <div className="atlas-band">
          {group && (
            <button onClick={() => switchTo(view)}>
              ‹ {view}　/　{group.name}　
            </button>
          )}
          {items.length.toLocaleString()}{" "}
          {group || recent || view === "All Recordings"
            ? items.length === 1
              ? "recording"
              : "recordings"
            : view.toLowerCase()}
          {recent && " · Newest index IDs first · Historical dates unavailable"}
          <aside>
            {letters.map(([l, i]) => (
              <button
                key={l}
                onClick={() => {
                  list.current!.scrollTop = i * pitch
                  list.current!.focus()
                }}
              >
                {l}
              </button>
            ))}
          </aside>
        </div>
        <div
          className="atlas-list"
          tabIndex={0}
          ref={list}
          role="list"
          aria-label={view}
          onScroll={(e) =>
            setStart(Math.floor(e.currentTarget.scrollTop / pitch))
          }
        >
          {!items.length && <p>No matches. Try another artist or title.</p>}
          <div style={{ height: items.length * pitch, position: "relative" }}>
            {visible.map((e, k) => {
              const cover = covers.get(e.index)
              return (
                <div
                  data-index={e.index}
                  className="atlas-row"
                  role="listitem"
                  aria-setsize={items.length}
                  aria-posinset={first + k + 1}
                  aria-current={!e.group && e.index === active}
                  key={e.group ?? e.index}
                  style={{ top: (first + k) * pitch, height: pitch }}
                >
                  <button
                    className="atlas-credit"
                    title={e.name}
                    onClick={() =>
                      e.group ? switchTo(view, e) : play(e.index)
                    }
                  >
                    {cover ? (
                      <img src={cover.src} alt="" />
                    ) : (
                      <i aria-hidden="true">{alphabet(e)}</i>
                    )}
                    <span>
                      <b>{e.name}</b>
                      {e.detail && <em>{e.detail}</em>}
                    </span>
                  </button>
                  {e.group ? (
                    <button onClick={() => switchTo(view, e)}>
                      {e.count} {e.count === 1 ? "track" : "tracks"}　›
                    </button>
                  ) : (
                    <>
                      <button onClick={() => handle("queue", e)}>Queue</button>
                      <button onClick={() => handle("playlists", e)}>
                        Playlist
                      </button>
                      <button onClick={() => locate(e)}>
                        Locate in Universe ↗
                      </button>
                      <button
                        aria-label={"Play " + e.name}
                        onClick={() => play(e.index)}
                      >
                        ▶
                      </button>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
})
