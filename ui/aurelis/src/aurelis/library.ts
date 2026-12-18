// Local library model. In the desktop build these fields come from file tags (Vorbis/ID3) and the decoder.
export type Profile = { energy: number; warmth: number; density: number; motion: number };
export type AudioFormat = { container: string; codec: string; lossless: boolean; sampleRate: number; bitDepth?: number; bitrate: number; channels: "Mono" | "Stereo" | "5.1"; replayGain?: string; path: string };
export type Palette = { light: string; mid: string; deep: string };
export type Track = {
  id: string; title: string; artist: string; album: string; year: string; label: string; trackNo: string; duration: number;
  color: string; colorDeep: string; palette: Palette; art: string; bpm: number; mood: string; tags: string[]; profile: Profile; format: AudioFormat; lyrics?: string;
};

// ELRC / LRC source text. Generated here for the prototype; on desktop this is read from .lrc sidecars or embedded tags.
// `words` emits an Enhanced-LRC demo fixture: deterministic, uneven word timing (longer words and phrase endings
// are held longer, as a sung line would be) closed by an end marker. The player only ever reads these stamps.
const stamp = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;
const lrc = (lines: string[], start: number, gap: number, words = false) => lines.map((line, i) => {
  const t = start + i * gap + (i % 3) * 1.4;
  if (!words || !line) return `[${stamp(t)}]${line}`;
  const parts = line.split(" "), weight = parts.map((w, j) => .55 + w.length * .16 + (j === parts.length - 1 ? 1.1 : 0) + ((i + j) % 3 === 0 ? .25 : 0));
  const span = Math.min(gap * .78, 1.25 + parts.length * .52), scale = span / weight.reduce((a, b) => a + b, 0);
  let at = t + .08; const tags = parts.map((w, j) => { const tag = `<${stamp(at)}>${w}`; at += weight[j] * scale; return tag; });
  return `[${stamp(t)}]${tags.join(" ")} <${stamp(at)}>`;
}).join("\n");

const verse = (a: string[]) => a.flatMap((line, i) => (i > 0 && i % 4 === 0 ? ["", line] : [line]));

const L = {
  tide: lrc(verse(["Glass along the water line", "Holding every colour still", "I let the evening lean on me", "Until the harbour lights were mine", "You said the tide forgets nothing", "It only learns to let it go", "So I stood where the silver broke", "And counted every slower wave", "Tide of glass", "Carry me without a sound", "Tide of glass", "Keep the light from going down", "There's a room inside the swell", "Where the night is soft and wide", "I can hear you breathing there", "Underneath the turning tide", "Tide of glass", "Hold the shape of what we were", "Tide of glass", "Still and moving, both at once"]), 14, 11.6, true),
  sundial: lrc(verse(["Shadow on the copper face", "Telling me the hour is late", "Meridian, you burn so slow", "Long enough to let me know", "Every line becomes a turn", "Every turn becomes a day", "We were sundials in the field", "Pointing where the light would stay", "Turn, turn toward the noon", "Turn, the heat is coming soon", "Turn, and let the evening find us", "Long after the sun is through"]), 18, 16.4),
  harbour: lrc(verse(["Mast lights on the black water", "Someone's coming home", "Every boat a slow heartbeat", "Every rope a question", "I keep a lantern in the window", "Just in case the fog is kind", "Harbour light, harbour light", "I left a little of me behind"]), 22, 30),
  seventh: lrc(verse(["Six rooms of air behind me", "One door I never tried", "The seventh room is quiet", "And the quiet opens wide", "Brass in the far corner", "Dust in the evening sun", "Every chord I didn't play", "Is waiting for someone"]), 40, 34),
  unfold: lrc(verse(["Paper in the shape of a bird", "Folding into light", "Every crease a decision", "Every edge a flight", "Unfolding, unfolding", "Nothing stays the same", "I was made of corners", "Now I'm made of rain"]), 12, 22),
  form: lrc(verse(["Something stays when the sound is gone", "A shape inside the air", "I trace it with my open hand", "And find you waiting there", "Patient as the low strings", "Steady as the floor", "A shape that remains", "Long after the door"]), 26, 30),
  moss: lrc(verse(["Moss on the satellite", "Green on the silver skin", "We sent it up to listen", "Now the forest's growing in", "Field notes for the rain", "Written in the dirt", "Every signal coming home", "Is softer than it hurts", "Orbit, orbit slow", "Let the green take hold", "Orbit, orbit slow", "Warm against the cold"]), 16, 18),
  echo: lrc(verse(["After the echo", "Only the room", "After the echo", "Only the moon", "Your voice on the stairwell", "Turning to grey", "I hold the last note", "And it holds the day"]), 30, 36),
};

const fmt = (sr: number, bd: number, br: number, path: string): AudioFormat => ({ container: "FLAC", codec: "FLAC", lossless: true, sampleRate: sr, bitDepth: bd, bitrate: br, channels: "Stereo", replayGain: "−6.4 dB", path });
const pal = (light: string, mid: string, deep: string): Palette => ({ light, mid, deep });

export const tracks: Track[] = [
  { id: "tide", title: "Tide of Glass", artist: "Mira Voss", album: "Stillness / Motion", year: "2024", label: "Lumen Archive", trackNo: "03 / 09", duration: 271, color: "#c79a83", colorDeep: "#2b1f26", palette: pal("#e9c3a0", "#a8726a", "#2a1c27"), art: "tide", bpm: 96, mood: "Weightless", tags: ["ambient", "intimate"], profile: { energy: .28, warmth: .54, density: .23, motion: .2 }, format: fmt(96000, 24, 2843, "Mira Voss/Stillness - Motion/03 Tide of Glass.flac"), lyrics: L.tide },
  { id: "sundial", title: "Sundial", artist: "Kite Atlas", album: "The Long Meridian", year: "2023", label: "Field Recordings Co.", trackNo: "01 / 11", duration: 238, color: "#d0b062", colorDeep: "#2e2814", palette: pal("#f0d27c", "#b0873a", "#251d0c"), art: "sun", bpm: 112, mood: "Warm", tags: ["electronic", "sunlit"], profile: { energy: .72, warmth: .78, density: .58, motion: .65 }, format: fmt(48000, 24, 1912, "Kite Atlas/The Long Meridian/01 Sundial.flac"), lyrics: L.sundial },
  { id: "harbour", title: "Harbour Light", artist: "Kite Atlas", album: "The Long Meridian", year: "2023", label: "Field Recordings Co.", trackNo: "06 / 11", duration: 304, color: "#86b3bb", colorDeep: "#122a31", palette: pal("#a9d4d6", "#4d8592", "#0d2129"), art: "harbour", bpm: 88, mood: "Open", tags: ["electronic", "coastal"], profile: { energy: .38, warmth: .3, density: .28, motion: .32 }, format: { ...fmt(44100, 16, 912, "Kite Atlas/The Long Meridian/06 Harbour Light.flac") }, lyrics: L.harbour },
  { id: "seventh", title: "The Seventh Room", artist: "Omar Sayeed", album: "Rooms of Air", year: "2021", label: "Blue Corridor", trackNo: "07 / 08", duration: 351, color: "#b59a6c", colorDeep: "#251d14", palette: pal("#d9bd8a", "#86683f", "#1e170f"), art: "room", bpm: 72, mood: "Suspended", tags: ["jazz", "nocturnal"], profile: { energy: .34, warmth: .68, density: .62, motion: .16 }, format: fmt(192000, 24, 5310, "Omar Sayeed/Rooms of Air/07 The Seventh Room.flac"), lyrics: L.seventh },
  { id: "unfold", title: "Unfolding", artist: "Aster Vale", album: "Soft Geometry", year: "2024", label: "Parallax", trackNo: "02 / 10", duration: 218, color: "#a491c8", colorDeep: "#1d1830", palette: pal("#c9b6ea", "#6d5a9e", "#171228"), art: "fold", bpm: 104, mood: "Folding", tags: ["modern classical", "textural"], profile: { energy: .6, warmth: .36, density: .75, motion: .52 }, format: fmt(96000, 24, 3104, "Aster Vale/Soft Geometry/02 Unfolding.flac"), lyrics: L.unfold },
  { id: "form", title: "A Shape That Remains", artist: "Aster Vale", album: "Soft Geometry", year: "2024", label: "Parallax", trackNo: "08 / 10", duration: 289, color: "#8c7fae", colorDeep: "#1a1628", palette: pal("#b2a6d6", "#5b4f86", "#141022"), art: "fold", bpm: 78, mood: "Patient", tags: ["modern classical", "still"], profile: { energy: .22, warmth: .42, density: .55, motion: .14 }, format: fmt(96000, 24, 2610, "Aster Vale/Soft Geometry/08 A Shape That Remains.flac"), lyrics: L.form },
  { id: "moss", title: "Moss on the Satellite", artist: "North Window", album: "Field Notes for Rain", year: "2022", label: "Small Weather", trackNo: "04 / 12", duration: 246, color: "#8aab88", colorDeep: "#14241c", palette: pal("#b6d3a6", "#567f5c", "#0f1d16"), art: "moss", bpm: 91, mood: "Organic", tags: ["indie", "verdant"], profile: { energy: .45, warmth: .7, density: .48, motion: .39 }, format: { container: "MP3", codec: "MPEG-1 Layer III", lossless: false, sampleRate: 44100, bitrate: 320, channels: "Stereo", replayGain: "−8.1 dB", path: "North Window/Field Notes for Rain/04 Moss on the Satellite.mp3" }, lyrics: L.moss },
  { id: "echo", title: "After the Echo", artist: "Omar Sayeed", album: "Rooms of Air", year: "2021", label: "Blue Corridor", trackNo: "08 / 08", duration: 327, color: "#c49878", colorDeep: "#271a13", palette: pal("#e2b892", "#91654a", "#20150f"), art: "room", bpm: 69, mood: "Deep", tags: ["jazz", "spacious"], profile: { energy: .18, warmth: .7, density: .38, motion: .1 }, format: fmt(192000, 24, 4870, "Omar Sayeed/Rooms of Air/08 After the Echo.flac"), lyrics: L.echo },
];

export const affinity = (a: Track, b: Track) => {
  const shared = a.tags.filter((tag) => b.tags.includes(tag)).length * .32 + (a.artist === b.artist ? .42 : 0);
  const profile = 1 - (Math.abs(a.profile.energy - b.profile.energy) + Math.abs(a.profile.warmth - b.profile.warmth) + Math.abs(a.profile.density - b.profile.density)) / 3;
  return Math.min(.92, .12 + shared + profile * .36);
};
export const formatTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
