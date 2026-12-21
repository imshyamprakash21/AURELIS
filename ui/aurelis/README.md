# AURELIS Universe

The [Phase 6 report](plans/phase-6-report.md) covers Listening DNA, local history controls and on-demand full-track analysis.

The [Phase 5 report](plans/phase-5-report.md) includes Windows captures, playback tests and performance measurements for the three Immersive presentations.

The [Phase 4 report](plans/phase-4-report.md) covers native spectrum calibration, timing, measured performance and Windows verification.

The [Phase 3 report](plans/phase-3-report.md) covers native music discovery, its library index, keyboard controls, verification screenshots and performance measurements.

The [Phase 2 report](plans/phase-2-report.md) documents the experimental **Windows player**. It uses the existing AURELIS Rust engine through Tauri 2 and WebView2. The [Phase 1 report](plans/phase-1-report.md) describes the original Figma Make import and standalone **browser demo**. The egui application remains available through `cargo run --release -p aurelis-desktop`.

## Windows player

Use Rust with the Windows MSVC toolchain, WebView2 Runtime, Node.js 22.12+ or 24 and Corepack. From the repository root in PowerShell, run the following commands. The first dependency install may require internet access.

```powershell
Set-Location ui/aurelis
$env:COREPACK_ENABLE_AUTO_PIN = '0'
corepack pnpm install --frozen-lockfile
corepack pnpm exec tsc --noEmit
corepack pnpm build:native
Set-Location ../..
cargo run --release -p aurelis-universe --features desktop --locked
```

For subsequent launches from the repository root, run `& .\target\release\aurelis-universe.exe`. After UI edits, rebuild `dist-native` with `corepack pnpm build:native` in this directory before rebuilding Rust. The executable embeds that build and runs without a web server.

Choose a local music folder after the opening. Select a track in **Library** to play it. Open **••• → Choose folder** to change libraries. AURELIS uses its existing per-library data, so avoid opening the same library for writing in both desktop apps simultaneously. In **Now Playing**, hover over the spectrum or focus it and use the arrow keys to inspect any of 120 measured bands. Shift with an arrow moves around one octave. Select **25 kHz** for the separate 40-band extended view. Bands need a full window of output samples, so the lowest bass fills last. The shaded area indicates frequencies unavailable at the output rate. Place a matching .elrc, .lrc or .txt beside a recording to load lyrics. Click a timed line to seek.

## Immersive playback

In **Now Playing**, select **Immersive** or press **I**. The Windows player enters native fullscreen. Press **1** for Celestial, **2** for Lyrical or **3** for Spectral. **V** cycles through them while the song continues. Use **F** to switch between fullscreen and windowed playback. **Esc** or **I** returns to Now Playing.

Move the pointer or press a key to reveal the controls. The sun button sets visual intensity. **Space** toggles playback, Left and Right seek five seconds, and Shift with Left or Right changes tracks. Focus the spectrum to inspect individual bands with the arrows. A focused slider uses its own arrow controls. The Windows reduced-motion preference suppresses drift and glints. Spectral shows the 120 measured bands on a −120 to 0 dBFS scale. The extended view remains available in Now Playing.

## Explore your music

Press `/` to search. Use Up and Down to focus a recording, Page Up and Page Down to browse results, and Enter to play the selection. Escape releases focus, then clears search. Click a planet to inspect it, double-click a song to play, or click the central mark to open Now Playing. Select a ringed album, artist constellation or genre cloud to browse its recordings.

Drag or swipe horizontally to rotate. Shift-drag or middle-drag to pan. Use the wheel, pinch or the zoom buttons to move closer. **Explore more** cycles through the library, including recordings with no retained play starts.

## Listening DNA and Analysis

Open **Listening DNA** or press **D**. The period selectors filter retained starts. Click an artist, genre star, time interval or milestone to inspect the contributing sessions. **History & privacy** opens the whole journal, including earlier starts with unknown durations. You can switch collection off, search, return to a recording in Universe or confirm clearing this folder’s history. On Windows, new sessions live in `%LOCALAPPDATA%\AURELIS\History`. Older records are imported from the library cache. Confirmed clearing also empties an existing original history file.

Open **Analysis** or press **A** for the selected track. **Analyse full track** starts a separate local scan. Click **Cancel analysis** to stop it. Hover over the finished spectrogram or focus it and use the arrow keys. Click or press Enter to seek during active playback. **Check file again** verifies the source contents before reusing a measurement. Results are held in memory until eviction or exit.

## Browser demo

After installing dependencies, run `corepack pnpm dev` in this directory and open [the local preview](http://127.0.0.1:5173/). For a production preview, run `corepack pnpm build` followed by `corepack pnpm preview` and open [port 4173](http://127.0.0.1:4173/). Both servers bind to loopback. Stop them with Ctrl+C.

The demo has eight fictional tracks, simulated playback and a 120-band animation. It has no access to the Rust player or your local library. Use **••• → Replay opening** to see the introduction again.

## Visual verification

- On a fresh browser profile, check the two intro quotes, comets and smooth handoff to the centered galaxy.
- Check revolving planets and hover transitions. Search songs, artists and albums with partial input.
- Open Now Playing via the central mark. Play, pause, seek, then activate Immersive and return to Universe.
- Check the spectrum frequency inspector, active lyric word/line, and text contrast in Listening DNA and Analysis. Compare with the Figma preview at the same viewport size.
