# AURELIS 8.1 · Founder review

**Private Windows x64 candidate 0.1.2 · 21 December 2026 · Unsigned**  
[Launchable executable](../../../private-builds/phase-8.1/release/aurelis-universe.exe) · [Before and after review](../../../private-builds/phase-8.1/review/index.html) · [Release hashes](../../../private-builds/phase-8.1/release/SHA256SUMS.txt) · [Verification files](../../../private-builds/phase-8.1/verification)

The brief lists nine corrections, including lyrics. All nine are covered below. Work stayed local on `integration/figma-universe`, on top of the existing uncommitted work at `3579bab8cbe39cb8b3fe764489a31816eeabc770`. Nothing was published, pushed or merged.

## Starting and reverting

Close any running Universe instance. In Windows PowerShell run

```powershell
& 'C:\Users\ASUS\OneDrive\Documents\AURELIS\private-builds\phase-8.1\release\aurelis-universe.exe'
```

The candidate is a standalone executable for a Windows system with the WebView2 runtime. No MSI or installation is required for this review. The staged executable has product version 0.1.2, size 13,225,984 bytes and SHA-256 `8A57B9CCF46100C1E27B9D7EFD940B59B75A2456E2EEC0ADFFEBCAC86AE975E6`. Windows returned `NotSigned`. The release copy launched, had a responsive window after five seconds and closed normally with exit code 0. Automated interaction tests used a separate instrumented host. No probe command, automation script, audio fixtures or music were added to the production bundle.

For rollback, close 0.1.2 and run

```powershell
& 'C:\Users\ASUS\OneDrive\Documents\AURELIS\private-builds\phase-8\release\aurelis-universe.exe'
```

The old 13,170,688-byte executable and its additional [snapshot](../../../private-builds/phase-8.1/baseline) both hash to `690E45C1187307951B6D84C583E083FBD16FFE621ACA93EF2BD759C3FBDD315A`. The entire Phase 8 release manifest matched. The independent 8.1 baseline includes the prior native frontend, Git state, executable and 177 verified source files. There was no storage migration. Reverting the executable preserves later listening activity.

## What changed and how it was checked

### 1 · A Universe for the whole library

The previous worker sampled a maximum of 640 entries for the distant field. It now emits one record for every index. Each catalogue row retains its native playback index. Small rim-lit planets occupy seeded concentric elliptical lanes, with separate faint, static dust. The field reserves the central mark, foreground artwork, captions and search space. It excludes visible foreground tracks from the distant drawing pass. A pointer identifies the title and artist. Choosing a small planet brings that exact index into focus, where artwork, relationship details and playback are available.

A viewport-based layer holds at least 200 slots or one recording per 2,700 CSS square pixels, whichever is larger. Layers can be cycled for large libraries. Search and Atlas address the whole index across layers. Up to 18 detailed foreground objects are retained for artwork, albums, genres and artists. There is no global truncation to the first layer. The compact view deliberately does not decode a cover for every distant object. The worker and Atlas still hold catalogue metadata in memory proportional to library size.

Automated checks verified one-to-one selectable positions for 191 and 192 tracks at five sizes, zoom limits, rotation and search. The native test reported 191 represented at rest, during zoom/rotation, during search and at 1280 × 720. A hit on a distant planet opened the corresponding recording. The large-catalogue tests covered disjoint layers and 50,001 entries.

**The count discrepancy** came from file types. The selected `OneDrive\Music\Flac eng` tree contained 190 FLACs, one AAC recording in M4A and one 2,997,542,044-byte MKV music video named `The Weeknd_ JENNIE_ Lily-Rose Depp - One Of The Girls (Official Video)(1080P_HD).mkv`. MKV is outside the current audio scanner's FLAC, MP3, AAC, M4A, Ogg and WAV allowlist. Artwork, sidecars and application data do not count as recordings. A read-only survey found no discovery errors and decoded the first PCM chunk of **all 191 supported files**. The MKV was left untouched. This verifies initial decoding only. Later samples can still contain errors.

### 2 · Centre lock

Removed translation state and Shift-drag, Shift-wheel and Shift-arrow pan routes and hints. The opening still hands off to the centre. Thereafter the native mark uses the viewport midpoint and the orbit model rotates and scales around that point. Instrumented DOM checks at rest, after zoom and rotation, in search, after Locate and at HD measured less than 0.001 CSS pixel of centre error. The camera tests still cover the original 0.72–1.85 zoom limits.

### 3 · Acoustic Observatory

The idle view combines the source and output readouts with the live native power spectrum and one full-track analysis action. The completed view uses the measured source spectrogram, pointer and keyboard inspection, click-to-seek, frequency distribution, loudness, peak, dynamics, stereo and integrity panels. The stream and file have different measurement points. The live analyser sees consumed post-gain output. Offline measurements use decoded source PCM and the existing worker. The existing file identity and algorithm validation still gate native cache reuse. Up to eight recent IDs request revalidation on a return visit. Progress and cancellation remain available during scanning.

In WebView2 an active analysis cancelled, the next analysis finished, and a subsequent validation returned a verified cache hit in 79 ms. Captures include the running state, completed map, inspector and signal path. Full-track DSP and its documented Phase 6–8 limitations are unchanged. No measurements are inferred for tracks that have not been analysed.

### 4 · Star Atlas

The primary Library uses the already validated native catalogue stream, a continuous virtualized list, a 66-pixel row pitch, four rows of overscan on each side, and small artwork requests capped at 24 indices. The existing thumbnail cache holds up to 72 entries. All Recordings, Albums, Artists, Genres, Recently Added, Playlists and Play queue are accessible. Album groups include ownership. Filtering searches title, artist, album, album artist and genre. The alphabetical strip jumps to the corresponding sorted range. A legacy paged recovery view remains available on index failure.

A full virtual scroll collected 191 unique playable indices from 0 through 190. This scan grouped into 147 albums, 103 artists and 50 genres, including unknown-tag buckets. Tests exercised album drill-down, alphabetical jumps, reverse sorting, filtering, exact Locate, queue addition and playlist creation and addition in an isolated copy. Recently Added orders persistent numeric index IDs newest first. The application has no trustworthy historical import dates. IDs acquired in one scan reflect discovery order, and rebuilding the cache can change that order.

### 5 · Precision spectrum

The 120 existing logarithmic intervals from 20 Hz through 20 kHz are unchanged. Three additional explicit intervals cover 20–21, 21–22 and 22–23 kHz. This makes **123 native measurements** in the default standard and immersive spectrum. Axis placement follows those boundaries, with a logarithmic region and three equal-width upper columns. The optional earlier 40-band view through 25 kHz remains available. The default does not stretch its values.

The existing bounded multiresolution worker integrates calibrated windowed bin power in each new interval using fractional bin overlap. The audio output callback is unchanged. The IPC payload carries current and peak levels in tenths of dBFS, referenced to a full-scale sine. A half-amplitude sine should measure −6.0206 dBFS. The inspector also shows interval edges, geometric centre, acoustic region, peak and available bin/window resolution. Leakage at shared boundaries distributes tone power across neighbors. The 20 kHz regression now checks their combined power. The new upper edge is tested at 23 kHz.

Both stream and original source must allow the entire interval at or below Nyquist. Unavailable levels and peaks use a sentinel. Unknown source rate also suppresses the measurements. A 44.1 kHz file supports 122 full intervals through 22 kHz. The 22–23 kHz band remains unavailable even on a faster stream. Neither playback nor the analyser reconstructs missing ultrasound. A measurement within the display floor reads ≤ −120 dBFS. Low frequencies still require long windows after a seek.

Release tests swept 614 eligible band centres over the five rates, with a worst error of 0.379 dB. Both standard and immersive End-key inspections reported 22,494.44 Hz for 22–23 kHz at a 96 kHz output. The 44.1 kHz fixture reported unavailable. Separate Rust tests cover upsampling, missing rate, warm-up, reset, silence and extended slots.

### 6 · Encoding policy

The previous native presentation promoted either an increased depth or an increased sample rate independently. The player and Observatory now apply the same conservative rule to codec parameters reported by the media parser. The label describes the **stored encoding and resolution**. FLAC can contain an earlier lossy transcode. Neither the label nor the signal path certifies provenance, original master quality or bit-perfect output.

| Display | Rule |
| --- | --- |
| Lossy | MP3, AAC, Vorbis or Opus |
| CD Resolution Lossless | FLAC, PCM or ALAC with 16-bit depth and 44.1 kHz rate |
| Hi-Res Lossless | One of those lossless encodings, at least 24 bits and strictly above 48 kHz |
| Lossless | Remaining recognized lossless combinations with known positive rate and depth, including 24-bit 44.1 and 48 kHz |
| Unverified | Unrecognized codec or missing required lossless properties |

The real index held 42 FLACs at 16/44.1, 93 at 24/44.1, 41 at 24/48, four at 24/88.2, eight at 24/96 and two at 24/192, plus one AAC at 48 kHz. Controlled native playback checked ten files across FLAC, WAV/PCM, MP3, AAC/ADTS, AAC/M4A and Ogg Vorbis. MP4 channel count was unavailable from the fixture's source metadata and stayed blank. Missing properties and unrecognized codecs were also covered by policy tests. ALAC and Opus are recognized labels without new playback support or fixture verification.

### 7 · Now Playing

The left column combines the original square sleeve, title, artist, album and glass transport. Timed lyrics and Import Lyrics occupy the centre. The right rail separates source and application stream details and uses a tighter single-column layout on short displays. The bottom spectrum spans the player and still expands. The HD player, grid and metadata rail each measured zero vertical overflow on the checked track. QHD and standard captures also had no horizontal overflow. Long filenames and devices can wrap or scroll.

### 8 · Living artwork

The native immersive compositions use the actual square sleeve over a muted environmental layer drawn from the artwork and cached palette. Celestial uses larger artwork and restrained particles, Lyrical prioritizes the synchronized text with a separate smaller sleeve, and Spectral places the sleeve above the measurement field. Planar translation and uniform scale preserve aspect and image geometry. Bass affects scale, mids shift reflected light and depth, highs affect highlights and dust, RMS sets environmental strength, and transients add a bounded reflection. The existing envelope follows pause and silence. Reduced motion suppresses movement. No synthetic beat stream or new audio processing was added.

The automated host entered all three views, toggled native fullscreen and windowed modes, changed intensity to zero and restored it, and showed actual artwork on a track change and return. Generated fixtures also exercised the missing-cover and missing-lyrics paths in Now Playing. Static captures cannot assess perceived smoothness, visual comfort or every sleeve's composition.

### 9 · Local lyrics

The original Rust parser and native clock remain authoritative. Exact adjacent ELRC/LRC, doubled extensions and audio-extension sidecars are checked, followed by dedicated local or sibling `lyrics` folders. Where the exact filename differs, a bounded directory pass requires a matching tagged artist prefix and title suffix after punctuation and case normalization. Multiple matches are rejected. Text in ID3, MP4 and Vorbis-style tags is read on demand using the bounded media probe before the adjacent plain-text fallback. There is no remote lyric lookup. Name matching cannot guarantee that different editions use identical timings.

Import Lyrics accepts UTF-8 LRC/ELRC up to 256 KiB through a local picker. Native validation rejects empty content, NULs, excessive size and imports without valid timestamps. Only text and the current index cross the existing generation-checked control channel. The last eight manual imports are session-local and clear on library generation change or exit. The action never writes to music or sidecars. Standard line timing stays line-level.

A read-only survey of the original 191 tracks found **25 synchronized, 15 plain and 151 without detected lyrics**, with zero read errors. Controlled tests recovered embedded timestamps from MP3, M4A, Ogg and FLAC. The native player also loaded an artist/album-prefixed sibling ELRC with 86 timed lines and 314 segments. Input injection through the real file change handler verified an ELRC import with two timed segments. The physical OS picker and human lyric alignment review remain open. Maps screenshots use a separate test-only ELRC fixture in the isolated copy, excluded from the survey counts.

## Performance comparison

The first baseline profile ran at a different refresh cadence and was discarded for timing comparisons. I rebuilt a control from the retained 0.1.1 Rust sources and bundled frontend. Both builds ran twice in the same instrumented WebView2 environment, Intel Graphics via ANGLE/D3D11, 16 logical processors, 1280 × 800 CSS pixels at 125% before fullscreen. Each run used the same isolated 191-recording library and 24-bit/96 kHz FLAC. Universe, Now Playing, Celestial, Lyrical and Spectral each ran for about 5.5 seconds. The host capped test gain at 0.006 and logged transport progress. No such cap or probe is in the private executable.

| Playback metric | 0.1.1 runs | 0.1.2 runs |
| --- | --- | --- |
| Time from process launch to WebView load event | 1,180 / 435 ms | 414 / 399 ms |
| Host CPU, percent of machine | 0.27 / 0.29 | 0.30 / 0.34 |
| Host plus WebView2 tree CPU, percent of machine | 4.01 / 3.03 | 3.28 / 3.61 |
| Mean process-tree working set, MiB | 977 / 995 | 1,022 / 1,025 |
| Peak sampled tree working set, MiB | 1,140 / 1,066 | 1,103 / 1,192 |
| Mean summed Windows GPU engine counters | 31.12 / 48.64 | 45.38 / 45.07 |
| Dropped FFT blocks / backward position steps | 0 / 0 in both runs | 0 / 0 in both runs |
| Subsequent uncached Maps analysis | 926 / 924 ms | 905 / 886 ms |

CPU and memory sampling spans Universe start through Spectral end, excluding the transition to offline measurement. A WebView child CPU counter reset during one later transition, which would understate CPU if included. Each playback interval had 14–17 process samples with monotone accumulated counters and 479–481 playing-position samples. The [calculation script](../../../private-builds/phase-8.1/verification/playback.cjs) and raw traces are included. The Windows GPU counter sum can combine engines and is only a workload indicator. Summed working sets can count shared pages more than once. The first control launch is a cold-start outlier. The load event precedes library readiness.

**Interpretation.** CPU ranges overlap. Across these short runs the new build averaged about 38 MiB more tree working set. The catalogue now retains complete lightweight records in the UI in addition to the worker. The tests do not isolate allocation sources. GPU counters varied considerably. These measurements cannot demonstrate battery savings, a startup speedup or stability over a long WebView session.

| WebView animation-frame intervals, milliseconds | 0.1.1 p50 / p95 / p99 | 0.1.2 p50 / p95 / p99 |
| --- | --- | --- |
| Universe | 16.7 / 16.9 / 17.0–17.2 | 16.7 / 16.9 / 17.0–17.3 |
| Now Playing | 16.7 / 16.9 / 17.2–17.3 | 16.7 / 16.9 / 17.1–17.2 |
| Celestial | 16.7 / 16.9 / 17.0–17.3 | 16.7 / 16.9–17.0 / 17.1–17.2 |
| Lyrical | 16.7 / 16.9 / 17.0–17.3 | 16.7 / 16.9 / 17.0–17.2 |
| Spectral | 16.7 / 16.9 / 17.0–17.3 | 16.7 / 16.9 / 17.1 |
| Full-track analysis transition | 16.7 / 16.8–16.9 / 16.9–17.2 | 16.7 / 16.9–17.1 / 33.5–49.9 |

The analysis transition showed a real frame-time regression in these captures. The short 53–57-frame interval makes p99 close to the slowest frame. The live spectrum is unmounted and the interactive map is mounted in this interval. Attribution requires a longer trace. These are requestAnimationFrame intervals, which include callbacks between adaptive rendering updates. They do not measure physical scanout or guarantee a unique rendered frame per callback.

At 50,000 generated catalogue rows the Node benchmark retained 50,000 distant entries and 18 detailed objects. It measured 207.5 ms load, 31.31 MiB heap delta, 11.09 ms first-search p95, 10.99 ms incremental p95 and 0.061 ms foreground projection p95. The projection microbenchmark excludes distant drawing and WebView compositing. The prior phase reported 27.56 MiB heap for a sampled field under different build load. Windows indexing of 10,000 generated WAVs took 14.166 seconds cold, 0.660 seconds cached, with no failed additions. The 50,000-row result is synthetic.

## Audio and regression evidence

| Verification | Result |
| --- | --- |
| Workspace formatting and Clippy with desktop feature, all targets, warnings denied | Passed |
| Standard Rust suite | 332 passed, comprising 83 app, 213 core, 3 pipeline, 21 egui and 12 Universe |
| Explicitly run opt-in tests | 11 passed separately, including the two new format and read-only survey tests |
| TypeScript, native Vite, browser prototype Vite | Passed |
| Node tests | 28 passed |
| Release spectrum tests | 9 passed, including full centre sweep, boundaries and missing-rate handling |
| Native UI | 13 before/after pairs plus 14 supporting captures in the private gallery |
| Windows transport and media session | Pause position advance 0 ns, maximum resume to next frame 32.12 ms. Temporary media-session pause and seek passed. |
| Windows output soak | 600.012 seconds of playback over 626.6 seconds wall time, repeated nine-second test files, zero dropped analysis blocks. Longest observed progress interval 98.38 ms during concurrent builds. |

The nine existing opt-in tests include five pipeline tests, Windows media control, two local Discord connection handshakes without publication and the pre-existing fixed public iTunes artwork test. The latter ran only in the test process. No lyric service or telemetry was added. Network sampling during playback observed up to two established WebView2 TCP connections on remote port 443, zero in the native host. Attribution and contents were not established. Runtime networking remains a review item from Phase 8.

| Source and stream | First analysis value | Full eligible set | Largest centre error | Worker time / real time |
| --- | --- | --- | --- | --- |
| 44.1 kHz | 84.4 ms | 3.133 s | 0.279 dB | 0.24% |
| 48 kHz | 71.5 ms | 2.873 s | 0.379 dB | 0.49% |
| 88.2 kHz | 100.3 ms | 3.141 s | 0.279 dB | 0.66% |
| 96 kHz | 91.0 ms | 2.890 s | 0.379 dB | 0.69% |
| 192 kHz | 74.5 ms | 2.864 s | 0.379 dB | 1.31% |

All five Windows FLAC fixtures opened matching-rate stereo streams and reported zero FFT drops. Worker cost is elapsed time for 15 seconds of generated PCM in an optimized microbenchmark. Analysis warm-up and polling intervals are distinct from sound reaching the listener. The soak cycled files by reopening the engine. It cannot establish gapless transition quality, absence of audible glitches or driver stability on every device.

### Scope and follow-up

- Verification was automated plus inspection of native captures. Physical listening, manual OS file selection, real-word sync judgments, external DAC removal, sleep/wake, NVIDIA performance, extended thermal behaviour and hands-on accessibility testing were outside these runs.
- The original 0.1.1 installer was retained and verified. This standalone correction does not include a new installer, signing or an installer upgrade test. The local CycloneDX inventory contains 287 dependencies. The packaged realfft 3.5.0 crate still declares MIT without a standalone license file. Its declaration is retained in the notices.
- Existing unit tests covered history, ELRC and the egui fallback. No new manual walkthrough of egui was performed. Review the Universe navigation, long device labels, lyric timing, cache behaviour, memory use and the analysis transition on the target device before distribution.
- The existing output engine, persisted history format and playlist storage format were left intact. Library actions that write data ran only against copies. The 193 temporary files from the media tree and seven timing sidecars were removed after checking each SHA-256 against the original. No actual user media, playlists or history were changed by the tests.

## Files and reproducibility

Compared with the pre-correction snapshot, 28 files changed and seven implementation or test files were added. The prior phases' uncommitted work remains present. The following paths are relative to the repository root. This report is an additional file.

- `Cargo.lock`
- `Cargo.toml`
- `crates/aurelis-core/src/audio/metadata.rs`
- `crates/aurelis-core/src/audio/spectrum.rs`
- `crates/aurelis-core/src/library/lyrics.rs`
- `crates/aurelis-core/tests/mixed.rs`
- `crates/aurelis-core/tests/pipeline_tail.rs`
- `crates/aurelis-universe/src/player.rs`
- `crates/aurelis-universe/src/protocol.rs`
- `packaging/windows/Aurelis.wxs`
- `packaging/windows/INSTALL.txt`
- `packaging/windows/build.mjs`
- `packaging/windows/inventory.mjs`
- `ui/aurelis/src/aurelis/Analyser.tsx`
- `ui/aurelis/src/aurelis/CenterSymbol.tsx`
- `ui/aurelis/src/aurelis/Immersive.tsx`
- `ui/aurelis/src/aurelis/NowPlaying.tsx`
- `ui/aurelis/src/aurelis/analyser-engine.ts`
- `ui/aurelis/src/aurelis/encoding.ts`
- `ui/aurelis/src/aurelis/measurements.ts`
- `ui/aurelis/src/native/Atlas.tsx`
- `ui/aurelis/src/native/Laboratory.tsx`
- `ui/aurelis/src/native/LibraryPanel.tsx`
- `ui/aurelis/src/native/LivingUniverse.tsx`
- `ui/aurelis/src/native/NativeApp.tsx`
- `ui/aurelis/src/native/atlasRows.ts`
- `ui/aurelis/src/native/bridge.ts`
- `ui/aurelis/src/native/depth.ts`
- `ui/aurelis/src/native/field.ts`
- `ui/aurelis/src/native/founder.css`
- `ui/aurelis/src/native/gravity.ts`
- `ui/aurelis/src/native/orbits.ts`
- `ui/aurelis/tests/atlas.test.mjs`
- `ui/aurelis/tests/audio.test.mjs`
- `ui/aurelis/tests/universe.test.mjs`

The installed toolchain and cached dependencies are required. Run from the project root in PowerShell.

```powershell
Push-Location ui/aurelis
& .\node_modules\.bin\tsc.cmd --noEmit
node --test tests/*.test.mjs
node tests/universe.bench.mjs
& .\node_modules\.bin\vite.cmd build
& .\node_modules\.bin\vite.cmd build --mode native
Pop-Location
cargo fmt --all -- --check
cargo clippy --workspace --features aurelis-universe/desktop --all-targets --offline --locked --jobs 4 -- -D warnings
cargo test --workspace --features aurelis-universe/desktop --locked --offline --no-fail-fast --jobs 4
cargo test --release -p aurelis-core --offline --locked --lib audio::spectrum -- --nocapture
cargo build --release -p aurelis-universe --features desktop --locked --offline --jobs 4
Get-FileHash -Algorithm SHA256 .\private-builds\phase-8.1\release\aurelis-universe.exe
```

The mixed-format tests use `AURELIS_MIXED` for generated files and `AURELIS_SURVEY` for a read-only audio directory. The reference generator in the verification folder uses test-only imageio-ffmpeg and Mutagen. Windows FLAC tests use `AURELIS_TEST_FLACS` as a semicolon-separated list of file paths and `AURELIS_SOAK_SECONDS` for soak length. The smoke test and interactive WebView tests are separate from the ordinary Cargo suite. The private gallery and raw measurements are local and excluded from Git.
