import { Channel, invoke } from "@tauri-apps/api/core"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  extractPalette,
  nativeFrame,
  nativeRate,
  playback,
} from "../aurelis/audio"
import type { Track } from "../aurelis/library"
import type { LyricLine } from "../aurelis/lrc"

type Song = {
  index: number
  title: string
  artist: string | null
  album: string | null
  genre: string | null
  file: string
  codec: string
  year: string | null
  depth: number | null
  rate: number | null
  channels: number | null
  duration: number | null
}

type Transport = {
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
type Line = { time: number; text: string; segments: [number, string][] }
type Ranking = [string, number][]
type History = { tracks: Ranking; artists: Ranking; genres: Ranking }
type NativeEvent = { generation: number } & (
  | { kind: "library"; scanning: boolean; count: number }
  | ({ kind: "history" } & History)
  | { kind: "state"; state: Transport }
  | { kind: "page"; request: number; offset: number; more: boolean; songs: Song[] }
  | { kind: "track"; song: Song | null }
  | { kind: "lyrics"; index: number; plain: string | null; lines: Line[] }
  | { kind: "artwork"; index: number; small: boolean; jpeg: string | null }
  | { kind: "error"; message: string }
  | { kind: "spectrum"; frame: number; bands: number[] }
)
type Action =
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
    : ["MP3", "AAC", "Vorbis"].includes(codec)
      ? false
      : undefined
  const palette = { light: "#e9c3a0", mid: "#a8726a", deep: "#2a1c27" }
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
      container: song.file.includes(".")
        ? song.file.split(".").pop()!.toUpperCase()
        : "—",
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

function timed(lines: Line[], duration: number): LyricLine[] {
  return lines.map((line, i) => {
    const end = lines[i + 1]?.time ?? (duration || line.time)
    const words = line.segments.map(([time, text], k) => ({
      time,
      text,
      end: line.segments[k + 1]?.[0] ?? end,
    }))
    return {
      time: line.time,
      text: line.text,
      end,
      words: words.length ? words : undefined,
    }
  })
}

const initial: Transport = {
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

export function usePlayer() {
  const [history, setHistory] = useState<History>({
    tracks: [],
    artists: [],
    genres: [],
  })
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
      invoke("control", { generation: generation.current, action }).catch(
        failure,
      ),
    [failure],
  )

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
    if (!library.count) return
    const timer = setTimeout(() => list(0, query), query ? 130 : 0)
    return () => clearTimeout(timer)
  }, [library.generation, library.count, query, list])

  useEffect(() => {
    let disposed = false
    const channel = new Channel<NativeEvent>()
    const visible = () => control({ type: "visible", value: !document.hidden })
    channel.onmessage = (event) => {
      if (disposed || event.generation < generation.current) return
      const g = event.generation
      switch (event.kind) {
        case "library":
          if (g !== generation.current) {
            generation.current = g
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
        case "history":
          setHistory(event)
          break
        case "page":
          if (event.request === request.current)
            setPage({
              songs: event.songs.map((s) => toTrack(s, g)),
              next: event.offset,
              more: event.more,
            })
          break
        case "track":
          nativeFrame()
          setTrack(event.song ? toTrack(event.song, g) : null)
          break
        case "state": {
          const playing = event.state.status === "playing"
          playback.set(event.state.elapsed, playing)
          if (!playing) nativeFrame()
          nativeRate(event.state.rate ?? 0)
          setState(event.state)
          break
        }
        case "spectrum":
          if (playback.playing) nativeFrame(event.bands)
          if (event.frame % 2 === 0)
            void control({ type: "acknowledge", frame: event.frame })
          break
        case "artwork": {
          if (!event.jpeg) break
          const image = new Image()
          image.onload = () => {
            if (disposed || generation.current !== g) return
            const palette = extractPalette(image)
            setPage((prev) => ({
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
            }))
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
      document.removeEventListener("visibilitychange", visible)
    }
  }, [control, failure, setQuery])

  return {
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
  }
}
