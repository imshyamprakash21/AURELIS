import { useMemo, useState, useRef, useEffect } from "react"
import type { Action, Privacy } from "./bridge"
import { portrait, timeLabel, type Group, type Listen } from "./portrait"
import Fingerprint, { inks } from "./Fingerprint"

type Props = {
  privacy: Privacy | null
  history: Listen[] | null
  liveMs: number | null
  control: (a: Action) => void
  play: (index: number) => void
  explore: (name: string) => void
}
const date = (at: number) =>
  new Date(at * 1000).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
const clock = (at: number) =>
  new Date(at * 1000).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
const plural = (n: number, label: string) =>
  n + " " + label + (n === 1 ? "" : "s")
const outcome = {
  open: "In progress",
  completed: "Reached end",
  skipped: "Skipped",
  stopped: "Stopped",
  interrupted: "Interrupted",
  disabled: "Collection off",
}
type Filter = { all?: boolean; name: string; test: (r: Listen) => boolean }

function Review({
  title,
  rows,
  privacy,
  control,
  play,
  explore,
  close,
  all,
  liveMs,
}: Props & {
  title: string
  rows: Listen[]
  close: () => void
  all: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [page, move] = useState(0),
    [confirm, ask] = useState(false)
  const [query, search] = useState("")
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  const hits = rows.filter((r) =>
    (r.title + " " + r.artist + " " + r.album + " " + (r.genre ?? ""))
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  )
  const offset =
    Math.min(page, Math.max(0, Math.floor((hits.length - 1) / 20))) * 20
  return (
    <dialog
      className="journal"
      ref={ref}
      onCancel={close}
      aria-label={title}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button className="link6" onClick={close}>
            Close ×
          </button>
        </header>
        {all && privacy && (
          <>
            <div className="settings6">
              <div>
                <b>Collect listening history</b>
                <p>
                  On this device, for this folder. Turning it off keeps saved
                  sessions. Turning it on begins with the next track.
                </p>
              </div>
              <button
                role="switch"
                aria-checked={privacy.enabled}
                aria-label="Collect listening history"
                disabled={privacy.saving || (privacy.fault && !privacy.enabled)}
                onClick={() =>
                  control({ type: "collect", enabled: !privacy.enabled })
                }
              >
                {privacy.enabled ? "On" : "Off"}
              </button>
            </div>
            {confirm ? (
              <div className="confirm6" role="alert">
                <b>Clear all listening history for this folder?</b>
                <p>
                  This clears all retained sessions, including the original
                  history file in the music folder, and resets your Listening
                  DNA. Music and playlists stay intact. You can’t undo this.
                </p>
                <button className="pill6" autoFocus onClick={() => ask(false)}>
                  Keep history
                </button>
                <button
                  className="link6"
                  disabled={privacy.saving}
                  onClick={() => {
                    control({ type: "clearHistory", confirmed: true })
                    ask(false)
                    search("")
                    move(0)
                  }}
                >
                  Yes, clear all history
                </button>
              </div>
            ) : (
              <div className="line6">
                <span>
                  {privacy.saving
                    ? "Saving locally…"
                    : "Up to 4,096 sessions · local time"}
                </span>
                <button
                  className="link6"
                  disabled={privacy.saving || (!rows.length && !privacy.fault)}
                  onClick={() => ask(true)}
                >
                  Clear history…
                </button>
              </div>
            )}
            {privacy.fault && (
              <p role="alert">
                History storage failed. Changes may be unsaved. Check folder
                access and reopen the library.
              </p>
            )}
          </>
        )}
        <div className="line6">
          <input
            type="search"
            placeholder="Find a track, artist, album or genre"
            aria-label="Search history"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              move(0)
            }}
          />
          <span>{plural(hits.length, "start")}</span>
        </div>
        {hits.slice(offset, offset + 20).map((r, i) => (
          <article className="listen6" key={i}>
            <div>
              <b>{r.title}</b>
              <p>
                {[r.artist, r.album, r.genre].filter(Boolean).join(" · ") ||
                  "No tags"}
              </p>
            </div>
            <div>
              {date(r.at)}
              <p>{clock(r.at)}</p>
            </div>
            <div>
              {r.session
                ? timeLabel(
                    r.session.outcome === "open"
                      ? (liveMs ?? r.session.ms)
                      : r.session.ms,
                  )
                : "Time unknown"}
              <p>{r.session ? outcome[r.session.outcome] : "Legacy start"}</p>
            </div>
            {r.index !== null ? (
              <div>
                <button className="link6" onClick={() => play(r.index!)}>
                  Play
                </button>
                <button className="link6" onClick={() => explore(r.title)}>
                  Universe ↗
                </button>
              </div>
            ) : (
              <span>Outside library</span>
            )}
          </article>
        ))}
        {!hits.length && <p>No sessions to show.</p>}
        {hits.length > 20 && (
          <div className="line6">
            <button disabled={!offset} onClick={() => move(offset / 20 - 1)}>
              ← Previous
            </button>
            <span>
              {offset + 1}–{Math.min(offset + 20, hits.length)}
            </span>
            <button
              disabled={offset + 20 >= hits.length}
              onClick={() => move(offset / 20 + 1)}
            >
              Next →
            </button>
          </div>
        )}
      </div>
    </dialog>
  )
}

export default function Listening(props: Props) {
  const { privacy, history, liveMs } = props
  const [days, range] = useState(0),
    [hover, light] = useState(-1)
  const [review, open] = useState<Filter | null>(null)
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    setNow(Date.now() / 1000)
    const timer = setInterval(() => setNow(Date.now() / 1000), 60000)
    return () => clearInterval(timer)
  }, [history])
  const d = useMemo(
    () => portrait(history ?? [], days, now),
    [history, days, now],
  )
  const { rows, genres, artists, tracks, measured, months } = d
  const select = (g: Group) => {
    const id = (r:Listen) => [r.key,r.at,r.seq].join("-")
    const ids = new Set(g.rows.map(id))
    open({ name: g.name, test: (r) => ids.has(id(r)) })
  }
  const all = () =>
    open({ all: true, name: "History & privacy", test: () => true })
  const live = rows[0]?.session
  const ms =
    d.ms +
    (live?.outcome === "open" && liveMs !== null
      ? Math.max(0, liveMs - live.ms)
      : 0)
  const byTrack = (r: Listen) =>
    open({ name: r.title, test: (x) => x.key === r.key })
  const rhythm = [...d.periods].sort((a, b) => b.rows.length - a.rows.length)
  const leading =
    rhythm[0].rows.length > rhythm[1].rows.length ? rhythm[0] : null
  return (
    <section className="studio dna6">
      <div className="sheet6">
        <header className="heading6">
          <div>
            <small>
              Local history　/　
              {privacy?.enabled ? "Collection on" : "Collection off"}
            </small>
            <h1>Listening DNA</h1>
          </div>
          <div className="range6" aria-label="Time period">
            {[7, 30, 90, 365, 0].map((n) => (
              <button
                key={n}
                aria-pressed={days === n}
                onClick={() => range(n)}
              >
                {n === 0 ? "All retained" : n === 365 ? "1 year" : n + " days"}
              </button>
            ))}
          </div>
          <button className="pill6" onClick={all} disabled={!privacy}>
            History &amp; privacy
          </button>
        </header>
        {privacy?.fault && (
          <p role="alert">
            Local history is unavailable or changes are unsaved. Review history
            storage before closing.
          </p>
        )}
        {!history ? (
          <p>Reading local sessions…</p>
        ) : !rows.length ? (
          <div className="empty6">
            <small>{days ? "Selected period" : "Listening history"}</small>
            <h2>
              {days
                ? "No starts in this period"
                : privacy?.enabled
                  ? "Your first listen begins the pattern."
                  : "History collection is off."}
            </h2>
            <p>
              {days
                ? "Widen the time period to explore earlier sessions."
                : "Once a track plays with collection enabled, its session will appear here."}
            </p>
            <button className="pill6" onClick={days ? () => range(0) : all}>
              {days ? "Show all retained" : "Review history settings"}
            </button>
          </div>
        ) : (
          <>
            <div className="identity6">
              <div className="affinity6">
                <small>01　/　Artist affinity</small>
                <h2>{plural(artists.length, "artist")}</h2>
                <p>Ranked by starts in this period</p>
                {artists.slice(0, 5).map((g, i) => (
                  <button
                    className="group6"
                    key={g.name}
                    onClick={() => select(g)}
                  >
                    <em>0{i + 1}</em>
                    <span>{g.name}</span>
                    <b>{g.rows.length}</b>
                  </button>
                ))}
                {!artists.length && <p>Artist labels are missing.</p>}
                <p>
                  {d.diversity !== null
                    ? Math.round(d.diversity * 100) +
                      "% of labelled pairs have different artists."
                    : "Diversity needs two labelled starts."}
                </p>
              </div>
              <div className="engraving6">
                <Fingerprint
                  shape={d.shape}
                  genres={genres}
                  select={select}
                  highlight={hover} light={light}
                />
                <div className="caption6">
                  {genres[hover] ? <strong>{genres[hover].name}　·　{plural(genres[hover].rows.length, "start")}</strong> : <>{plural(tracks, "track")}　·　{plural(rows.length, "start")}
                  　·　{plural(rows.length - tracks, "repeat")}</>}
                </div>
              </div>
              <div className="affinity6">
                <small>02　/　Genre constellation</small>
                <h2>{plural(genres.length, "genre")}</h2>
                <p>Choose a star or tag to explore</p>
                {genres.slice(0, 5).map((g, i) => (
                  <button
                    className="group6" data-lit={hover === i}
                    key={g.name}
                    onClick={() => select(g)}
                    onMouseEnter={() => light(i)}
                    onMouseLeave={() => light(-1)}
                    onFocus={() => light(i)}
                    onBlur={() => light(-1)}
                  >
                    <i style={{ color: inks[i] }} />
                    <span>{g.name}</span>
                    <b>{g.rows.length}</b>
                  </button>
                ))}
                <p>
                  {plural(
                    genres.reduce((s, g) => s + g.rows.length, 0),
                    "start",
                  )}{" "}
                  with a genre tag
                </p>
              </div>
            </div>
            <div className="summary6">
              <div>
                <small>Listening time</small>
                <h2>{measured.length ? timeLabel(ms) : "Unknown"}</h2>
                <p>
                  {measured.length} of {rows.length} starts measured
                </p>
              </div>
              <div>
                <small>Reached end</small>
                <h2>{measured.length ? d.completed.length : "—"}</h2>
                <button
                  className="link6"
                  disabled={!d.completed.length}
                  onClick={() =>
                    select({ name: "Reached end", rows: d.completed })
                  }
                >
                  View sessions ↗
                </button>
              </div>
              <div>
                <small>Skipped</small>
                <h2>{measured.length ? d.skipped.length : "—"}</h2>
                <button
                  className="link6"
                  disabled={!d.skipped.length}
                  onClick={() => select({ name: "Skipped", rows: d.skipped })}
                >
                  View sessions ↗
                </button>
              </div>
              <div>
                <small>Listening rhythm　/　Local starts</small>
                <div className="hours6">
                  {d.periods.map((g) => (
                    <button
                      key={g.name}
                      disabled={!g.rows.length}
                      title={g.name}
                      onClick={() => select(g)}
                    >
                      <b>{g.rows.length}</b>
                      {g.name.split(" · ")[0]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {leading && rows.length >= 3 && (
              <p className="observation6">
                {leading.rows.length} of {rows.length} starts fell between{" "}
                {leading.name.split(" · ")[1].replace("–", ":00 and ")}:00 local
                time.
              </p>
            )}
            <div className="chronicle6">
              <section>
                <small>03　/　Evolution</small>
                <h3>By month</h3>
                {months.length < 2 && (
                  <p>Compare changes once a second month is recorded.</p>
                )}
                {months.slice(0, 12).map((g) => (
                  <button
                    className="story6"
                    key={g.name}
                    onClick={() => select(g)}
                  >
                    <b>
                      {g.name}　·　{plural(g.rows.length, "start")}
                    </b>
                    <span>Most starts　{g.lead ?? "No artist labels"}</span>
                  </button>
                ))}
              </section>
              <section>
                <small>04　/　Discovery timeline</small>
                <h3>First recorded here</h3>
                {!d.discoveries.length && (
                  <p>No first starts in this period.</p>
                )}
                {d.discoveries.slice(0, 5).map((r) => (
                  <button
                    className="story6"
                    key={r.key}
                    onClick={() => byTrack(r)}
                  >
                    <b>{r.title}</b>
                    <span>
                      {date(r.at)}　{r.artist}
                    </span>
                  </button>
                ))}
              </section>
              <section>
                <small>05　/　Milestones</small>
                <h3>The library unfolds</h3>
                {!d.milestones.length && (
                  <p>No new track milestones in this period.</p>
                )}
                {d.milestones.slice(0, 3).map((m) => (
                  <button
                    className="story6"
                    key={m.count}
                    onClick={() => byTrack(m.row)}
                  >
                    <b>
                      {m.count === 1
                        ? "First track"
                        : m.count + " distinct tracks"}
                    </b>
                    <span>
                      {date(m.at)}　{m.row.title}
                    </span>
                  </button>
                ))}
                <h3>Rediscover</h3>
                <p>
                  At least two retained starts and none in the last 30 days.
                  Uses all periods.
                </p>
                {d.forgotten.length ? d.forgotten.slice(0, 3).map((g) => (
                    <button
                      className="story6"
                      key={g.name}
                      onClick={() => byTrack(g.rows[0])}
                    >
                      <b>{g.rows[0].title}</b>
                      <span>
                        {plural(g.rows.length, "start")} · Last on{" "}
                        {date(g.rows[0].at)}
                      </span>
                    </button>
                  )) : <p>No matching tracks yet.</p>}
              </section>
            </div>
            <details>
              <summary>How your fingerprint is calculated</summary>
              <p>
                Artist and genre shares shape the curves. The four local
                six-hour periods, repeat share and artist diversity shape their
                spacing. Stars show up to five leading genre tags. Each session
                counts once, including short starts. Different spellings can
                split an artist. Legacy entries may use folder names.
              </p>
              <p>
                Time counts frames consumed at the output, including silent
                frames and muted playback. Reaching the end can follow a seek.
                Choosing another track early counts as a skip. Dates refer to
                the first audio observed in each session. Time filters use
                rolling days. Discoveries and milestones begin at the oldest
                retained start. The journal holds up to 4,096 starts.
              </p>
            </details>
          </>
        )}
        {review && (
          <Review
            {...props}
            title={review.name}
            all={!!review.all}
            rows={(history ?? []).filter(review.test).reverse()}
            close={() => open(null)}
          />
        )}
      </div>
    </section>
  )
}
