# AURELIS Universe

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

Choose a local music folder after the opening. Select a track in **Library** to play it. Open **••• → Choose folder** to change libraries. AURELIS uses its existing per-library data, so avoid opening the same library for writing in both desktop apps simultaneously. The Windows player uses the engine's 40 measured spectrum bands.

## Browser demo

After installing dependencies, run `corepack pnpm dev` in this directory and open [the local preview](http://127.0.0.1:5173/). For a production preview, run `corepack pnpm build` followed by `corepack pnpm preview` and open [port 4173](http://127.0.0.1:4173/). Both servers bind to loopback. Stop them with Ctrl+C.

The demo has eight fictional tracks, simulated playback and a 120-band animation. It has no access to the Rust player or your local library. Use **••• → Replay opening** to see the introduction again.

## Visual verification

- On a fresh browser profile, check the two intro quotes, comets and smooth handoff to the centered galaxy.
- Check revolving planets and hover transitions. Search songs, artists and albums with partial input.
- Open Now Playing via the central mark. Play, pause, seek, then activate Immersive and return to Universe.
- Check the spectrum frequency inspector, active lyric word/line, and text contrast in Listening DNA and Analysis. Compare with the Figma preview at the same viewport size.
