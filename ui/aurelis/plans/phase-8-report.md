# AURELIS · Phase 8 cinematic refinement

**Private Windows x64 review build 0.1.1 · 20 December 2026**

The private candidate is ready for review. Keep public distribution on hold. The EXE and MSI are unsigned. WebView2 connections and mixed frame and GPU results need further qualification. Physical audio and power-management tests remain open.

[Open the local comparison gallery](../../../private-builds/phase-8/review/index.html) · [Release hashes](../../../private-builds/phase-8/release/SHA256SUMS.txt) · [Verification records](../../../private-builds/phase-8/verification/)

The gallery contains 49 matched pairs and 14 additional captures, 112 PNGs in total. It opens offline. Select a view, switch between side-by-side and stacked layouts, or open a capture at full resolution. Images contain local artwork and listening test data. They stay under the ignored private build folder, outside the MSI, offline ZIP and Git history. The links in this report require the local workspace.

## Run and roll back

From Windows PowerShell, launch the verified standalone build with

```powershell
& "C:\Users\ASUS\OneDrive\Documents\AURELIS\private-builds\phase-8\release\aurelis-universe.exe"
```

Close any already running instance first. To use the previous portable candidate, close 0.1.1 and launch `private-builds\phase-7\release\aurelis-universe.exe`. For an installed downgrade, remove the newer MSI first and install the retained 0.1.0 MSI. Preserve a backup of user data. No storage migrations were introduced here. Restoring an executable does not rewind listening activity.

Work remained on `integration/figma-universe` at `3579bab8cbe39cb8b3fe764489a31816eeabc770`. The working tree already contained substantial uncommitted work from prior phases. HEAD by itself cannot reconstruct that baseline. Main remained at `f4c5c8cf3f34fa8c98aaba8e93c1075355d7ef10`. No branch switch, reset, commit, merge, push, certificate purchase or publication took place.

* `private-builds/phase-7/` was retained. Rechecked the 0.1.0 release hashes, all 156 files in the previous rollback manifest and its earlier executable, SHA-256 `2F618879AF802E653BB0F5CA17C848ECC368BEF6512E667D604F3F5BFF8EAEE6`.
* `private-builds/phase-8/baseline/` contains the starting status, HEAD, 174 verified source files, native web assets and a copy of the Phase 7 EXE, SHA-256 `77FA456FE1388439D1998A057086A2EE3DB4C5A2D3D1C1297DF236A29AEB46D3`.

## Visual audit and changes

Reviewed the local imported Figma prototype, its plan, the available phase briefs and Phase 1–7 engineering reports. The reference was the repository's approved import and earlier captures. There was no separate live Figma file comparison. Inspected the React, Tauri and Rust implementations before editing. The earlier handoff, orbit logic, spectrum inspector and real library drove the refinements.

| Area | Observation in the baseline | Change and verification |
|---|---|---|
| Opening | Skip could rewind to the identity stage. Planet captions appeared over empty space. The word and persistent symbol had conflicting fades. | Skip cancels pending stages and cleans up pending frames. A single mark follows the SVG slot. The word recedes separately. Planets and captions enter together, then navigation appears. The same skip probe now records stage 4 instead of stage 1. |
| Universe | Search moved the orbital origin away from the mark. Artist and genre paths lacked corresponding rings. Small labels competed with album rings. | Search contracts around the same centre and restores the previous camera. The field adds an artist path and aligns the outer group. Enlarged caption exclusion boxes to 156 × 40, reserved more album space and tightened hover and wheel behaviour. Adjusted cached dust, directional shading and atmosphere. Sampled visible captions had zero intersections. |
| Player | Credits were bottom-aligned beside the sleeve. The transport lacked separation. Secondary copy, axis numbers and low-level bars were hard to see. | Centred side-by-side credits, added a compact glass control surface and stronger play/pause contrast, separated source and output, increased type contrast and added track-credit transitions. Measured glyph colour was RGB 20,21,25 on a near-white surface. Kept the stacked player at taller sizes. |
| Lyrics and spectrum | The active words, surrounding lines and band readouts lacked hierarchy. The compact scale hid much of the signal at the test gain. | Cached line geometry with invalidation for a new line, font load and resize. Native timestamps still drive fill and seeking. The standard graph displays −100 to 0 dBFS, Spectral −120 to 0. Raw values and validity checks remain intact. Home, End and arrows inspect individual bands. |
| Immersive | Some fine environmental detail disappeared in the dark. The bright limb competed with the Spectral lyric. | Celestial retains the centred eclipse, illuminated filaments and track title. Lyrical uses the side limb and more visible context lines. Spectral moves the lyric away from the rim and keeps the large labelled analyser. The shader uses existing measured inputs and artwork colours. Controls share the shell's glass material. |
| Listening DNA | Small captions and weak feedback made the genre relationship hard to follow. | Focusing or hovering a star or a genre highlights the corresponding pair and shows its retained start count. Activation opens the journal. Tested focus on the Pop star and the privacy dialog with isolated history. The frontend suite also exercised time filters. |
| Analysis | The inspector needed navigation across long tracks and better explanations of peak estimates. | Added Home, End, Shift plus arrows, a linked reading description and a clearer crosshair. The report explains the effective peak method by sample rate. Measured source information remains separate from app gain, stream format and the unverified mixer and DAC. |
| Library and navigation | A lingering centre mark, white scrollbar and ambiguous shortcut buttons competed with track names. Escape could leave the menu open. | Suppressed the mark off-screen, added labelled Queue and Playlist actions, dark scrollbars, consistent focus styling and an Escape handler that restores focus. Verified all ten settings tabs at 1280 × 720 without horizontal section overflow. |

Shared typography, spacing, text contrast, surface, border, shadow, focus and timing tokens are scoped to the native shell. System reduced motion and the app override suppress decorative CSS animation. The timing fixture remains readable and progresses while music plays. No external fonts, wallpapers, synthetic spectrum, mood labels or changes to output processing were added.

## Measurement method

The visual runs used an instrumented Windows Tauri build from the corresponding local sources and native distribution. The test bridge could capture WebView2 frames and request window dimensions. It used a separate profile, folder, cache and history, disabled media-session ownership and capped test playback at 0.6% app gain. The shipping host contains no capture bridge. The real candidate and the retained EXE were separately smoke-launched.

The test library used 24 copied FLAC recordings. No matching lyric sidecars were found in the source folder. A clearly separate authored ELRC fixture beside the copied Maps recording tested timing. The text in captures is a test passage. No lyrics or word timings were synthesized in the application. Local test history grew over the runs, so counts, timestamps, music position and star positions can differ across paired images. Removed the 24 temporary FLACs after matching names, lengths and hashes to the originals.

The paired playback profile used the 190.11 s, 24-bit, 96 kHz stereo Maps FLAC, 1600 × 1000 physical pixels at 125% WebView2 scale and Intel Graphics through ANGLE D3D11. Each main scene was sampled for approximately 5.5 s. Analysis ran until results appeared. The intermediate pass included the analysis kernel and first visual pass. The final pass included reduced CSS property writes, input handling and contrast fixes. Timings are grouped by build, so they cannot isolate every individual CSS change.

### Playback and frame delivery

| Metric | Phase 7 baseline | Intermediate | Phase 8 final |
|---|---:|---:|---:|
| Full-track analysis in app, ms | 9,979 | 2,227 | 1,975 |
| Launch to test page load, ms | 2,491 | 1,694 | 1,319 |
| Native CPU, % of 16 logical processors | 1.66 | 0.75 | 0.64 |
| Native and WebView2 CPU, % | 8.45 | 6.70 | 6.54 |
| Sum of sampled 3D engines, mean % | 28.05 | 26.94 | 30.60 |
| Native peak private MiB | 20.4 | 22.9 | 26.1 |
| Process tree private MiB, mean / peak | 672.52 / 834 | 671.06 / 797 | 692.50 / 825 |
| Process samples / elapsed seconds | 21 / 40.1 | 18 / 30.64 | 20 / 31.08 |
| Observed dropped FFT blocks | 0 | 0 | 0 |

| WebView2 callback intervals in ms, p50 / p95 / p99 | Phase 7 baseline | Intermediate | Phase 8 final |
|---|---|---|---|
| Universe | 8.10 / 17.00 / 27.30 | 11.00 / 13.60 / 20.90 | 10.60 / 12.30 / 13.20 |
| Now Playing | 11.70 / 14.90 / 107.20 | 10.80 / 12.50 / 13.40 | 10.70 / 12.80 / 15.50 |
| Celestial | 11.50 / 14.50 / 20.60 | 10.70 / 12.40 / 13.90 | 10.70 / 15.00 / 19.20 |
| Lyrical | 11.70 / 14.80 / 20.80 | 11.00 / 12.70 / 15.00 | 7.90 / 15.50 / 20.80 |
| Spectral | 10.10 / 13.70 / 20.80 | 11.70 / 14.30 / 16.60 | 12.30 / 14.80 / 15.50 |
| Analysis | 10.10 / 13.10 / 17.60 | 11.40 / 13.00 / 13.90 | 7.50 / 15.30 / 20.90 |

The render budget now retains fractional time between refreshes and discards missed paints after suspension. Covered or hidden fields skip work. CSS writes are limited to colours, bass and RMS that the shell actually uses. Lyrics and shaders still receive measured features directly. The opening, energy ticker and normal field target up to 60 updates/s, with lighter work for reduced motion and economy. No adapter was forced.

**Frame recovery is partial.** Universe and Now Playing p95 improved. Celestial, Lyrical, Spectral and Analysis p95 worsened by 0.5, 0.7, 1.1 and 2.2 ms respectively versus this baseline. The earlier Phase 7 report's best 6.9 ms median was not consistently recovered. Average process memory and estimated GPU activity rose. Do not infer a GPU present rate from callback intervals or physical VRAM from private bytes. GPU engine percentages can overlap. Workload durations changed with the faster offline job. Startup order, filesystem cache and other machine activity can affect these short samples. Some gallery and launch checks overlapped compilation or packaging. More sustained, fixed-refresh trials are needed.

Separate Windows launches in previous / current / current / previous order reached a window handle in 1,474 / 691 / 128 / 223 ms with fresh profiles. All four responded and exited with code 0. The debug egui window became available at 3,693 ms, responded and closed with code 0. These are window creation observations. The opening itself runs longer.

### Offline analysis accuracy and limits

Instrumenting the original meter on the same recording attributed about 8.04 s of 9.97 s to feeding the combined EBU meter. FFT and moment calculation accounted for about 0.67 s. The new offline path retains ebur128 integrated loudness and range. On x86-64 with runtime FMA support, the peak filter computes adjacent interleaved samples together, retaining channel history and the reference filter's sample order. It uses a 48-coefficient Hann-windowed sinc, 4× interpolation below 96 kHz and 2× below 192 kHz. It checks the direct sample peak and flushes the tail separately. The existing meter remains the fallback on other CPUs and at 192 kHz. At 192 kHz the reported estimate has no additional oversampling. The application's 8–192 kHz mono/stereo analysis limits still apply.

The reference regression checks multiple irregular block sizes, channel counts, silence and a zero-padded tail against the existing precision meter. It includes 8, 44.1, 48, 88.2, 96 and 176.4 kHz on the accelerated machine. The 192 kHz route retains the original meter. An initial test compared only the delayed FIR result against a reference that includes the direct sample peak. The test now compares the same complete measurement used in the report. No tolerance was added.

On the isolated recording the accelerated pass took 2.13–2.30 s. Printed results agreed with the original meter, including −8.415193 LUFS integrated, approximately 0 dBFS sample peak, +0.430476 dBTP estimated true peak, −10.790527 dBFS RMS and the five frequency power totals. In-app uncached analysis improved by about 80% in the paired profile. A separate run demonstrated cancellation, recomputation in 1,894 ms and a verified cache hit in 117 ms. A concurrently loaded gallery run took 2,668 ms. These figures apply to this source and machine. There is no separate certification or bit-perfect playback claim.

### Regression evidence

* Rust formatting, strict Clippy across workspace targets with the desktop host, offline locked builds and 329 standard tests passed. Counts were 83 app, 211 core, 3 pipeline, 21 egui and 11 Universe. All nine opt-in cases were exercised, including the ten-minute output soak on the preserved pipeline, temporary Windows media session, two local Discord handshakes without publication and a hard-coded iTunes test query. The early soak preceded the offline meter change. The later Windows output tests used the updated workspace.
* TypeScript, native Vite build, browser prototype build and all 23 Node tests passed. Coverage includes real spectrum boundaries, ELRC clock behaviour, palette contrast, reactive decay, history, camera, grouping, widened collision boxes and fractional refresh scheduling. An early zoom clamp broke the existing camera limit assertion. The final clamp applies only to individual wheel gestures, with original camera bounds retained.
* Windows output tests exercised 44.1, 48, 88.2, 96 and 192 kHz FLAC. First observations were 79.7, 56.0, 77.3, 58.4 and 59.0 ms respectively. The longest progress interval across these five runs was 15.2 ms. No FFT drops were recorded. The pause test recorded 0 ns further position advance and at most 11.30 ms to the next frame after resume. The 600.56 s soak had a maximum sampled interval of 31.67 ms and zero FFT drops. Those counters do not establish audible continuity or physical device latency.
* Native captures exercised track changes, search, hover, zoom, replay, navigation, library, playlists, queue, settings, lyrics, extended and standard spectrum, three immersive modes, fullscreen toggles, DNA and laboratory. The 125% run returned to windowed mode. Keyboard tests verified Escape returns menu focus and / focuses search. The spectrogram reached its first and last bins, advanced 10 columns with Shift and sought into the selected interval on Enter. Reduced motion at 150% showed zero running CSS animations at the sample. One word's fill remained 0.540 over the paused interval and progressed after resume. End on the 44.1 kHz extended graph selected the final measured interval ending at 22,050 Hz. 23 and 25 kHz remain labelled and unavailable. Missing lyrics showed the fallback.
* Paired captures at 1280 × 720, 1920 × 1080, 1920 × 1200 and 2560 × 1440 used 100% WebView scaling. The main traversal used 125% and the reduced-motion check used 150%. The settled player had zero measured horizontal or vertical scroll overflow in those four standard layouts. Long lists and the laboratory scroll intentionally. No sampled overlap between visible captions was recorded. This used WebView2 scale overrides and physical window dimensions. It does not cover changing Windows display settings or moving between monitors. Contrast and focus checks were selective. A full screen-reader and WCAG audit remains open.
* Local indexing of 10,000 generated WAVs took 24.396 s cold and 1.104 s cached with no failures. At 50,000 synthetic rows the bounded field still used 640 stars and 18 bodies. Before → after load was 394 → 442 ms, heap 27.53 → 27.56 MiB, first search p95 15.66 → 16.52 ms, incremental search p95 21.10 → 19.98 ms and projection p95 0.103 → 0.151 ms. These small benchmarks ran during a build. Report the slower load, first search and projection as open variability.
* The paired profile observed zero established host TCP connections and up to two WebView2 connections to remote port 443. Another 67 samples restricted to the instrumented host and its children found zero established native connections, 15 samples without sockets, 34 with two and 18 with three WebView2 connections. Some were specifically associated with the WebView2 network service. Purpose, payload and attribution to application or runtime activity are unresolved. Phase 7 also observed descendant connections. Sampling does not exclude short connections, UDP or other network activity. No telemetry or new outbound integration was added. The live catalog regression test was a separate opt-in process.

## Private package and integrity

All of the following files are in `private-builds/phase-8/release/`. The production executable grew by 30,208 bytes from 13,140,480 bytes. The release script derives the new version from Cargo and checks it against the kit instructions. Packaging uses a separate Phase 8 output directory and retains the production upgrade identity.

| File | Bytes | Contents |
|---|---:|---|
| [aurelis-universe.exe](../../../private-builds/phase-8/release/aurelis-universe.exe) | 13,170,688 | Portable native host with locally embedded UI, unsigned |
| [AURELIS-0.1.1-x64.msi](../../../private-builds/phase-8/release/AURELIS-0.1.1-x64.msi) | 3,506,176 | Unsigned per-user installer |
| [AURELIS-0.1.1-offline-x64.zip](../../../private-builds/phase-8/release/AURELIS-0.1.1-offline-x64.zip) | 298,432,587 | Installer, instructions, Microsoft-signed WebView2 x64 runtime and runtime hash |
| aurelis.cdx.json | 138,502 | CycloneDX 1.5 with 287 components besides the host |
| THIRD-PARTY-NOTICES.txt | 622,466 | Dependency notices |
| LICENSE.txt | 1,086 | Project licence |
| SHA256SUMS.txt | 528 | Six SHA-256 digests |

```text
2DEC6406B09B7D4253C9B15D9FB428CAD97ED62AFC363D641E41CD6294D06EC4  AURELIS-0.1.1-offline-x64.zip
A1B1B235B8ED12DE4F1E24A764DCC7F7A6FA98E404382387F4119339043917DC  AURELIS-0.1.1-x64.msi
395757970801B76E5B74459BA5E78E4CD4AEAAD0C8C7CE100B7958C5849DE308  LICENSE.txt
360D8908022F4E822AC1A6D3E04EC93F8B3CCEC341A788AAE0F2E8B46D3A999A  THIRD-PARTY-NOTICES.txt
690E45C1187307951B6D84C583E083FBD16FFE621ACA93EF2BD759C3FBDD315A  aurelis-universe.exe
540DB0C05040A53BECFDFFA2F3351162DDA8E38293D4AA9C7C53AC0C62FB3E23  aurelis.cdx.json
```

Windows Installer administrative extraction matched all four installed files. All four ZIP entries matched, and Authenticode reported NotSigned on the EXE and MSI. WiX ICE91 warnings reflect the chosen per-user installation. An isolated test identity built from the same WiX template and common payload passed install 0.1.0, upgrade to 0.1.1, removal, previous-version reinstall and final removal. A direct downgrade returned 1603 with the expected newer-version message. Checked the test registry version, shortcut and application file. No real installed product was removed. This was a version-lifecycle test. The production installer was extracted without installing it over the user's application.

The inventory follows Windows runtime and Rust build dependencies plus production JavaScript packages. It excludes the separate Evergreen runtime, egui and test tooling. As in Phase 7, realfft 3.5.0 declares MIT without a standalone licence file in the packaged crate. Its declaration is in the notices. Retain a licence review and the unresolved Phase 7 security and hardware checks before any wider distribution. No fresh dependency security audit or certification was performed in this visual phase.

## Code and reproduction

The following changes are relative to the retained working tree, including files from Phase 3 onward that are still untracked by Git.

* Workspace version in `Cargo.toml` and `Cargo.lock`. Offline analysis in `crates/aurelis-core/src/audio/laboratory.rs` and new `laboratory/peak.rs`.
* Under `ui/aurelis/src/aurelis/` the affected files are `Opening.tsx`, `CenterSymbol.tsx`, `Analyser.tsx`, `NowPlaying.tsx`, `audio.ts`, `quality.ts` and `sky.ts`.
* Under `ui/aurelis/src/native/` the affected files are `NativeApp.tsx`, `LivingUniverse.tsx`, `field.ts`, `orbits.ts`, `Listening.tsx`, `Fingerprint.tsx`, `Laboratory.tsx`, `LibraryPanel.tsx` and new `refinement.css`.
* Test cases in `ui/aurelis/tests/quality.test.mjs` and `universe.test.mjs`. Packaging in `packaging/windows/Aurelis.wxs`, `INSTALL.txt`, `build.mjs` and `inventory.mjs`. The native audio output thread and shipping Tauri host source are unchanged.

The key regression and build commands below assume the repository root, installed Windows toolchain, cached Rust crates, Node 24, existing frontend dependencies, local WiX tools and the verified Microsoft runtime. Rebuilding creates new package hashes. Use the retained copies for review.

```powershell
Push-Location ui/aurelis
& .\node_modules\.bin\tsc.cmd --noEmit
& .\node_modules\.bin\vite.cmd build --mode native
& .\node_modules\.bin\vite.cmd build
node --test tests/*.test.mjs
node tests/universe.bench.mjs
Pop-Location
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --features aurelis-universe/desktop --locked --offline --jobs 4 -- -D warnings
cargo test --workspace --features aurelis-universe/desktop --locked --offline --no-fail-fast --jobs 4
cargo build --release -p aurelis-universe --features desktop --locked --offline --jobs 4
$env:WIX_TOOLS = (Resolve-Path 'target/phase7/wix/tools').Path
node packaging/windows/build.mjs --offline-kit
```

## Manual qualification still open

All boxes below remain unchecked. Automated capture and playback counters do not constitute physical listening or display sign-off.

- [ ] Use the ASUS precision trackpad with rotate, pinch, Shift-pan, horizontal seek, search, hover and double-click. Try rapid reversals and release during motion.
- [ ] Listen at a safe gain to known gapless tracks, dense peaks and silence. Check pause, seek, resume, switch, scan and full-track analysis during playback for glitches. Compare output independently before making any bit-perfect claim.
- [ ] Disconnect and reconnect a USB DAC, change the default endpoint and use Reopen default output. Confirm recovery, gain, rate, channel display, playback position and history.
- [ ] Sleep and wake during playback, pause and fullscreen. Check device restoration, ELRC position, display scaling, visual decay and that sleep time is excluded from history.
- [ ] Repeat fixed-refresh profiling on Intel Graphics and RTX 4050 with the same songs, scaling, window sizes and power plan. Measure presented frame intervals, CPU, GPU, memory and battery impact before deciding on adapter policy.
- [ ] Run overnight with auto-advance, mode changes, repeated artwork and large-library activity. Track memory, audio underruns, FFT drops, queue and actual listening duration.
- [ ] Observe network activity on a clean Windows account with integrations disabled. Separate the host, WebView2 services, runtime updates and optional features. Establish the purpose and data exposure of port 443 connections. Verify offline startup and playback with no network.
- [ ] Test OS scaling and monitor transitions at 100%, 125%, 150% and 200%, keyboard-only flow, Narrator, forced colours, long translations and long ELRC lines. Review the opening on a physical panel for any flash.
- [ ] Test clean offline installation with and without Evergreen, repair, an interrupted upgrade and actual earlier-version payloads in an isolated Windows account. Verify preserved copies of playlists, listening history and library data. Review licence omissions and signing readiness.

**Stop at Phase 8 for owner review.** No later phase or public release is authorized by this report.
