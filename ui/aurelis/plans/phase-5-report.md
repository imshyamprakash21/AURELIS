# AURELIS Phase 5 · Immersive Music Experience

**19–20 December 2026 · Windows 11 · Local review build on `integration/figma-universe`**

The three presentations share one native transport, a persistent lyric timeline and an artwork-driven sky. Only the arrangement and visual response change. Phase 5 leaves the Rust audio output, decoder, library, queue, analysis and ELRC parser intact. The Tauri main window gained the two permissions to query and set its fullscreen state. No new dependencies, audio commands or external services were added.

## Launch and controls

Close any earlier Universe window first. The existing single-instance guard permits one playback owner. Run the following in PowerShell.

```powershell
& 'C:\Users\ASUS\OneDrive\Documents\AURELIS\target\release\aurelis-universe.exe'
```

Choose a local folder and start a song. Select **Immersive** in Now Playing or press **I**. Windows enters native fullscreen and restores the previous window state on exit. The player remembers the last presentation and intensity locally.

| Control | Action |
| --- | --- |
| 1, 2, 3 | Celestial, Lyrical, Spectral |
| V | Cycle presentations |
| F or F11 | Switch between fullscreen and windowed Immersive |
| I, Esc or the close icon | Return to Now Playing. Escape dismisses an open setting or active band inspection first. |
| Space | Play or pause. Focused buttons retain their normal keyboard action. |
| Left or Right | Seek five seconds. Shift changes tracks. Focused sliders and the spectrum use their own keys. |
| Tab and Shift+Tab | Move between controls. Focus the plot and use Left or Right to inspect a band, or Shift with an arrow to step twelve. |
| Sun icon | Set visual intensity between 0 and 100%. Default 72%. |
| Pointer or keyboard activity | Reveal the floating glass transport. It fades after 3.5 seconds of inactivity. |

## Native screenshots

The images below are PNG captures of WebView2 in an isolated verification build with the production frontend, native playback and real local cover art. The first recording is a 24-bit, 48 kHz FLAC. I supplied an original timed text fixture beside a test copy to make line changes, partial word fill and instrumental gaps reproducible. **The text is test material and does not represent the recording’s lyrics.** The player reads the user’s actual sidecars. No recordings or test lyrics were bundled into the release.

### Celestial

A ringed planet eclipses a small light source. Inclined particles move on either side of the limb, with the back arc hidden by the planet. A narrow line of synchronized text sits below the title.

![Celestial presentation during native playback](phase-5/celestial.png)

### Lyrical

The planet moves to the edge. Large typeset lines follow the playback position. The active word fill uses the source timestamp boundaries. The dimmer text and left margin protect readability over the artwork colors.

![Lyrical presentation using the timing fixture](phase-5/lyrical.png)

### Spectral

The horizon rises above the graph. All 120 Phase 4 bands stay independent. The taller graph spans −120 to 0 dBFS so a quiet recording at low app gain remains inspectable. Now Playing retains its −72 dBFS floor and separate extended range.

![Spectral presentation with keyboard inspection](phase-5/spectral.png)

Additional captures show [the minimum window size](phase-5/compact.png), [a different album palette without a sidecar](phase-5/artwork.png) and [a silent file without artwork or lyrics](phase-5/missing.png).

## How it works

- The WebGL2 renderer generates a three-channel cloud texture once per context, then samples it with gentle spatial movement. The shader calculates the disk, grazing light, flare and ring intersections. A second draw places 3,400 point sprites. Decorative geometry has no measurement meaning. A CSS silhouette remains available when WebGL is unavailable.
- The Phase 4 analysis frame supplies the short-window bass, midrange and high-frequency RMS amplitudes, hop RMS and transient intensity. Bass expands the corona, mids brighten the stream, treble lights particles, RMS sets drift and transients add a small local glint. Each response has bounded attack and release. Silence and pause send the targets toward zero. Reduced motion freezes drift, suppresses glints and removes spatial transitions. No mood, tempo or emotion labels are inferred.
- The 96-entry palette cache stores color triples keyed by scan generation, track and artwork size. It releases entries on a new scan. Palette extraction uses a 24 × 24 sample of the received image. Highlight and shadow limits keep dark, pale and monochrome artwork usable. The renderer follows the existing smooth palette interpolation. Missing artwork uses a warm neutral fallback.
- One lyric component stays mounted through mode switches. A line click calls the native seek command. Explicit empty lines and ELRC end markers mark rests. Plain lyrics stay readable, line-only lyrics remain line timed, and missing text has a dedicated fallback. The clock uses native frame positions and transport updates with the existing revision guards. The lyric view caches its DOM references and updates word fill directly.
- The [Phase 4 analyser](phase-4-report.md) remains the sole spectral source. The inspector exposes geometric center, exact band limits, acoustic region, current and peak dBFS, bin spacing and window duration. Incomplete windows, above-Nyquist bands and insufficient resolution retain their availability states. The lowest bands still need roughly 2.7–3 seconds of samples after a seek. Visual intensity leaves measured levels unchanged.
- The sky is capped at 1.44 million pixels, with a target of 36 updates/s in Celestial and Lyrical, 24 in Spectral and 15 with reduced motion. The Spectral plot updates separately at up to 48 Hz, or 24 Hz with reduced motion. The existing native channel remains capped at 20 analysis messages/s and four outstanding messages. No raw audio crosses into the renderer.
- The hidden Universe retains the camera and search state across Now Playing. Its renderer and global keyboard listener sleep while covered. The existing opening sequence and planet projection code are unchanged.

## Playback measurements

The test host used an Intel Core 7 240H with 16 logical processors. WebView2 reported **ANGLE on Intel Graphics via Direct3D 11**. The RTX 4050 was present but was not the renderer for this run. Fullscreen measured 1,536 × 960 logical pixels, captured at 1,920 × 1,200. The compact test used 960 × 640 logical pixels, captured at 1,200 × 800.

The isolated release build played a local FLAC with visual intensity at 100% and app volume at 1%. Each steady interval lasted 8.5 seconds after a 1.22-second settling period. A separate phase switched presentations fifteen times at roughly 375 ms intervals, with two fullscreen changes. No screenshots were taken during profiling.

| Presentation | WebView callback p50 / p95 / p99, ms | Sky draw interval p50 / p95 / p99, ms | CPU mean | 3D engine mean | Private memory mean / peak |
| --- | --- | --- | ---: | ---: | ---: |
| Celestial | 6.9 / 7.1 / 7.6 | 27.8 / 28.2 / 28.7 | 3.04% | 32.00% | 755 / 805 MiB |
| Lyrical | 6.9 / 7.2 / 8.1 | 27.8 / 28.2 / 29.1 | 2.87% | 38.45% | 610 / 616 MiB |
| Spectral | 6.9 / 7.2 / 7.7 | 41.7 / 42.2 / 42.6 | 2.19% | 42.28% | 665 / 669 MiB |
| Rapid switching | — | — | 6.81% | 50.63% | 793 / 851 MiB |

The WebView figures use 1,224 successive requestAnimationFrame intervals per mode. Sky figures use 306, 305 and 203 intervals between WebGL sky submissions. These measure scheduling, with deliberate throttling of background work. They cannot determine physical display presentation times. Windows process counters covered the release test host and six WebView2 processes. CPU is process CPU time divided by wall time and 16 logical processors. The GPU column sums matching per-process 3D-engine utilization samples. It is specific to those processes and engines. Private memory is the sum of private bytes, excluding shared pages and separate VRAM. There were 8, 9, 8 and 5 samples respectively at roughly one-second intervals. Startup and background activity can affect the short comparisons.

The first run used a per-frame procedural cloud calculation and an unthrottled spectrum canvas. Mean 3D engine readings were 57.01%, 56.38% and 67.97% respectively. After caching the cloud field and limiting redraws they were 32.00%, 38.45% and 42.28%. The comparison covers the combined changes. The profile preceded final keyboard focus, slider and inactivity refinements.

**Audio continuity.** In the optimized switch test the displayed clock advanced 5.65 seconds over 5.67 seconds of wall time. The native log showed 91 consecutive analysis messages during switching, one playback revision, nonzero RMS, zero reported dropped analysis blocks and a longest observed message gap of 64 ms. Across the three steady modes, 409 messages showed the same revision and no reported analysis drops. The release pipeline tests also opened 44.1, 48, 88.2, 96 and 192 kHz FLAC files on matching stereo streams without reported analysis drops. Eight pause cycles showed zero position advance after pause and a maximum 9.36 ms wait for renewed frame progress.


## Verification and limits

| Check | Observed outcome |
| --- | --- |
| Native release integration | Three presentation buttons, keyboard selection, cycling, inspector focus recovery, intensity, volume, idle hiding and wake-up, native fullscreen, windowed playback and exit passed. The same lyric scroll node survived presentation changes. |
| ELRC and LRC | In the final test the partially filled third word stayed at 0.883 while paused at 8.95 seconds. Clicking a line sought to 14 seconds. Word fill advanced on resume, and a seek to 25 seconds selected the explicit rest. Standard lines have no word nodes. |
| Spectral | The inspector reported 650.92 Hz, edges 632.46–669.93 Hz, mids, 11.719 Hz/bin and 85.3 ms. One observation read −66.2 dBFS and a −45.4 dBFS peak. Peak toggle and cleared windows on seek passed. |
| Artwork and recovery | Switched between three real FLAC copies and a silent WAV, checked the changing palette, absence of stale art and text, then stepped back to the original track and its sidecar. |
| Reduced motion | [WebView2 capture](phase-5/reduced.png). An initial run found playback paused during inspection. The cause was not established. A rerun and a final release check with reduced motion forced in the isolated WebView and app gain at zero confirmed the media query, suppression of spatial transitions, advancing native clock, spectrum inspection and exit. |
| Regression coverage | The opening accepted keyboard handoff, Universe found Moonlight and retained the search on return. Now Playing restored the earlier 40-band extended selection and switched back to 120. The browser demo and native bundles built. |
| Rust | 316 standard tests passed across the workspace, including 21 egui and 8 Tauri host tests. Four opt-in Windows tests passed separately for audio output, pause and resume, five FLAC rates and media-session control. The unrelated live Discord and iTunes checks stayed off. |
| Frontend | All 18 tests passed, including six new checks for preferences, three poses, palette cache limits and contrast, feature routing, decay and reduced motion. TypeScript and both production bundles passed. |
| Build | Rust formatting, strict all-target Clippy, debug workspace build, optimized Windows player and Git whitespace checks passed. The final test and production hosts referenced the same native JS bundle. |

These are automated Windows results. The desktop automation helper could not connect, so a separate instrumented player drove its own WebView2 controls, collected statistics and captured its rendering surface. I inspected the resulting images. No physical listening, external loopback, speaker-latency measurement, high-speed display recording, long soak, battery comparison or direct RTX 4050 run was performed. The metrics support continuous native progress during the test. They cannot rule out every audible dropout. Test recordings and profiles were isolated from the original library. The instrumentation is absent from the production executable.

## Repeatable project checks

Use the repository root with installed frontend dependencies and cached Rust crates. The Windows tests require the interactive media service and default output. Set `AURELIS_TEST_FLACS` to a semicolon-separated list of local FLAC files over four seconds long before the optional playback test. The screenshot and counter runs used temporary instrumentation.

```powershell
Push-Location ui/aurelis
& .\node_modules\.bin\tsc.cmd --noEmit
& .\node_modules\.bin\vite.cmd build --mode native
& .\node_modules\.bin\vite.cmd build
node --test tests/*.test.mjs
Pop-Location
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --features aurelis-universe/desktop --locked --offline --jobs 4 -- -D warnings
cargo test --workspace --features aurelis-universe/desktop --locked --offline --jobs 4
cargo build --workspace --features aurelis-universe/desktop --locked --offline --jobs 4
cargo test --release -p aurelis-core --locked --offline --test pipeline_tail windows_ -- --ignored --nocapture --test-threads=1
cargo test -p aurelis-app --locked --offline windows_dispatches_pause_and_seek_to_our_session -- --ignored --nocapture --test-threads=1
cargo build --release -p aurelis-universe --features desktop --locked --offline --jobs 4
```

Phase 5 ends here for review. No push or merge was performed.
