// Only path-free records from the current native scan cross the worker boundary.
export type Recording = {
  id: string
  title: string
  artist: string | null
  album: string | null
  albumArtist: string | null
  genre: string | null
  fresh: boolean
}
export type Kind = "track" | "album" | "artist" | "genre"
export type Scope = { kind: Kind; index: number; name: string }
export type Request = {
  current: number
  query: string
  scope: Scope | null
  page: number
  explore: number
  layer?: { start:number; size:number }
}
export type ObjectInfo = {
  key: string
  kind: Kind
  index: number
  name: string
  subtitle: string
  album: string
  artist: string
  genre: string
  seed: number
  weight: number
  reason: string
  fresh: boolean
  match: boolean
  featured?: boolean
}
export type Scene = {
  bodies: ObjectInfo[]
  total: number
  page: number
  results: ObjectInfo[]
}
export type Start = [number, number]
export const PAGE_SIZE = 8
export const MAX_BODIES = 18

export function fold(s: string) {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ς/g, "σ")
    .replace(/i\u0307/g, "i")
    .trim()
}
export function seedOf(id: string) {
  let h = 2166136261
  for (let i = 0; i < id.length; i++)
    h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}
type Entry = {
  row: Recording
  index: number
  title: string
  artist: string
  album: string
  owner: string
  system: string
  genre: string
  seed: number
  starts: number
  last: number
}
type Group = { count: number; name: string }
const same = (a: string, b: string) => !!a && a === b
const match = (s: string, q: string) =>
  s === q ? 3 : s.startsWith(q) ? 2 : s.includes(q) ? 1 : 0

// All terms are bounded. Metadata never groups two missing values.
function gravity(t: Entry, center: Entry, now: number) {
  const album = same(t.system, center.system)
  const artist = same(t.artist, center.artist)
  const genre = same(t.genre, center.genre)
  const frequency = Math.min(1, Math.log1p(t.starts) / Math.log(33))
  const recent =
    t.last > 0 && t.last <= now ? 2 ** (-(now - t.last) / (14 * 86400)) : 0
  return Math.min(
    1,
    0.08 +
      0.3 * +album +
      0.23 * +artist +
      0.13 * +genre +
      0.16 * frequency +
      0.1 * recent,
  )
}

export class Catalog {
  private rows: Entry[] = []
  private groups = new Map<string, Group>()
  private previous: number[] = []
  private ordered: number[] = []
  private folded = ""
  private changed = new Set<number>()
  private discovery: Entry[] = []
  private now = 0

  append(records: Recording[]) {
    this.folded = ""
    for (const row of records) {
      const index = this.rows.length
      const artist = fold(row.artist || ""),
        owner = fold(row.albumArtist || "") || artist
      const album = fold(row.album || ""),
        genre = fold(row.genre || "")
      const system = album && owner ? JSON.stringify([owner, album]) : ""
      const t = {
        row,
        index,
        title: fold(row.title),
        artist,
        owner,
        album,
        system,
        genre,
        starts: 0,
        last: 0,
        seed: seedOf(row.id),
      }
      this.rows.push(t)
      const register = (kind: Kind, key: string, name: string | null) => {
        if (!key || !name) return
        const id = kind + ":" + key,
          g = this.groups.get(id)
        if (g) g.count++
        else this.groups.set(id, { name, count: 1 })
      }
      register("artist", artist, row.artist)
      register("album", system, row.album)
      register("genre", genre, row.genre)
    }
    return this.rows.length
  }

  history(starts: Start[], now: number) {
    for (const i of this.changed) {
      this.rows[i].starts = 0
      this.rows[i].last = 0
    }
    this.changed.clear()
    this.now = now
    for (const [index, time] of starts) {
      const r = this.rows[index]
      if (!r) continue
      this.changed.add(index)
      r.starts++
      if (time <= now) r.last = Math.max(time, r.last)
    }
  }

  finish() {
    // The seed order is independent of scan order, query, playback and counts.
    this.discovery = this.rows
      .slice()
      .sort((a, b) => a.seed - b.seed || a.index - b.index)
    return this.discovery.length
  }

  private matches(q: string) {
    if (q === this.folded) return this.ordered
    const source =
      this.folded && q.startsWith(this.folded) ? this.previous : null
    // Narrow the original order, so ties are identical when typing or pasting.
    this.previous = []
    const buckets: number[][] = Array.from({ length: 13 }, () => [])
    for (let i = 0, n = source?.length ?? this.rows.length; i < n; i++) {
      const t = this.rows[source ? source[i] : i]
      const rank = Math.max(
        match(t.title, q) * 4,
        match(t.artist, q) * 3,
        match(t.owner, q) * 3,
        match(t.album, q) * 3,
        match(t.genre, q),
      )
      if (rank) {
        buckets[rank].push(t.index)
        this.previous.push(t.index)
      }
    }
    this.ordered = ([] as number[]).concat(...buckets.reverse())
    this.folded = q
    return this.ordered
  }

  view(req: Request): Scene {
    const center = this.rows[req.current] || this.rows[0]
    const q = fold(req.query)
    const anchor = req.scope && this.rows[req.scope.index]
    const subject = anchor || center
    const selected = new Map<number, boolean>()
    const add = (t: Entry, hit = false) => {
      if (t && !selected.has(t.index)) selected.set(t.index, hit)
    }
    let total = 0,
      page = 0
    const browsing = !!q || !!anchor
    if (browsing) {
      let ids = q ? this.matches(q) : null
      if (anchor) {
        const field = req.scope!.kind === "album" ? "system" : req.scope!.kind
        if (field === "track") ids = [anchor.index]
        else
          ids = ids
            ? ids.filter((i) => this.rows[i][field] === anchor[field])
            : this.rows
                .filter((t) => t[field] === anchor[field])
                .map((t) => t.index)
      }
      total = ids!.length
      page = Math.min(req.page, Math.max(0, Math.ceil(total / PAGE_SIZE) - 1))
      for (const i of ids!.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE))
        add(this.rows[i], true)
    }

    // Select a small neighbourhood in a single pass; never sort the whole catalog per key.
    const leader =
      browsing && selected.size
        ? this.rows[selected.keys().next().value!]
        : subject
    const near: { r: Entry; score: number }[] = []
    const limit = browsing ? 3 : 6
    let newest: Entry | undefined
    for (const r of this.rows) {
      if (selected.has(r.index) || r.index === center.index) continue
      if (r.row.fresh && (!newest || r.seed < newest.seed)) newest = r
      const score = gravity(r, leader, this.now) + 0.012 * r.seed
      if (near.length === limit && score <= near[limit - 1].score) continue
      let i = near.length
      while (i && near[i - 1].score < score) i--
      near.splice(i, 0, { r, score })
      if (near.length > limit) near.pop()
    }
    if (!browsing) add(center)
    if (!browsing && newest) add(newest)
    // Visit every recording with Explore, reserving extra space for rarely heard songs.
    if (!browsing) {
      const n = this.discovery.length
      for (let i = 0; i < Math.min(n, 3); i++)
        add(this.discovery[(req.explore * 3 + i) % n])
      for (let i = 0, rare = 0; i < n && rare < 2; i++) {
        const t = this.discovery[(req.explore * 3 + i) % n]
        if (t.starts <= 1 && !selected.has(t.index)) {
          add(t)
          rare++
        }
      }
    }
    for (const item of near) add(item.r)
    // Membership in the active layer gives a song the same planet, title,
    // focus and playback identity as a recommendation or search result.
    const featured = selected.size
    if (req.layer) {
      const {start,size}=req.layer
      for (const item of this.discovery.slice(start,start+size)) add(item)
    }
    const bodies: ObjectInfo[] = [],
      results: ObjectInfo[] = []
    const groupKeys = new Set<string>()
    const counts = { artist: 0, album: 0, genre: 0 }
    for (const [index, hit] of selected) {
      const t = this.rows[index],
        row = t.row
      const reasons = [
        t === center
          ? "Current selection"
          : same(t.system, center.system)
            ? "Same album"
            : same(t.artist, center.artist)
              ? "Same artist"
              : same(t.genre, center.genre)
                ? "Shared genre"
                : "",
        row.fresh ? "New this scan" : "",
        t.starts
          ? t.starts + (t.starts === 1 ? " retained start" : " retained starts")
          : "No retained starts",
        t.last && t.last <= this.now
          ? "Last played " + new Date(t.last * 1000).toLocaleDateString()
          : "",
      ].filter(Boolean)
      const body: ObjectInfo = {
        key: "track:" + row.id,
        kind: "track",
        index,
        name: row.title,
        subtitle: row.artist || row.album || "Local recording",
        genre: t.genre,
        artist: t.artist,
        album: t.system,
        seed: t.seed,
        weight: gravity(t, center, this.now),
        reason: reasons.join(" · "),
        fresh: row.fresh,
        match: hit,
        featured: bodies.length < featured,
      }
      bodies.push(body)
      if (hit) results.push(body)
    }
    const songs = bodies.slice(0,featured)
    for (const kind of ["album", "artist", "genre"] as const) {
      for (const body of songs) {
        const key = kind + ":" + body[kind],
          group = this.groups.get(key)
        if (
          !group ||
          groupKeys.has(key) ||
          counts[kind] >= 2 ||
          (!req.layer && bodies.length >= MAX_BODIES)
        )
          continue
        groupKeys.add(key)
        counts[kind]++
        const row = this.rows[body.index].row
        const count =
          group.count + (group.count === 1 ? " recording" : " recordings")
        bodies.push({
          ...body,
          key,
          kind,
          name: group.name,
          subtitle:
            kind === "album" ? row.albumArtist || row.artist || count : count,
          reason: count + " in this " + kind,
          seed: seedOf(key),
          fresh: false,
        })
      }
    }
    return { bodies, total, page, results }
  }
}
