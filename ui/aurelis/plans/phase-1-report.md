# AURELIS Phase 1 review

**Decision pending.** The Figma interface runs locally as a separate visual prototype. The native player still owns all real audio and library operations. Review the interface and the proposed architecture before authorizing any bridge, migration or release.

## Run the experiment

From PowerShell on this computer, start the installed frontend with the following commands.

```powershell
Set-Location -LiteralPath 'C:\Users\ASUS\OneDrive\Documents\AURELIS\ui\aurelis'
$env:COREPACK_ENABLE_AUTO_PIN = '0'
corepack pnpm dev
```

Open [the development server](http://127.0.0.1:5173/). To serve the verified production build from the same directory, run `corepack pnpm preview` and open [the preview](http://127.0.0.1:4173/). Both bind to loopback and require their exact ports. Use **••• → Replay opening** for a repeat viewing and **Ctrl+C** to stop a server. A fresh checkout needs the [install and build steps](../README.md) first.

## Scope and provenance

- The initial working tree was clean. Local `main` and the existing `origin/main` tracking ref pointed to `f4c5c8cf3f34fa8c98aaba8e93c1075355d7ef10`. No existing local `integration/figma-universe` branch was present. Work took place on that new branch. No merge or push occurred.
- Inspected the workspace manifests, implementation, tests, history, supporting files, `code.zip` and `AURELIS-Figma-UI-import.patch`. The patch passed `git apply --check` and added 30 files under `ui/aurelis/`. This report is the 31st file. No existing tracked file changed. The installed native EXE was left alone.
- The import contains 20 files in `src/`, two public SVGs, the original [prototype plan](aurelis-universe-prototype.md), `.gitignore`, `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `index.html`, `vite.config.ts` and `README.md`. The patch substitutes a local shell and Vite configuration for the hosted Figma setup. Its README now includes the tested launch path and links here. Build outputs, installed dependencies and browser test artifacts are excluded from Git.
- On Windows, TypeScript resolved `analyser.ts` and `Analyser.tsx` ambiguously (TS1192 and TS1149). Renamed the helper to `src/aurelis/analyser-engine.ts` and updated only its import paths in `Analyser.tsx` and `audio.ts`. After accounting for those paths and line endings, all 27 shared files checked against the original ZIP matched, including every source file, both SVGs, the original plan, package manifest, lockfile, ignore file and TypeScript configuration. No design edits were made.

## Verification on Windows

Node 24.20.0 and Corepack supplied pnpm 12.30.1. The standalone `pnpm` command was unavailable. Auto-pinning was disabled to preserve the package manifest.

| Check | Observed result |
| --- | --- |
| `corepack pnpm install --frozen-lockfile` | Passed with 43 packages added. The original lockfile is intact. |
| `corepack pnpm exec tsc --noEmit` | Passed after the Windows module rename. |
| `corepack pnpm build` | Vite 8.1.7 built 32 modules. HTML 0.56 kB, JS 281.06 kB (91.73 kB gzip), CSS 98.51 kB (20.31 kB gzip). |
| Production preview | HTTP 200 on loopback. Automated Chrome interaction and screenshot review at 1440×900 and 1280×720, device scale 1. No uncaught page errors, console errors, failed asset loads or external requests in the main run. |
| Opening and Universe | Timed comet scene, logo, both quotes and handoff observed. The center mark aligned with the orbital field and opened Now Playing. Verified 17 revolving bodies, hover, slash focus, partial title/artist/album matches, empty results and selection. Reduced-motion entry, replay and Enter skip also passed. |
| Playback prototype | Verified simulated play, pause, clock progression, seeking, next/previous, line click to 0:40, advancing word highlight, expanded analyser, frequency hover, changing canvas frames, peak hold, both Immersive views and Escape return. |
| Listening DNA and Analysis | Both views opened. The narrower viewport showed all DNA content and allowed scrolling to the end of Analysis. See the layout finding below. |
| Rust workspace | Locked offline build and formatting check passed. Standard tests passed with 81 app, 195 core, 2 pipeline and 21 desktop tests, totaling **299 passed, 0 failed, 4 ignored**. |
| Opt-in Windows tests | Both passed separately. `windows_audio_output` exercised default 44.1 kHz stereo output with pause, seek and resume. `windows_dispatches_pause_and_seek_to_our_session` tested Windows media controls. **301 distinct tests passed** in total. The two external integration tests for Discord and iTunes were left unrun. |

Rust checks ran from the repository root. These environment settings reduce temporary build size and leave the release profile unchanged.

```powershell
$env:CARGO_PROFILE_DEV_DEBUG = '0'
$env:CARGO_PROFILE_TEST_DEBUG = '0'
$env:CARGO_INCREMENTAL = '0'
cargo fmt --all -- --check
cargo build --workspace --locked --offline --jobs 4
cargo test --workspace --locked --offline --no-fail-fast --jobs 4
cargo test --workspace --locked --offline windows_ -- --ignored --nocapture
```

**Layout finding.** At 1280×720 the Analysis panel is 834 px tall. Scrolling down 92 px places the small “Analysis · Last 90 days” label at y=27–38, directly beneath navigation at y≈18–46. Both remain visible in the same space. The final 114 px scroll position was reachable. The current track label also comes close to the center symbol as the inner orbit moves. The supplied layout is intact. Review header clearance and orbital label spacing before any approved visual changes.

**Verification limits.** The frontend uses eight fictional tracks, generated lyrics, a simulated clock, artificial spectra and 1,240 demo events. None reached Rust. The Windows checks exercised native code separately. They do not establish audible fidelity, device compatibility across hardware or a functioning webview bridge. There was no live Figma reference for a pixel comparison. No WebView2, GPU profiling, endurance testing, fresh security audit or release packaging was performed in Phase 1.

## Native implementation and preservation requirements

| Area | Findings in the existing code |
| --- | --- |
| Application and hosts | [aurelis-app](../../../crates/aurelis-app/src/lib.rs) exports [DesktopApplication](../../../crates/aurelis-app/src/application/desktop.rs), view models and the CLI. [PlayerController](../../../crates/aurelis-app/src/player_controller.rs) owns playback and queue behavior. [aurelis-desktop](../../../crates/aurelis-desktop/src/main.rs) starts eframe/egui with Wgpu. [AurelisDesktop](../../../crates/aurelis-desktop/src/ui.rs) owns the application, polls work and renders Library, Universe, Now Playing, Analytics and Listening DNA. Preserve both the current GUI and CLI. |
| Audio | [Streaming decoder](../../../crates/aurelis-core/src/audio/decoder_stream.rs) uses Symphonia. [PlaybackEngine](../../../crates/aurelis-core/src/audio/playback.rs) runs a worker, converts channels and uses Rubato FFT resampling when rates differ. Preserve fractional decoder seeks, end-of-stream flushing, volume ramping and pause/resume semantics. |
| Output | [AudioOutput](../../../crates/aurelis-core/src/audio/output.rs) chooses the default CPAL device and supported float output, preferring matching channels and rate with fallbacks. A ring buffer feeds the callback. Position counts consumed complete frames. Underruns yield silence. Keep device error/rebuild handling and stall timeout. Source format and negotiated output are distinct. Exclusive mode and bit-perfect playback are unverified. |
| Library and tags | [Scanner](../../../crates/aurelis-core/src/library/scanner.rs) walks local FLAC, MP3, AAC, M4A, OGG and WAV candidates, skipping links. [Persistence](../../../crates/aurelis-core/src/library/persistence.rs) caches file stamps and metadata in `.aurelis_cache/library-index.json` with a version and checksum. Background scans retain the current collection on root failure. Preserve incremental indexing, browse groups, scan issues and missing metadata handling. |
| Queue and playlists | Keep queue order, duplicate entries, the exact active index and upcoming edits. [PlaylistCollection](../../../crates/aurelis-core/src/library/playlist.rs) stores ordered file references in `.aurelis_cache/playlists.json`. Preserve unresolved entries, atomic saves, failure reporting and protection of unreadable collections. |
| Artwork and lyrics | [Artwork](../../../crates/aurelis-core/src/library/artwork.rs) supports embedded and nearby JPEG/PNG with a bounded cache of up to 512 tracks and 128 MiB. The egui layer limits decode dimensions to 8192 px and allocation to 128 MiB. [Lyrics](../../../crates/aurelis-core/src/library/lyrics.rs) reads adjacent `.elrc`, `.lrc`, then `.txt`, with plain text fallback, synchronized lines and timed segments. Preserve asynchronous loads and caches. |
| Local analytics | [ListeningHistory](../../../crates/aurelis-core/src/library/listening_history.rs) records up to 4,096 timestamped play starts in `.aurelis_cache/listening-history.json`. The app derives eight recent plays, top-five rankings, unique track/artist counts, repeat starts and genre distributions. Preserve per-library history, background persistence and storage errors. |
| OS integration | [Windows media controls](../../../crates/aurelis-desktop/src/media.rs) depend on a native window handle and egui wakeups. [Discord](../../../crates/aurelis-desktop/src/discord.rs) has opt-in sharing, IPC, restored recent activity and a separate optional iTunes cover lookup. Preserve these settings and the ability to clear shared state. Preserve keyboard and horizontal-scroll seeking. |
| Recent hardening | Commits `3dee64c` and `f4c5c8c` include dependency updates and protections for failed scans, local persistence, invalid audio parameters, stalled output and oversized art. Keep [local file safeguards](../../../crates/aurelis-core/src/local_file.rs), input validation and size limits, including 128 MiB for the index, 64 MiB for playlists, 32 MiB for history and 4 MiB for lyric files. A checksum detects corruption and provides no authentication. |

## Architecture recommendation for review

Evaluate **Tauri 2 as an additional Windows host** after approval. Reuse the exported Rust application layer and native audio worker. Keep egui available until parity and performance are demonstrated. The alternative of porting the approved animation and layout code to egui would require rewriting the design. Tauri preserves the React implementation but introduces WebView2 deployment, memory, IPC and platform-integration risks. Phase 1 added no host, dependencies, capabilities or bridge to the Rust workspace.

1. **Ownership.** Give one native owner responsibility for `DesktopApplication` and its worker receivers. A bounded command queue with replies can keep web requests off the audio thread. Verify thread affinity and Rust thread-safety constraints, particularly for Windows COM and media callbacks. Continue polling playback completion and worker results while the window is hidden. Never hold application locks across asynchronous waits.
2. **Contract.** Use [Tauri commands](https://v2.tauri.app/develop/calling-rust/) for validated requests with typed responses and structured errors. Use small targeted events for changes and an [ordered channel](https://v2.tauri.app/develop/calling-frontend/) for active spectrum frames. Give the protocol a version, library generation, playback generation and sequence numbers. Discard stale responses after rescans, seeks and track changes. Expose opaque IDs as strings because a Rust `u64` can exceed JavaScript’s exact integer range.
3. **Playback clock.** Publish an initial native snapshot, immediate transport changes and periodic position corrections while playing. Start testing at 4 Hz for time updates. Extrapolate briefly from the last consumed-frame position with `performance.now()` for drawing only. Freeze on pause, stop or stale data. Reset on seek and track change. Resync on focus. Send large queue changes separately. Only Rust advances to the next track. Keep audio decoding, gain, conversion and output outside JavaScript.
4. **Offline boundary.** Bundle the built assets. Keep file selection, validation, indexing, decoding and playback in Rust. Scope [capabilities and registered commands](https://v2.tauri.app/security/capabilities/) to the intended local window and explicitly allow only necessary operations. Enforce a [content security policy](https://v2.tauri.app/security/csp/) compatible with the bundled styles, local artwork and IPC. Disallow remote navigation, arbitrary paths, shell access and general network access. Render tags and lyrics as text. Keep optional sharing isolated and disabled for offline use. Verify disconnected installation and playback. Account for [WebView2 availability and offline installer size](https://v2.tauri.app/distribute/windows-installer/).
5. **Desktop services.** Adapt `MediaSession::connect` and `Discord::sync` behind native host interfaces. Replace egui-specific wakeups with the new host's event loop, use its HWND and test shutdown, media-session changes, opt-out, reconnection and device loss. Avoid two simultaneous writers to a library or duplicate published sessions.

## Future connection points

These are proposed mappings only. All Rust methods below belong to `DesktopApplication` unless otherwise indicated. Frontend paths are relative to [src](../src/).

| Prototype source | Later native connection and work needed |
| --- | --- |
| `aurelis/library.ts` → `tracks`, `affinity` and `Universe.tsx` → `buildSystem`, `related`, `search` | A native folder picker supplies a consented root to `begin_scan`. Process `poll_library_scan`, then page `tracks`, `albums`, `artists`, `genres`, `folders`. Use `search_library` with query revision and a bounded result set. Maintain a generation-specific ID map because `TrackId` internals are private. Keep album identities distinct across artists. Replace fixture affinity with documented metadata or listening signals, including a neutral unknown state. |
| `App.tsx` → `change`, `toggle`, `step`, `seek`, timer and `OUTPUT`. `aurelis/audio.ts` → `playback` | Invoke `play_track`, `toggle_playback`, `play_previous`, `play_next`, `seek_to`, `stop` and `set_volume`. Drive both players from `poll_playback` and `playback()` snapshots. Replace demo localStorage resume data with confirmed native state. Separate an empty library from a paused track. `seek_to` currently computes whole-second deltas. Accurate lyric and 0.1 s slider seeks need a precise absolute transport operation and tests. |
| `aurelis/library.ts` → `Track`, `AudioFormat`. `NowPlaying.tsx` → quality and signal display | Map `TrackSummary` and `current_track_metadata` to title, artist, album, year, genre, track/disc, duration, codec, sample rate, bit depth and channel count. Use optional values. Bits per coded sample cannot stand in for average bitrate. Establish container, bitrate, label, ReplayGain, BPM and mood from valid sources or leave unavailable. Extend native output reporting for actual device, negotiated rate, processing and verified mode. Display a safe filename without exposing the full path. |
| `aurelis/Cover.tsx`, `audio.ts` → `environment.setTrack` | Resolve `request_artwork` and `poll_artwork` by current track and generation. Reuse native decode limits, generate bounded thumbnails and palettes with [ArtworkVisual](../../../crates/aurelis-core/src/library/artwork_visual.rs), then deliver validated image bytes through binary IPC or a scoped opaque token. Bound the cache, revoke object URLs on eviction and provide a neutral missing-cover state. |
| `aurelis/library.ts` → generated LRC, `lrc.ts`, `NowPlaying.tsx` → `Lyrics`, `Immersive.tsx` | Connect `request_lyrics` and `poll_lyrics` to both views. Map `Lyrics::Synced` lines and segments to `LyricLine` and `LyricWord` using native timestamps. Use subsequent stamps or known duration for available end bounds. Keep line-only lyrics line-timed, preserve plain text and handle absent lyrics. Discard late results. |
| `aurelis/history.ts` → `plays`, `summarize`, `trackOf`, `Dna.tsx` and `Analysis.tsx` | Replace demo events with `listening_analytics()`. Use starts, repeats and rankings as defined in Rust. Compute date windows and hourly distributions from retained start timestamps in Rust, with coverage identified. Listening time, skips and completion need versioned session data and migration. Energy and tempo need genuine measurements or tags. Remove fixture-specific assertions from future live views and handle empty histories. |
| Queue, playlists and library management | The imported screens lack full controls. Preserve `play_queue_entry`, `enqueue_track(s)`, `remove_upcoming_track`, `move_upcoming_track` and `clear_upcoming_queue`. Use `playlists`, `playlist_tracks`, `create_playlist`, `rename_playlist`, `delete_playlist`, `add_track_to_playlist`, `remove_playlist_track`, `move_playlist_track`, `queue_playlist` and `play_playlist`. Validate queue revisions and surface storage errors. Retain egui access until parity. |

### Measured spectrum

**Current native path.** The output callback taps consumed post-volume PCM and sends a mono downmix through a separate ring to the [spectrum worker](../../../crates/aurelis-core/src/audio/spectrum.rs). It applies a 4,096-point Hann-windowed FFT with a 1,024-sample hop. At 48 kHz that gives 11.72 Hz bin spacing and a 21.33 ms hop. `PlaybackView.spectrum` exposes 40 normalized, smoothed values spanning 30 Hz to 16 kHz subject to Nyquist, with a −72 dB floor. The published snapshot has already lost the individual bins.

**Prototype path.** [audio.ts](../src/aurelis/audio.ts) creates `SimulatedAnalysis` for 56 values used by [spectrum.ts](../src/aurelis/spectrum.ts) for seven broad regions. It separately creates `SimulatedFft` with a fictitious 48 kHz rate and 8,192-point spectrum. [Analyser.tsx](../src/aurelis/Analyser.tsx) draws 120 log-spaced bars over 20 Hz–20 kHz. [BarAnalyser](../src/aurelis/analyser-engine.ts) interpolates when a bar has no FFT bin. The supplied Web Audio adapter remains unused.

**Proposed measurement path.** Keep the existing 40-band consumer working. Never expand its values into a purported 120 measurements. The first display band spans only about 1.19 Hz. Even an 8,192-point FFT at 48 kHz has 5.86 Hz bin spacing. Evaluate a multi-resolution native FFT or constant-Q filter bank with longer low-frequency windows, shorter upper-band windows and documented effective bandwidth and delay. Bin spacing alone does not establish separation. Mask bands above Nyquist and mark unresolved bands unavailable.

Send measured native levels with scale, band edges, validity, rate, generation, sequence and audio timestamp. Adapt the renderer to accept measured bands directly, bypassing synthetic bin generation and frequency interpolation. Derive broad visual responses from real measurements. Keep peak animation and temporal easing in the view. At 30 updates/s, 120 float32 levels require about 14.4 kB/s before framing, versus 491.5 kB/s for 4,096 raw magnitudes. Bound outstanding frames and drop stale ones. Never block the audio callback on IPC. Test silence, calibrated sines, adjacent low-frequency tone pairs, sweeps, rate changes, stereo cancellation, pause, seek and timing against native output before claiming resolution.

## Remaining decisions and validation

- **Visual review.** Review the supplied composition, compact header overlap, label spacing and readability. Retain the unmodified artwork, motion and typography until changes are authorized.
- **Compatibility.** After approval, prove native application ownership and Windows integration in isolation. Verify folder consent, cache recovery, missing files, queue/playlist parity, real metadata, art, plain/LRC/ELRC lyrics, history, OS transport and optional Discord settings. Test malformed inputs, offline startup, shutdown and device changes.
- **Performance.** On Windows 11 with Core 7 240H, RTX 4050 Laptop 6 GB and 16 GB RAM, compare egui and WebView2 frame times, CPU, GPU, memory, startup and audio underruns on AC and battery at actual display scaling. Test the intro's 900 stars, Universe's 3,450 stars, large collections, continuous playback, idle and minimized windows. Retain shared canvas updates and reduced motion. Limit pixel ratio, visible bodies and texture cache, avoid repeated whole-library grouping and pairwise comparisons, and suspend hidden visual work while native playback continues.
- **Release decision.** Validate genuine spectrum resolution, accessibility, storage compatibility and native audio parity before replacing any host. Reassess dependency advisories, IPC permissions and offline packaging with the proposed stack. Phase 1 ends here pending review.
