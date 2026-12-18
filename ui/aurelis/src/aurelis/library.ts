// Local library model. In the desktop build these fields come from file tags (Vorbis/ID3) and the decoder.
export type Profile = { energy: number; warmth: number; density: number; motion: number };
export type AudioFormat = { container: string; codec: string; lossless?: boolean; sampleRate?: number; bitDepth?: number; bitrate?: number; channels: string; replayGain?: string; path: string };
export type Palette = { light: string; mid: string; deep: string };
export type Track = {
  id: string; title: string; artist: string; album: string; year: string; label: string; trackNo: string; duration: number;
  color: string; colorDeep: string; palette: Palette; art: string; bpm: number; mood: string; tags: string[]; profile: Profile; format: AudioFormat; lyrics?: string;
  native?: { index: number; image?: string; plain?: string; lines?: import("./lrc").LyricLine[] };
};

export const affinity = (a: Track, b: Track) => {
  if (a.native) return .15 + (a.artist !== "Unknown artist" && a.artist === b.artist ? .4 : 0) + (a.album !== "Unknown album" && a.album === b.album ? .3 : 0);
  const shared = a.tags.filter((tag) => b.tags.includes(tag)).length * .32 + (a.artist === b.artist ? .42 : 0);
  const profile = 1 - (Math.abs(a.profile.energy - b.profile.energy) + Math.abs(a.profile.warmth - b.profile.warmth) + Math.abs(a.profile.density - b.profile.density)) / 3;
  return Math.min(.92, .12 + shared + profile * .36);
};
export const formatTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
