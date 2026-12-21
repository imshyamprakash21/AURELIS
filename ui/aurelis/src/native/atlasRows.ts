import type { Recording } from "./gravity"

export const views = [
  "All Recordings",
  "Albums",
  "Artists",
  "Genres",
  "Recently Added",
] as const
export type View = typeof views[number]
export type Entry = {
  index: number
  name: string
  detail: string
  group?: string
  count?: number
}
const collate = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})
const norm = (s: string) => s.trim().normalize("NFKC").toLowerCase()
const owner = (r: Recording) => r.albumArtist || r.artist || "Unknown artist"
const label = (r: Recording, v: View) =>
  v === "Albums"
    ? r.album || "Unknown album"
    : v === "Artists"
      ? r.artist || r.albumArtist || "Unknown artist"
      : r.genre || "Unknown genre"
const key = (r: Recording, v: View) =>
  JSON.stringify([norm(label(r, v)), v === "Albums" ? norm(owner(r)) : ""])
export function entries(
  rows: Recording[],
  view: View,
  group: string | undefined,
  query: string,
  sort: string,
) {
  const groups = new Map<string, Entry>(),
    items: Entry[] = []
  const q = norm(query)
  const collect = view !== "All Recordings" && view !== "Recently Added"
  rows.forEach((r, index) => {
    if (group && key(r, view) !== group) return
    if (
      q &&
      !norm(
        [r.title, r.artist, r.album, r.albumArtist, r.genre].join(" "),
      ).includes(q)
    )
      return
    if (collect && !group) {
      const id = key(r, view),
        e = groups.get(id)
      if (e) e.count = (e.count || 0) + 1
      else
        groups.set(id, {
          index,
          group: id,
          name: label(r, view),
          detail: view === "Albums" ? owner(r) : "",
          count: 1,
        })
    } else
      items.push({
        index,
        name: r.title,
        detail: [
          r.artist || r.albumArtist || "Unknown artist",
          r.album,
          r.genre,
        ]
          .filter(Boolean)
          .join("   ·   "),
      })
  })
  const list = collect && !group ? Array.from(groups.values()) : items
  return list.sort((a, b) => {
    const x = rows[a.index],
      y = rows[b.index]
    if (view === "Recently Added")
      return (
        y.id.length - x.id.length || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0)
      )
    if (sort === "Most tracks" && a.count !== b.count)
      return (b.count || 0) - (a.count || 0)
    if (sort === "Artist" && !a.group) {
      const order = collate.compare(x.artist || owner(x), y.artist || owner(y))
      if (order) return order
    }
    return (
      collate.compare(a.name, b.name) * (sort === "Z–A" ? -1 : 1) ||
      a.index - b.index
    )
  })
}
