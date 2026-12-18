# AURELIS Universe UI — experimental import

This is the Figma Make UI exported on 2026-12-18, preserved in `src/`, `public/` and `plans/`. It is a **visual prototype**. The existing Rust workspace and the egui desktop executable are untouched. No real audio, real library or native analysis is wired here yet. Do not publish this branch without reviewing intellectual-property and deployment implications.

See the [Phase 1 report](plans/phase-1-report.md) for verification results, open issues and the proposed native integration. Further integration awaits review.

## Run locally on Windows

Use Node.js 22 (22.12 or newer) or 24 with Corepack. The following commands run from the repository root. If pnpm is available directly, `pnpm` also works in place of `corepack pnpm`.

```powershell
Set-Location ui/aurelis
$env:COREPACK_ENABLE_AUTO_PIN = '0'
corepack pnpm install --frozen-lockfile
corepack pnpm exec tsc --noEmit
corepack pnpm build
corepack pnpm dev
```

Open http://127.0.0.1:5173/ in a browser. `Ctrl+C` stops the server. For a production-build preview, use `corepack pnpm preview` (http://127.0.0.1:4173/). Both servers bind to the loopback interface. The first install needs network access. The prototype uses local assets. Use **••• → Replay opening** to see the introduction again.

The import uses a local Vite configuration and HTML shell in place of Figma's hosted tooling. On Windows, TypeScript confused `analyser.ts` with `Analyser.tsx`. The engine module is now `analyser-engine.ts` with two corresponding import path updates. Visual code, fixtures, CSS, artwork and dependency versions are unchanged.

## Visual verification

- On a fresh browser profile, check the two intro quotes, comets and smooth handoff to the centered galaxy.
- Check revolving planets and hover transitions. Search songs, artists and albums with partial input.
- Open Now Playing via the central mark. Play, pause, seek, then activate Immersive and return to Universe.
- Check the spectrum frequency inspector, active lyric word/line, and text contrast in Listening DNA and Analysis. Compare with the Figma preview at the same viewport size.
- This preview uses eight fictional tracks and an explicitly simulated playback clock, FFT, lyrics and metadata. Movement is not evidence of audio analysis. Do not use its output for audio-quality judgments.

## Native connection (next phase)

Keep `crates/aurelis-core`, `crates/aurelis-app` and `crates/aurelis-desktop` operational. A separate desktop webview host is a candidate for evaluation after approval. Its commands and events would connect React to the existing `DesktopApplication` API. The table lists candidate operations.

| Frontend | Rust integration target |
| --- | --- |
| Universe and incremental search | `tracks()`, `search_library()`, `begin_scan()`, `poll_library_scan()` |
| Player commands/position | `play_track()`, `toggle_playback()`, `seek_to()`, `play_next()`, `play_previous()`, `playback()`, `poll_playback()` |
| Artwork + album palette | `request_artwork()`, `poll_artwork()`; native cover bytes |
| LRC/eLRC | `request_lyrics()`, `poll_lyrics()`; retain actual timed segments |
| Spectrum | `PlaybackView.spectrum` from native PCM; replace 40-band-to-120-band mismatch with a validated native high-resolution FFT, not invented bins |
| Listening DNA / Analysis | `listening_analytics()` and actual persisted listening history; distinguish play starts from duration and measured vs inferred metrics |

Provide folder-picker consent, strict webview IPC capabilities, offline resources, no arbitrary filesystem reads exposed to JavaScript, and a clear no-track/unknown-data state. Validate playback on Windows, including seeking, session changes, loss of device, and spectrum synchronization. Preserve visual identity during integration and assess GPU/CPU usage on the ASUS V16.
