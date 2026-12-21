# AURELIS Phase 4 · Precision Audio Intelligence

**19 December 2026 · Windows · integration/figma-universe**

The Windows player opens **Now Playing** with 120 measured bands from 20 Hz to 20 kHz. Hover or focus the graph and use Left or Right to inspect one interval. Shift moves 12 bands. Escape clears inspection. The **25 kHz** button switches to the separate extended scale with the earlier 20, 23 and 25 kHz labels. **120 bands** returns to precision mode. No changes to the cinematic opening, catalog search, or orbital motion were needed for Phase 4.

## Launch

Close the older AURELIS Universe window first. The player permits one playback owner at a time. In Windows PowerShell run

```powershell
& 'C:\Users\ASUS\OneDrive\Documents\AURELIS\target\release\aurelis-universe.exe'
```

The executable embeds the native React bundle. To rebuild from the repository root with the installed dependencies, run

```powershell
Push-Location ui/aurelis
& .\node_modules\.bin\vite.cmd build --mode native
Pop-Location
cargo build --release -p aurelis-universe --features desktop --locked --offline
```

The previous egui app can be launched separately with `cargo run --release -p aurelis-desktop --locked`. Avoid writing to the same music library from both apps at once.

## What the analyser measures

The old 4,096-point Hann FFT had 11.72 Hz bin spacing and an 85.33 ms window at 48 kHz. The first new band is about 1.19 Hz wide. Reusing that transform across 120 bars would assign the same low-frequency bins to multiple bars. The old normalized display heights also lacked a calibrated decibel reference for individual readings.

- The tap copies only consumed, post-volume output samples. It duplicates mono, preserves separate left and right power, and meters the first pair on wider streams. The playback buffer, decoder and resampler remain separate. No FFT, locks, heap allocation or IPC run in the callback for visualization.
- A single-producer, single-consumer ring holds 16,384 stereo frames. If it fills, the tap discards a whole analysis block. The worker resets its history on a drop or seek. A failed worker start leaves playback available. The worker reuses its FFT plan, scratch buffer, stages and powers.
- A cascade of symmetric 31-tap Blackman-windowed half-band FIR filters halves the analysis rate at each stage. Each stage computes a 1,024-point periodic Hann FFT of packed left and right samples. Each interval uses the shortest window with at least 2.5 bins across its width and a valid upper edge. The cascade has a maximum of 11 stages.
- The precision edges in Hz are `20 × 1000^(i/120)` for i from 0 to 120. Centers are geometric means. This is about 12.04 intervals per octave. Fractional edge overlap apportions bin **power** to the exact interval. No precision level is derived from a legacy bar. Native rendering keeps each band separate even when the plot is narrow.
- The optional 40-band view and egui share a second projection from the same transforms. At 96 kHz, the final three windows span 18–21.5, 21.5–24 and 24–25 kHz. The axis labels identify those slots. The inspector gives the actual geometric center and edges. At 44.1 kHz the maximum possible frequency is 22.05 kHz, and at 48 kHz it is 24 kHz. Unavailable high slots remain empty. An upsampled stream cannot recover source content beyond its original bandwidth.

### Calibration and interpretation

For an unnormalized FFT of L + iR, summing the mirrored bin powers cancels cross terms and preserves opposite-phase stereo. DC and Nyquist are counted once. The normalization is `1 / (N × sum(window²))`. The result is the stereo mean-square power divided by 0.5, the per-channel mean square of a full-scale sine. Each band reports `10 log10(power ratio)` in dBFS. A sine of peak amplitude 0.5 in both channels reads about −6.02 dBFS. A full-scale sine in only one channel reads about −3.01 dBFS. These are digital output readings. They cannot establish sound pressure, acoustic loudness or DAC behavior.

The inspector shows the latest unsmoothed reading and highest observed band level since play, resume or seek, quantized to 0.1 dB. The lower bound is displayed as ≤ −120 dBFS. A distinct unavailable value marks incomplete or unresolved windows. The graph spans −72 to 0 dBFS. Its 35 ms attack and 190 ms release affect drawing only. A short native 100 ms peak latch helps retain excursions between messages. The optional visual peak markers hold for 750 ms then fall with acceleration. Numeric band peaks are independent of the marker toggle. Peak readings are windowed band measurements, with no claim of intersample true-peak detection.

The Hann equivalent noise bandwidth is 1.5 bins and the main lobe is about four bins wide between its first zeros. Neighboring readings can share some power. A tone on a boundary can read roughly 3 dB lower in an adjacent band. A complete window is required after startup or seeking. A band above Nyquist or beyond the stage resolution stays unavailable. The graph distinguishes availability from silence.

## Frequency resolution and timing

The inspector shows nominal bin spacing and window duration for each interval. The following values come from the release measurement run. The CPU column is a single-thread elapsed-time ratio for analysing 15 seconds of generated audio, excluding decoding, device I/O, IPC and drawing.

| Output | Lowest window | Lowest Hz/bin | Highest window | Highest Hz/bin | Analysis time | Real-time ratio | Max center error |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 44.1 kHz | 2,972 ms | 0.336 | 23.22 ms | 43.066 | 33.9 ms | 0.23% | 0.279 dB |
| 48 kHz | 2,731 ms | 0.366 | 21.33 ms | 46.875 | 39.8 ms | 0.27% | 0.379 dB |
| 88.2 kHz | 2,972 ms | 0.336 | 11.61 ms | 86.133 | 70.9 ms | 0.47% | 0.279 dB |
| 96 kHz | 2,731 ms | 0.366 | 10.67 ms | 93.750 | 77.0 ms | 0.51% | 0.379 dB |
| 192 kHz | 2,731 ms | 0.366 | 5.33 ms | 187.500 | 182.9 ms | 1.22% | 0.379 dB |

At 48 kHz the nominal center of the lowest window is about 1.41 seconds behind the newest sample, including about 40 ms of FIR group delay. The highest window center is about 10.7 ms behind. A window of 42.67 ms at the same output rate has 23.438 Hz spacing. Further delays include the analysis hop (512 frames or 25 ms, whichever is shorter), worker scheduling, the host update interval and drawing. The audio path never waits for these windows.

The Tauri host sends at most 20 analysis events per second while visible and playing, skips repeated sequences and allows at most four unacknowledged events. Each event carries 160 signed tenths-of-dB readings and 160 short peaks, five features, rate, native position and ordering information. That is 640 bytes of integer readings before JSON serialization. PCM and FFT arrays stay in Rust.

## Music response, metadata and lyrics

`SpectrumSnapshot` exposes levels, peaks, sample rate, sequence, drop count and `AudioFeatures`. The three regional features use band-limited RMS amplitude for 20–250 Hz, 250 Hz–4 kHz and 4–20 kHz, with available frequencies only. Shorter windows serve the visual response. The other two features are stereo RMS over the latest hop and a bounded positive RMS rise relative to a decaying envelope. These drive subtle light and color changes, with reduced-motion handling. No estimated BPM, LUFS, dynamic range or mood is presented as measured. The Immersive layout is unchanged.

The source strip uses local file signatures for recognized containers and decoder metadata for codec, depth, rate, channels and duration. Known FLAC, ALAC and linear PCM are classified as lossless. Known MP3, AAC, Vorbis and Opus are classified as lossy. **File avg** uses file bytes × 8 divided by seconds and 1,000, rounded to decimal kbps. It includes artwork, tags and container overhead. Missing fields stay unavailable. The output section uses the device name where provided and the actual f32 stream rate and channel count after CPAL opens the stream. A source and stream rate mismatch indicates resampling. The system mixer and physical device format beyond this point are unverified. No bit-perfect claim is made.

The Rust loader prioritizes a matching .elrc, then .lrc, then .txt sidecar. Global signed offsets apply to all line and segment times. Positive values advance lyrics, negative values delay them. Repeated refrains share text while retaining the correct per-occurrence segment stamps. The parser preserves Unicode, spacing and explicit end markers. Reversed word tags fall back to the line. Malformed text with no usable timestamps remains readable as text. Expansion is bounded.

React selects lines from native playback time. Word fill uses actual segment stamps and the next marker, next line or known track end. Standard LRC receives no invented words. An explicit empty timestamp or final empty segment can create a rest. Without a gap marker there is no reliable way to infer a silent instrumental section. Clicking a timed line seeks through the native player. Automatic scrolling follows the clock and resumes after manual browsing. The host sends position with analysis and also with transport events. The UI extrapolates for at most 350 ms between updates, freezes when paused and ignores obsolete revisions. The player confirms the paused position after a callback has had time to settle. Track and library identities guard asynchronous lyric results.

## Windows playback and regression results

Measured locally on Windows build 26300, Intel Core 7 240H with 16 logical processors. Tests used release-mode Rust for reference tones and audio device timing. Timings vary with system load and drivers.

**Real FLAC playback** used one recording at each of five rates. The native engine opened matching stereo streams on this machine. The test used 0.5% app gain and sampled progress roughly every 3 ms. Times start at the play request after file open and include device startup. The progress interval excludes startup and intentional pauses.

| FLAC source and stream | First available band | All 120 ready | Longest observed gap in position advances | Dropped analysis blocks |
| --- | ---: | ---: | ---: | ---: |
| 44.1 kHz | 486 ms | 3.533 s | 14.17 ms | 0 |
| 48 kHz | 423 ms | 3.219 s | 13.97 ms | 0 |
| 88.2 kHz | 332 ms | 3.368 s | 13.69 ms | 0 |
| 96 kHz | 373 ms | 3.159 s | 13.36 ms | 0 |
| 192 kHz | 378 ms | 3.161 s | 13.41 ms | 0 |

A separate run of the five-recording test consumed approximately 0.92 process CPU seconds in 22.37 wall seconds, sampled at 100 ms intervals. That is about 4.1% of one logical processor or 0.26% of all 16. This includes the harness, decoder, analysis, playback and controls. It excludes WebView rendering and system audio services. There is no whole-desktop CPU estimate here.

Each file exercised advancing timestamps, a rest, pause stability, a paused seek, new word boundaries on resume and a fresh bass window after seeking. The independent zero-volume test exercised eight pause/resume cycles. In the final run, maximum position advance after pause was 0 ms and the slowest return to frame progress was 10.78 ms. These measurements are at the application callback. They exclude Windows mixer buffering and physical speaker latency. The short runs found no playback errors. There was no external loopback measurement, hardware listening comparison, underrun counter or long soak.

| Check | Result |
| --- | --- |
| Release tone sweep | All 120 centers at each of five rates localized correctly, 600 checks. Worst level error 0.38 dB at 0.5 peak input with opposite-phase stereo. |
| Additional DSP cases | 20 Hz and 20 kHz edges, adjacent bass tones, 20/23/25 kHz extended slots, one silent channel, transient peaks, silence, warm-up, 32 kHz Nyquist handling, seek and overflow passed. |
| Rust workspace with Tauri desktop | 316 standard tests passed, zero failed. Counts were 81 app, 204 core, 2 pipeline, 21 egui and 8 Universe. All six opt-in tests ran separately and passed. |
| Opt-in checks | Windows audio completion, pause/resume, five-file FLAC playback, Windows media controls, the public example artwork lookup and a local Discord handshake with no activity publication. Windows media dispatch required an interactive desktop session. |
| Frontend and builds | 12 Node tests passed across the audio and Universe suites. TypeScript, native Vite, browser Vite, Rust formatting, strict workspace Clippy, workspace debug build and Windows release build passed. |
| WebView2 integration | A temporary test build used isolated FLAC copies with multilingual parser tests separately and synthetic ELRC sidecars. The opening, real output metadata, numeric inspection, range switches, synchronized fill, frozen pause, resume, line clicks, cleared measurements on seek and quick next/previous changes passed. |
| egui | A temporary startup build with isolated settings rendered four passes and exited normally. Its lyric timing test also checks a repeated refrain. |

The final 1,280 × 800 WebView2 probe reported a 24-bit 96 kHz FLAC, 2,777 kbps file average and a Realtek f32 two-channel 96 kHz stream. The inspector showed 650.92 Hz, 632.46–669.93 Hz boundaries, 11.719 Hz/bin and an 85.3 ms window. One sampled word held at 0.110 through the pause and advanced to 0.194 after resume. The test harness used the app's actual React controls and native transport. Its temporary files, probe launchers and copied recordings were removed. The release binary contains no test driver.

### Reproduce the automated checks

Run from the repository root. For the optional Windows FLAC test set `AURELIS_TEST_FLACS` to a semicolon-separated list of local FLAC paths longer than four seconds. The Windows audio tests briefly open the default output device. The egui opt-in tests require a running Discord client and catalog access.

```powershell
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --features aurelis-universe/desktop --locked --offline -- -D warnings
cargo test --workspace --features aurelis-universe/desktop --locked --offline
cargo test --release -p aurelis-core --lib --locked --offline audio::spectrum::tests -- --nocapture --test-threads=1
cargo test --release -p aurelis-core --locked --offline --test pipeline_tail windows_ -- --ignored --nocapture --test-threads=1
cargo test -p aurelis-app --locked --offline windows_dispatches_pause_and_seek_to_our_session -- --ignored --nocapture --test-threads=1
cargo test -p aurelis-desktop --locked --offline -- --ignored --nocapture --test-threads=1
Push-Location ui/aurelis
node --test tests/audio.test.mjs tests/universe.test.mjs
& .\node_modules\.bin\tsc.cmd --noEmit
& .\node_modules\.bin\vite.cmd build --mode native
& .\node_modules\.bin\vite.cmd build
Pop-Location
```

Phase 4 is local for review. No Phase 5 redesign, merge or push was performed.
