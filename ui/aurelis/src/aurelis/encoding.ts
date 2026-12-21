// Encoding resolution only. A lossless stream can have a lossy ancestor.
export function encoding({
  codec,
  sampleRate: rate,
  bitDepth: depth,
}: {
  codec?: string
  sampleRate?: number
  bitDepth?: number
}) {
  if (["MP3", "AAC", "Vorbis", "Opus"].includes(codec ?? "")) return "Lossy"
  if (
    !["FLAC", "ALAC", "PCM"].includes(codec ?? "") ||
    !rate ||
    rate <= 0 ||
    !depth ||
    depth <= 0
  )
    return "Unverified"
  if (rate === 44100 && depth === 16) return "CD Resolution Lossless"
  return rate > 48000 && depth >= 24 ? "Hi-Res Lossless" : "Lossless"
}
