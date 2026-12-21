// Synthetic data stays outside src and every application entry point.
export function fixture(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: "fixture" + i,
    title: "Fixture " + i,
    album: "Set " + Math.floor(i / 10),
    artist: "Artist " + Math.floor(i / 40),
    albumArtist: null,
    genre: "Genre " + (i % 16),
    fresh: i < 4,
  }))
}
export const base = { current: 0, query: "", scope: null, page: 0, explore: 0 }
