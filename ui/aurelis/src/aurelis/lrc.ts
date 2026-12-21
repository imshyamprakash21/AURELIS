// Parser for LRC and Enhanced LRC (ELRC): [mm:ss.xx]line with optional <mm:ss.xx>word timings and metadata tags.
/** A timed word. `end` comes from the next word tag, an ELRC end marker, or the next line — never from an even split. */
export type LyricWord = { time: number; end: number; text: string };
export type LyricLine = { time: number; end: number; text: string; words?: LyricWord[] };

const toSeconds = (m: string, s: string) => Number(m) * 60 + Number(s);

export function parseLrc(source: string | undefined): LyricLine[] {
  if (!source) return [];
  let offset = 0;
  const lines: LyricLine[] = [];
  for (const raw of source.split(/\r?\n/)) {
    const meta = raw.match(/^\[offset:([+-]?\d+)\]/i);
    if (meta) { offset = Number(meta[1]) / 1000; continue; }
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:\.\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const body = raw.replace(/\[[^\]]*\]/g, "");
    const tags = [...body.matchAll(/<(\d{1,3}):(\d{1,2}(?:\.\d{1,3})?)>([^<]*)/g)].map((w) => ({ time: toSeconds(w[1], w[2]) - offset, text: w[3].trim() }));
    // a tag with no text is an ELRC end marker: it closes the preceding word
    const words = tags.length ? tags.flatMap((w, k) => (w.text ? [{ time: w.time, end: tags[k + 1]?.time ?? NaN, text: w.text }] : [])) : undefined;
    const text = (words ? words.map((w) => w.text).join(" ") : body).trim();
    for (const st of stamps) lines.push({ time: Math.max(0, toSeconds(st[1], st[2]) - offset), end: NaN, text, words: words?.map((w) => ({ ...w })) });
  }
  lines.sort((a, b) => a.time - b.time);
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1]?.time ?? lines[i].time + 6;
    lines[i].end = next;
    lines[i].words?.forEach((w) => { if (!Number.isFinite(w.end)) w.end = Math.min(next, w.time + 1.2); }); // last word without marker: until the next line, capped
  }
  return lines;
}

export function lineAt(lines: LyricLine[], time: number) {
  let lo = 0, hi = lines.length - 1, found = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].time <= time) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  return found;
}

export type NativeLine = { time: number; text: string; segments: [number, string][] };

// Rust has already parsed tags, expanded refrains and applied global offsets.
// Only real stamp boundaries can advance a word. An empty final tag marks a rest.
export function timed(lines: NativeLine[], duration: number): LyricLine[] {
  const result: LyricLine[] = [];
  for (let i = 0; i < lines.length; ++i) {
    const { time, text, segments } = lines[i];
    const next = lines[i + 1]?.time ?? (duration > time ? duration : Infinity);
    const last = segments.at(-1);
    const end = last && !last[1].trim() && last[0] > time ? Math.min(next, last[0]) : next;
    const words: LyricWord[] = [];
    for (let k = 0; k < segments.length; ++k) {
      const [stamp, body] = segments[k];
      if (body) words.push({ time: stamp, text: body, end: Math.min(end, segments[k + 1]?.[0] ?? end) });
    }
    result.push({ time, text, end, words: words.length ? words : undefined });
    if (end < next) result.push({ time: end, text: "", end: next });
  }
  return result;
}

export function wordProgress(word: LyricWord, now: number) {
  if (now < word.time) return 0;
  if (!Number.isFinite(word.end) || word.end <= word.time) return 1;
  return Math.min(1, (now - word.time) / (word.end - word.time));
}
