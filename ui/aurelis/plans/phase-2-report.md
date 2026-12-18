# AURELIS Universe · Phase 2 Windows integration

**Local experiment on `integration/figma-universe`.** The starting tree was clean at `522de8a`. Read the [Phase 1 review](phase-1-report.md), prototype plan, repository documentation and current player implementation before integration. There were no subsequent local edits to reconcile. Both `main` and the local `origin/main` reference were at `f4c5c8c`. No push, merge or publication was performed.

## Launch

Run the locally built application from PowerShell on this machine.

```powershell
& 'C:\Users\ASUS\OneDrive\Documents\AURELIS\target\release\aurelis-universe.exe'
```

After the opening, use **Choose folder** and select a song in **Library**. Each launch asks for a local folder. The first song can be previewed before playback starts. The native queue follows the full scan order even when the list is filtered. A second launch exits successfully while the first window stays open. Close one desktop app before opening the same library in the other, since the two executables have independent process lifetimes and share the library's on-disk storage.

The [build instructions](../README.md) cover installing dependencies, rebuilding native assets and starting either frontend. The Tauri executable embeds `dist-native` and needs no server or Node.js at runtime. The existing egui launch command at the repository root remains `cargo run --release -p aurelis-desktop`.

## Design and data flow

Windows 11, Rust 1.98.0 and WebView2 Runtime 159.0.4402.55 worked with Tauri 2.13.1, tauri-build 2.8.1 and JS API 2.13.0. The new workspace binary requires the `desktop` feature so CLI and egui builds can run without generating a frontend. Tauri provides a Windows window, bundled assets and typed IPC. See the [Windows prerequisites](https://v2.tauri.app/start/prerequisites/) and [Tauri channels](https://v2.tauri.app/develop/calling-frontend/).

- One Rust owner thread constructs, runs and drops `DesktopApplication`. A 32-message bounded inbox serializes UI and Windows transport actions. The existing application handles the scanner, tag reader, queue, playback, lyrics, artwork and per-library persistence. Windows media integration is shared with egui. The session is synchronized on the Windows main thread.
- Opening and scanning a folder, starting a track and decoding artwork stay off the WebView thread. The player waits for messages when idle. It sends state on changes and at roughly 250 ms intervals during playback. React smooths time for at most 350 ms between updates. Rust handles natural completion and track changes.
- The existing 4096-point analysis supplies 40 measured post-volume bands. The host limits updates to 20 Hz, allows four unacknowledged frames and suppresses spectrum transmission while hidden. The visuals use these bands directly and use group averages for motion. There is no Web Audio player or synthetic 120-band native display.
- The native player accepts fractional absolute seeks through the existing coalescing seek mechanism. Decoding, resampling, channel handling and audio output algorithms stay in place. A release test uncovered a playback-thread panic after a launcher closed its console pipe. Initialization, playback and output diagnostics now tolerate failed writes. The closed-pipe test then passed.

## IPC and privacy

The local main window has four explicit [command permissions](https://v2.tauri.app/security/capabilities/). The [content security policy](https://v2.tauri.app/security/csp/) limits scripts to bundled resources, communication to IPC, and images to bundled and inline data. Inline styles support the imported animation. External navigation and popups are denied. No filesystem, shell, generic URL opener or network plugin is exposed. Windows supplies the native folder dialog. The bridge accepts no file path from JavaScript.

| Command | Contract |
| --- | --- |
| `subscribe(events)` | Replace the single ordered channel, send current library and transport snapshots, and refresh track assets. |
| `choose_folder()` | Open one asynchronous, window-owned folder picker. Cancel leaves the library alone. |
| `list_tracks(page)` | Supply generation, request number, offset and a search query limited to 1024 UTF-8 bytes. Read up to 48 tracks plus a continuation offset. |
| `control(generation, action)` | Support `play(index)`, `toggle`, `next`, `previous`, `seek(index, seconds)`, `volume(value)`, `visible(value)` and `acknowledge(frame)`. Reject invalid numeric inputs and unsupported action shapes. Ignore outdated generations and seeks for a different track. |

Events are `library`, `page`, `track`, `state`, `spectrum`, `artwork`, `lyrics`, `history` and `error`. Library generations, request numbers and track indexes prevent stale results from replacing a new selection. A track includes its filename and available tags. The UI uses the file stem if no title exists and labels missing artist and album information. History explicitly discloses the existing engine's folder-based artist fallback.

Artwork decoding accepts JPEG and PNG with 8192-pixel dimension bounds and a 128 MiB decoder allocation limit. Rust transmits a re-encoded JPEG with a maximum edge of 768 pixels for the selected track or 128 for neighboring covers. Only the current track and up to eight adjacent tracks are displayed in orbit. The paged Library supports larger collections. Native lyrics retain local timestamps and supplied word segments.

## Verification

Rechecked the Phase 1 baseline before editing. It passed 299 standard Rust tests and the two opt-in Windows tests, TypeScript, the browser build and browser interactions. Confirmed the native 40-band implementation and the demo's simulated 120-band analyser.

| Phase 2 check | Result on Windows |
| --- | --- |
| Rust | Formatting, locked offline workspace check and build, and all-target Clippy with warnings denied passed with the host enabled. The optimized host built successfully. |
| Standard Rust suites | 305 passed, zero failed, four ignored. Counts were 81 app, 195 core, two pipeline, 21 egui and six Universe. The new tests cover the IPC schema, numeric validation, path exclusion, lyrics, navigation and invalid image data. |
| Opt-in Windows tests | `windows_audio_output` and `windows_dispatches_pause_and_seek_to_our_session` both passed separately. The output test exercised 44.1 kHz stereo and a 1.625-second paused seek. **307 distinct tests passed.** The two optional Discord and iTunes live tests were left unrun. |
| Frontend | Frozen install, TypeScript no-emit check and both Vite production builds passed with Node 24.20.0 and pnpm 12.30.1. Inspected the native bundle for demo songs, simulated-source labels and the prototype storage key. The checked markers were absent. |
| Browser preview | Headless Chrome on the production preview passed intro stages, 17 planets, partial search, track selection and the 120-band simulated analyser. No console, page or failed-request errors were observed in that run. |
| egui | Rebuilt and launched the development executable with a test profile. Its Library window responded and shutdown returned exit code 0. This was a launch smoke test. |

### Native desktop observations

Used a test-only WebView2 profile, loopback diagnostics and the real Windows folder dialog. Playback used isolated copies of two local FLACs, an untagged two-second WAV and a timed lyric fixture. The test copies had their own library cache. No original music files, playlists or listening history were used as write targets. The desktop build contains no hardcoded debugging port.

- The release executable played 24-bit FLAC sources at 96 kHz and 44.1 kHz. Track titles, artist, album, duration and format were visible. The two embedded covers decoded to distinct 768 × 768 images. The in-app volume control was set to 4% for the playback test.
- The clock advanced with a changing 40-band display, then stayed at 2.3 seconds during pause. Pointer seek reached 65.6 seconds. Clicking the 12.25-second lyric showed 12.3 seconds at display precision. Resume advanced, next changed the track and artwork, and previous in Immersive returned to the first track. A separate test sought near the end of the first FLAC and observed automatic advancement to the second. Esc and the Universe center returned to the same advancing position.
- Checked partial artist search, no matches, missing cover and missing tags, completion of the WAV, the empty-folder message and retained listening counts on both history screens. A 53-file test returned 48 then five rows. Previous page and selecting track 53 through search worked.
- Making a test file temporarily unavailable after scanning raised a visible error. Selecting a valid FLAC recovered playback. Observed resource origins in the tested release flow were limited to `http://tauri.localhost` and `http://ipc.localhost`. A duplicate launch exited with code 0 while the primary window remained responsive.

### Repeatable build checks

Run the [frontend commands](../README.md) first. Use the following from the repository root with dependencies already cached. The last command uses the real Windows audio device and media controls.

```powershell
cargo fmt --all -- --check
cargo check --workspace --features aurelis-universe/desktop --locked --offline
cargo build --workspace --features aurelis-universe/desktop --locked --offline
cargo test --workspace --features aurelis-universe/desktop --locked --offline
cargo clippy --workspace --all-targets --features aurelis-universe/desktop --locked --offline -- -D warnings
cargo build -p aurelis-universe --release --features desktop --locked --offline
cargo test --workspace --locked --offline windows_ -- --ignored --nocapture
```

## Performance and limitations

- The optimized executable is 12,539,904 bytes, about 12 MiB. Vite emitted 271.09 kB JS and 100.67 kB CSS for native mode. The Windows host process working set was about 28 MiB near startup and 67 MiB in a playback session. These spot checks exclude separate WebView2 processes. They do not establish total memory use, frame rate, latency or long-session stability.
- The browser build retains fictional songs, the simulated clock, generated lyrics and 120 animated frequency bands. The native build uses real local data and retains decorative cinematic motion. The native history screens show retained play starts and rankings. No listening duration, skipped-song inference, tempo or mood is claimed.
- Queue editing, playlist management, Discord sharing and the full egui settings experience have no Universe controls in this phase. Existing playlist storage stays under Rust control. Output device name, exclusive mode, DSP, ReplayGain, bitrate and bit-perfect status are unverified or unavailable in this bridge. No high-resolution FFT work was attempted.
- At narrow sizes the inherited orbit labels can approach the central mark. Long-run performance, device removal or switching, physical media keys and gestures, other audio devices, every supported codec and full egui workflow parity were not exercised. No independent acoustic fidelity measurement, penetration test, signed installer or release publication was performed.

## Changed files

| Area | Paths relative to the repository |
| --- | --- |
| Workspace | `Cargo.toml`, `Cargo.lock` |
| New host under `crates/aurelis-universe/` | `.gitignore`, `Cargo.toml`, `build.rs`, `tauri.conf.json`, `icons/icon.ico` from the existing mark, `src/main.rs`, `src/player.rs`, `src/protocol.rs`, `src/art.rs` |
| Shared controller under `crates/aurelis-app/` | `Cargo.toml`, `src/lib.rs`, `src/application/desktop.rs`, `src/player_controller.rs`, `src/windows_media.rs` |
| Engine under `crates/aurelis-core/` | `src/lib.rs`, `src/audio/playback.rs`, `src/audio/output.rs`, `tests/pipeline_tail.rs` |
| egui under `crates/aurelis-desktop/` | `Cargo.toml`, `src/media.rs` |
| UI under `ui/aurelis/` | `.gitignore`, `package.json`, `pnpm-lock.yaml`, `vite.config.ts`, `README.md`, `plans/phase-2-report.md`, `src/App.tsx`, `src/Universe.tsx` |
| Native UI under `ui/aurelis/src/native/` | `NativeApp.tsx`, `bridge.ts`, `native.css` |
| Components and demo data under `ui/aurelis/src/aurelis/` | `Analyser.tsx`, `Analysis.tsx`, `Cover.tsx`, `Immersive.tsx`, `NowPlaying.tsx`, `analyser-engine.ts`, `audio.ts`, `demo.ts`, `history.ts`, `library.ts`, `spectrum.ts` |
