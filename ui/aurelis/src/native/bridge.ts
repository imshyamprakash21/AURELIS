import { Channel, invoke } from "@tauri-apps/api/core"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  extractPalette,
  nativeFrame,
  nativeRate,
  playback,
} from "../aurelis/audio"
import { PaletteCache, fallback, legiblePalette } from "../aurelis/immersion"
import type { Track } from "../aurelis/library"
import { timed, type NativeLine } from "../aurelis/lrc"
import type { Listen } from "./portrait"
import type { Recording, Start } from "./gravity"

export type Sky = { worker: Worker; rows:Recording[] }
export type Thumbnail = { src: string; color: string; deep: string }

type Song = {
  index: number
  title: string
  artist: string | null
  album: string | null
  genre: string | null
  file: string
  codec: string
  container: string | null
  averageKbps: number | null
  year: string | null
  depth: number | null
  rate: number | null
  channels: number | null
  duration: number | null
}

export type Shelf = "queue" | "playlists" | "tracks"
export type CollectionPage = {
  view:Shelf; revision:number; list:number|null; name:string|null; total:number; offset:number; editable:boolean
  rows:{name:string;detail:string;index:number|null}[]
}
export type Change = {op:"create"|"rename";name:string} | {op:"delete";confirmed:true}
  | {op:"jump"|"remove";at:number} | {op:"move";at:number;to:number}
  | {op:"enqueue"|"add";index:number} | {op:"clear"|"start"|"append"}
export type Transport = {
  cursor:number|null
  queueLength:number
  sharing:boolean
  autoAdvance:boolean
  liveMs: number | null
  revision: number
  channels: number | null
  device: string | null
  index: number | null
  status: "playing" | "paused" | "stopped" | "finished"
  elapsed: number
  duration: number | null
  rate: number | null
  volume: number
  starts: number
  artists: number
  unique: number
  repeats: number
}
export type Privacy = {revision:number;enabled:boolean;saving:boolean;fault:boolean}
export type Measurement = {
  version:number; rate:number; channels:number; seconds:number
  lufs:number|null; range:number|null; peak:number|null; truePeak:number|null
  rms:number|null; crest:number|null; correlation:number|null; balance:number|null
  left:number|null; right:number|null; nearRail:number; over:number
  bandPower:(number|null)[]; fft:number; columnSeconds:number; edges:number[]; map:number[]
}
export type Result = {
  index:number;progress:number;elapsed:number;cached:boolean;error:string|null;report:Measurement|null
}
type NativeEvent = { generation: number } & (
  | { kind: "library"; scanning: boolean; count: number }
  | {kind:"collection";page:CollectionPage}
  | {kind:"history";starts:Start[]}
  | ({kind:"privacy"} & Privacy)
  | {kind:"journal";revision:number;offset:number;total:number;rows:Listen[]}
  | ({kind:"lab"} & Result)
  | { kind: "catalog"; offset: number; rows: Recording[] }
  | { kind: "state"; state: Transport }
  | { kind: "page"; request: number; offset: number; more: boolean; songs: Song[] }
  | { kind: "track"; song: Song | null }
  | { kind: "lyrics"; index: number; plain: string | null; lines: NativeLine[] }
  | { kind: "artwork"; index: number; small: boolean; jpeg: string | null }
  | { kind: "error"; message: string }
  | { kind: "spectrum"; frame: number; revision: number; rate: number; position: number; levels: number[]; features: number[] }
)
export type Action =
  | {type:"stop"|"rescan"|"reopen"}
  | {type:"presence"|"autoAdvance";enabled:boolean}
  | {type:"collection";request:{view:Shelf;list?:number|null;offset:number;edit?:Change;revision?:number}}
  | {type:"journal";offset:number;revision:number}
  | {type:"collect";enabled:boolean}
  | {type:"clearHistory";confirmed:true}
  | {type:"importLyrics";index:number;text:string}
  | {type:"analyse";index:number}
  | {type:"cancelAnalysis"}
  | { type: "catalog"; offset: number }
  | { type: "covers"; indices: number[] }
  | { type: "play"; index: number }
  | { type: "previous" | "next" | "toggle" }
  | { type: "seek"; index: number; seconds: number }
  | { type: "volume"; value: number }
  | { type: "visible"; value: boolean }
  | { type: "acknowledge"; frame: number }

function toTrack(song: Song, generation: number): Track {
  const { codec, channels, index } = song
  const lossless = ["FLAC", "PCM", "ALAC"].includes(codec)
    ? true
    : ["MP3", "AAC", "Vorbis", "Opus"].includes(codec)
      ? false
      : undefined
  const palette = fallback
  return {
    id: `${generation}-${index}`,
    native: { index },
    title: song.title,
    artist: song.artist || "Unknown artist",
    album: song.album || "Unknown album",
    year: song.year ?? "",
    duration: song.duration ?? 0,
    tags: song.genre ? [song.genre] : [],
    format: {
      container: song.container ?? "—",
      bitrate: song.averageKbps ?? undefined,
      codec,
      lossless,
      bitDepth: song.depth ?? undefined,
      sampleRate: song.rate ?? undefined,
      channels:
        channels === 1
          ? "Mono"
          : channels === 2
            ? "Stereo"
            : channels
              ? String(channels)
              : "—",
      path: song.file,
    },
    // Neutral visual defaults, never displayed as track measurements.
    art: "native",
    color: palette.light,
    colorDeep: palette.deep,
    palette,
    label: "",
    trackNo: "",
    bpm: 0,
    mood: "",
    profile: { energy: 0, density: 0, warmth: 0, motion: 0 },
  }
}

const initial: Transport = {
  cursor:null,queueLength:0,sharing:false,autoAdvance:true,
  liveMs:null,
  revision: 0,
  device: null,
  channels: null,
  index: null,
  status: "stopped",
  elapsed: 0,
  duration: null,
  volume: 1,
  rate: null,
  starts: 0,
  artists: 0,
  unique: 0,
  repeats: 0,
}

export function usePlayer(review=false) {
  const [sky, setSky] = useState<Sky | null>(null)
  const [covers, setCovers] = useState(new Map<number, Thumbnail | null>())
  const [privacy,setPrivacy]=useState<Privacy|null>(null)
  const [lab,setLab]=useState<Result|null>(null)
  const [history,setHistory]=useState<Listen[]|null>(null)
  const batch=useRef<{revision:number;rows:Listen[]}|null>(null)
  const [collection,setCollection]=useState<CollectionPage|null>(null)
  const [state, setState] = useState(initial)
  const [library, setLibrary] = useState({
    generation: 0,
    count: 0,
    scanning: false,
  })
  const [track, setTrack] = useState<Track | null>(null)
  const [page, setPage] = useState({
    songs: [] as Track[],
    next: 0,
    more: false,
  })
  const [error, setError] = useState("")
  const [choosing, setChoosing] = useState(false)
  const [query, updateQuery] = useState("")
  const latestQuery = useRef("")
  const setQuery = useCallback((value: string) => {
    if (latestQuery.current !== value) {
      request.current++
      latestQuery.current = value
      updateQuery(value)
    }
  }, [])
  const request = useRef(0)
  const generation = useRef(0)
  const failure = useCallback((e: unknown) => {
    console.error(e)
    setError(
      "The desktop player could not complete that request. Please try again.",
    )
  }, [])
  const control = useCallback(
    (action: Action) =>
      (action.type==="presence" && action.enabled
        ? invoke("enable_presence",{generation:generation.current})
        : invoke("control", { generation: generation.current, action })).catch(
        failure,
      ),
    [failure],
  )

  const revision=privacy?.revision
  useEffect(()=>{
    if(review && revision!==undefined) {
      batch.current={revision,rows:[]}
      void control({type:"journal",revision,offset:0})
    } else {
      batch.current=null
      setHistory(null)
    }
  },[review,library.generation,revision,control])

  const choose = async () => {
    setError("")
    setChoosing(true)
    try {
      await invoke("choose_folder")
    } catch (e) {
      failure(e)
    } finally {
      setChoosing(false)
    }
  }

  const list = useCallback(
    (offset: number, q: string) => {
      const page = {
        request: ++request.current,
        generation: generation.current,
        offset,
        query: q,
      }
      return invoke("list_tracks", { page }).catch(failure)
    },
    [failure],
  )

  useEffect(() => {
    if (!library.count || sky || !error) return
    const timer = setTimeout(() => list(0, query), query ? 130 : 0)
    return () => clearTimeout(timer)
  }, [library.generation, library.count, query, list, sky, error])

  useEffect(() => {
    let disposed = false
    const palettes = new PaletteCache()
    let worker: Worker | undefined
    let size = 0
    let rows:Recording[] = []
    let received = 0
    // Combine thumbnail arrivals so we don't render every song once per
    // image. Neither the full-resolution cover nor playback waits on this.
    const pendingArt = new Map<number, Thumbnail | null>()
    let flushArt: number | undefined
    const resetArt = () => {
      window.clearTimeout(flushArt)
      flushArt = undefined
      pendingArt.clear()
    }
    const cache = (index: number, cover: Thumbnail | null) => {
      pendingArt.set(index, cover)
      if (flushArt !== undefined) return
      flushArt = window.setTimeout(() => {
        const ready = Array.from(pendingArt)
        resetArt()
        setCovers(previous => {
          const next = new Map(previous)
          for (const [i, art] of ready) {
            next.delete(i)
            next.set(i, art)
            if (next.size > 384) next.delete(next.keys().next().value!)
          }
          return next
        })
      }, 75)
    }
    const channel = new Channel<NativeEvent>()
    const visible = () => control({ type: "visible", value: !document.hidden })
    channel.onmessage = (event) => {
      if (disposed || event.generation < generation.current) return
      const g = event.generation
      switch (event.kind) {
        case "collection":
          if(g===generation.current)setCollection(event.page)
          break
        case "library":
          if (g !== generation.current) {
            generation.current = g
            palettes.clear()
            batch.current=null
            setPrivacy(null)
            setCollection(null)
            setHistory(null)
            setLab(null)
            playback.set(0, false)
            worker?.terminate()
            worker = undefined
            setSky(null)
            resetArt()
            setCovers(new Map())
            size = event.count
            rows = []
            received = 0
            if (size) {
              const w = new Worker(new URL("./catalog.worker.ts", import.meta.url), { type:"module" })
              worker = w
              w.onerror = () => {
                if (!disposed && worker === w) setError("Universe indexing failed. Library playback is still available.")
              }
              w.onmessage = ({data}) => {
                if (disposed || worker !== w || generation.current !== g) return
                if (data.kind === "more") void control({type:"catalog",offset:data.offset})
                if (data.kind === "ready") setSky({worker:w,rows})
              }
              void control({type:"catalog",offset:0})
            }
            request.current++
            setQuery("")
            setTrack(null)
            setPage({ songs: [], next: 0, more: false })
            nativeFrame()
          }
          setLibrary({
            generation: g,
            count: event.count,
            scanning: event.scanning,
          })
          break
        case "catalog":
          // The worker's row number is also the playback queue offset. Never
          // allow a skipped or duplicate batch to redirect a play action.
          if (!worker || event.offset !== received || !event.rows.length || received + event.rows.length > size) {
            worker?.terminate()
            worker = undefined
            setSky(null)
            setError("Library indexing was interrupted. Reopen the folder to retry.")
            break
          }
          rows.push(...event.rows)
          received += event.rows.length
          worker?.postMessage({ kind:"catalog", rows:event.rows, total:size })
          break
        case "history":
          worker?.postMessage({kind:"history", starts:event.starts})
          break
        case "lab":
          setLab(event)
          break
        case "privacy":
          setPrivacy(event)
          break
        case "journal": {
          const b=batch.current
          if(!b || b.revision!==event.revision || b.rows.length!==event.offset) break
          b.rows.push(...event.rows)
          if(b.rows.length===event.total) {
            batch.current=null
            setHistory(b.rows)
          } else if(event.rows.length) void control({type:"journal",revision:b.revision,offset:b.rows.length})
          break
        }
        case "page":
          if (event.request === request.current)
            setPage({
              songs: event.songs.map((s) => toTrack(s, g)),
              next: event.offset,
              more: event.more,
            })
          break
        case "track":
          setLab(null)
          nativeFrame()
          setTrack(event.song ? toTrack(event.song, g) : null)
          break
        case "state": {
          const playing = event.state.status === "playing"
          if (event.state.revision !== playback.revision || playing !== playback.playing) nativeFrame()
          playback.set(event.state.elapsed, playing, event.state.revision)
          nativeRate(event.state.rate ?? 0)
          setState(event.state)
          break
        }
        case "spectrum":
          if (playback.sync(event.position, event.revision)) {
            nativeRate(event.rate)
            nativeFrame(event.levels, event.features)
          }
          if (event.frame % 2 === 0)
            void control({ type: "acknowledge", frame: event.frame })
          break
        case "artwork": {
          if (!event.jpeg) {
            if (event.small) cache(event.index,null)
            break
          }
          const image = new Image()
          image.onload = () => {
            if (disposed || generation.current !== g) return
            const palette = palettes.get(`${g}-${event.index}-${event.small}`, () => {
              const colors = extractPalette(image)
              return event.small ? colors : legiblePalette(colors)
            })
            if (event.small) cache(event.index,{src:image.src,color:palette.light,deep:palette.deep})
            setPage((prev) => prev.songs.some(t => t.id === `${g}-${event.index}`) ? ({
              ...prev,
              songs: prev.songs.map((t) =>
                t.id === `${g}-${event.index}`
                  ? {
                      ...t,
                      palette,
                      color: palette.light,
                      colorDeep: palette.deep,
                      native: { ...t.native!, image: image.src },
                    }
                  : t,
              ),
            }) : prev)
            if (event.small) return
            setTrack((t) =>
              t?.id === `${g}-${event.index}`
                ? {
                    ...t,
                    palette,
                    color: palette.light,
                    colorDeep: palette.deep,
                    native: { ...t.native!, image: image.src },
                  }
                : t,
            )
          }
          if(event.small)image.onerror=()=>{if(!disposed && generation.current===g)cache(event.index,null)}
          image.src = "data:image/jpeg;base64," + event.jpeg
          break
        }
        case "lyrics":
          setTrack((t) =>
            t?.id === `${g}-${event.index}`
              ? {
                  ...t,
                  native: {
                    ...t.native!,
                    lines: timed(event.lines, t.duration),
                    plain: event.plain ?? undefined,
                  },
                }
              : t,
          )
          break
        case "error":
          setError(event.message)
          break
      }
    }
    // StrictMode can unmount a new effect synchronously. Only subscribe the surviving instance.
    queueMicrotask(() => {
      if (!disposed)
        void invoke("subscribe", { events: channel }).catch(failure)
    })
    document.addEventListener("visibilitychange", visible)
    return () => {
      disposed = true
      resetArt()
      worker?.terminate()
      document.removeEventListener("visibilitychange", visible)
    }
  }, [control, failure, setQuery])

  return {
    collection,
    sky,
    covers,
    history,
    privacy,
    lab,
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
  }
}
