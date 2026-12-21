# AURELIS Phase 6 · Listening DNA and Audio Intelligence

**20 December 2026 · Windows · integration/figma-universe · local review build**

Read the reports for [Phase 1](phase-1-report.md), [Phase 2](phase-2-report.md), [Phase 3](phase-3-report.md), [Phase 4](phase-4-report.md) and [Phase 5](phase-5-report.md) and inspected the working tree before editing it. The existing uncommitted work is still present. No push, merge or new commit was made.

## Launch

Close an earlier Universe window if one is running. The owner lock allows one instance. Run this exact PowerShell command.

~~~
& 'C:\Users\ASUS\OneDrive\Documents\AURELIS\target\release\aurelis-universe.exe'
~~~

The production Windows executable is 12,939,264 bytes. The previous executable was in use at build time, so I retained it beside the release as `aurelis-universe.before-phase6.exe.bak`. I did not terminate that player. The new host embeds `index-dR1OC6XB.js` and `index-ff4-XchZ.css`, also used for the final WebView2 verification.

Choose your music folder. **D** opens Listening DNA. **History & privacy** shows the complete journal. **A** opens Analysis for the selected or playing recording. **Analyse full track** starts the separate source scan. The browser demo retains its separate examples and has no access to the native journal.

## Native views

These screenshots show real playback sessions in a temporary, isolated Windows test library containing ten local FLAC copies. I used a separate local history location and WebView2 profile. The test deliberately skipped tracks, replayed selections, changed the clock position and tested privacy controls. The counts describe those tests. They say nothing about the listener’s personal preferences. No listening events were seeded into the application.

![Listening DNA, its genre stars and artist drill-downs](phase-6/dna.png)

[Discovery timeline and milestones](phase-6/timeline.png) · [History and privacy](phase-6/journal.png) · [960 × 640 Listening DNA](phase-6/compactdna.png) · [Empty history after explicit confirmation](phase-6/empty.png)

![Audio analysis during playback of a 96 kHz FLAC](phase-6/analysis.png)

[Source, output and integrity observations](phase-6/signal.png) · [960 × 640 Analysis](phase-6/compactlab.png)

## Listening history and privacy

- The previous version saved a timestamp, path and descriptive labels at playback start. It had no duration or end event. **Version 2** retains version 1 entries with an absent session. Such entries count only toward start-based metrics. The journal says “Time unknown” and “Legacy start”. Unknown versions, corrupt data, oversize inputs and invalid locations are protected from normal writes.
- For new sessions the desktop controller tracks the actual engine generation. A row opens after the first observed millisecond of consumed frames. A resume or seek updates that same row. A new generation distinguishes an intentional replay, including repeat plays of the same path in the same second. Track identity is the local file path, joined to the current scan in Rust. Only an opaque key, generation-scoped index, labels and timing information cross into the journal. Missing recordings remain visible without playback actions.
- The existing callback increments the position counter only for consumed complete frames. At both seek resets, the control or decoder thread exchanges the old position with the replacement and accumulates the difference. Adding this adjustment to the current frame counter gives consumed frames including replayed passages, excluding jumps, paused time and output underrun filler. The callback, gain, channel conversion, resampling, decoder and audio samples are unchanged. Played silence and muted frames count. This measures rendered time, without knowledge of whether sound reached the listener.
- On completion, replacement or shutdown the controller passes the old engine’s final measured time and end reason to the session observer. A natural decoder end counts as **Reached end**, including after a seek. It does not imply hearing every sample. Replacing an active session is a **skip**. Stops, interrupted sessions and disabling collection have separate outcomes. The app saves the start, updates on pause, about every 15 seconds of consumption and on close. Open rows recovered after a crash become interrupted at their last saved duration. No elapsed downtime is added.
- One background writer applies ordered cumulative changes. In-flight saves finish on normal shutdown. A scan waits for earlier writes on the scan thread. Same-root rescans retain live history. A file lock and expected digest reject conflicting stale writes. Files use the existing bounded read and same-directory atomic replacement routines. Storage errors surface in the UI. A crash can still lose activity since the last successful checkpoint. Avoid editing the same library concurrently in two hosts. Conflicts are rejected, without automatic reconciliation.
- New Windows history lives per canonical library under `%LOCALAPPDATA%\AURELIS\History\<library digest>\listening-history.json`, outside the music directory. A library lacking a private file imports its old `.aurelis_cache/listening-history.json` when opened. The first save installs the private copy. The original is left in place until explicit clearing. An older build can still use that original and will not see new private events. Existing backup or cloud copies of the old file are outside the app’s control. Other platforms retain the per-library cache location.
- Collection defaults on, preserving prior behavior. **History & privacy** lets you switch it off per library, search or page through retained sessions and clear the journal. Re-enabling starts with the next engine session. Clear requires an affirmative second action and empties the private journal and an existing readable legacy journal, preserving the collection preference. The two files are replaced separately. Check for a storage error if either location is read-only. Music, artwork, playlists and the index are untouched. The journal is plain local JSON, bounded to the newest 4,096 starts and 32 MiB. Moving a library or renaming tracks can change identity. No telemetry, remote analysis or new external service was added.

## Calculation methods

The desktop owner delivers up to 128 journal rows per request only while the view is open. Revision and library-generation guards reject stale pages. The live session duration rides the transport snapshot. Periodic checkpoints need no journal reload. The Universe continues to receive its bounded index and start-time pairs for gravity.

| View | Definition |
| --- | --- |
| Period | Rolling 7, 30, 90 or 365 days, or all retained starts. Future times are excluded from the portrait. The journal reviews all retained records. |
| Affinity and genre stars | Rank normalized labels by starts and break ties by recency. A multi-genre tag remains one label. The most frequent five in each list can be opened. Missing labels are excluded. Older records can include folder fallbacks. |
| Fingerprint | A deterministic set of contour lines. Weighted hashes of the leading artist and genre names, distinct-track fraction, diversity and four local time shares change the curvature. The five leading genre tags control clickable star size. This is a visual signature, without personality or emotion inference. |
| Diversity | For at least two labelled starts, compute the fraction of distinct pairs with different artists as `1 − Σ nᵢ(nᵢ − 1) / (N(N − 1))`. Each pair uses two different start records. |
| Time and rhythm | Sum only measured milliseconds. Show the number of measured starts beside the total. Bin starts by local clock hour into four six-hour periods. Classify each session by start time, without allocating its duration across periods. |
| Evolution and discovery | For up to twelve recent active calendar months show starts and leading label. The earliest retained start for each path establishes discovery. Milestones use cumulative distinct paths within retention. Filters preserve the earlier discovery context. |
| Rediscovery | Suggest up to three currently indexed tracks with at least two retained starts and no start for 30 days, ranked by count then recency across the retained journal. Insufficient history has a dedicated empty state. |
| Drill-down | Inspect artists, stars, time intervals, outcomes, months, milestones and tracks. Play a matching indexed recording directly or open a Universe title search. A title search can return several editions. |

## Audio laboratory

**Offline source versus live output.** Analysis starts only on request for the selected scan index. A single background job uses a separate Symphonia decoder, 8,192-frame chunks and a bounded result channel. Cancellation is cooperative during file hashing and between decode chunks. Changing selection or library discards stale work. Progress uses bytes during verification and the catalog duration during decoding, with indeterminate progress when duration is unknown. No PCM is sent to JavaScript. The Phase 4 output spectrum remains independent.

The worker reads file contents into a streaming BLAKE3 digest with a 128 KiB block. The cache key combines that digest and algorithm version 1. A session-local LRU holds up to 16 completed reports. Every new request verifies the contents, including same-size file replacements. Size and modification time are rechecked before publishing a new result. Failed and cancelled scans do not publish partial maps. The displayed result is a snapshot. Use **Check file again** after an external edit and rescan the folder to refresh catalog metadata. There is no filesystem watcher or persistent analysis cache.

| Measurement | Method and limits |
| --- | --- |
| Integrated loudness and LRA | Rust [ebur128 0.1.11](https://docs.rs/ebur128/0.1.11/ebur128/struct.EbuR128.html) with integrated, LRA, true peak and bounded histogram modes. K-weighted gated loudness in LUFS and loudness range in LU use the [EBU R128](https://tech.ebu.ch/publications/r128) framework. The app withholds LRA below ten seconds or without finite integrated loudness. The short-duration rule is a product choice. Histogram quantization and short programmes limit interpretation. |
| Peaks | Maximum absolute decoded sample relative to 1.0. The [ITU-R BS.1770](https://www.itu.int/rec/R-REC-BS.1770/en) family of measurements motivates the interpolated estimate. The meter uses 4× below 96 kHz, 2× from 96 to below 192 kHz and native samples at 192 kHz. It receives a short zero tail after the loudness reading to flush interpolation. True peak is an estimate, without a claim of independent standards certification. |
| RMS and crest | RMS in dBFS uses 10 log₁₀ of mean squared sample value across frames and channels. A full-scale sine is about −3.01 dBFS here. Crest is the sample peak minus that RMS in dB. The live spectrum has a different sine reference. Zero power or undefined quantities are unavailable. |
| Stereo | Per-channel RMS, balance in dB as right minus left, and whole-track mean-centered Pearson correlation. Silent or constant channels can make these undefined. Mono omits stereo comparisons. |
| Distribution and spectrogram | 4,096-point periodic Hann, 2,048-frame hop. The FFT of L + iR combines mirrored bin powers with normalization by twice N times window energy. This prevents phase cancellation. Whole bin centers from 20 Hz through Nyquist feed five broad power groups and up to 96 non-empty approximately logarithmic rows. The map labels actual half-bin boundaries. At 96 kHz spacing is 23.44 Hz, so the first bin centered at 23.44 Hz has a lower edge of 11.72 Hz. The map cannot resolve the lowest notes like the separate live multiresolution engine. |
| Time reduction | Adjacent windows merge in linear power to keep at most 512 columns. The last partial column uses its actual window count. Edges use zero padding. Values travel in tenths of a dB, floored at −120 dBFS. Color saturates below −96 dBFS. Point or use arrow keys to inspect a cell. Click or press Enter to seek during active playback. |
| Integrity and path | Count individual channel samples with magnitude ≥0.999 and >1.0. Neither a high sample count nor an intersample estimate proves clipping. The source pane distinguishes indexed file properties and whole-file average bitrate from the active output configuration, app gain and reported device. Mixer and DAC behavior are unverified. No bit-perfect or recording-quality claim is made. |

Full-track analysis currently accepts mono or stereo at 8–192 kHz. Other layouts or rates get an explicit unsupported message. A slow filesystem operation or decoder call can delay cancellation. Decode results describe samples delivered by the decoder. They cannot verify provenance or rule out an early end in damaged media.

## Verification and performance

| Check | Observed Windows result |
| --- | --- |
| Rust | 323 standard tests passed, zero failed. 82 app, 209 core, 3 pipeline, 21 egui and 8 Universe. Six opt-ins were skipped by default. Four Windows opt-ins passed separately. The two unrelated live Discord and iTunes tests stayed off. |
| Builds | Rustfmt, strict workspace Clippy, locked offline debug workspace build, release Universe build, TypeScript, both Vite production builds and Git whitespace checks passed. |
| Frontend | 21 tests passed. The new checks cover empty and legacy history, missing labels, diversity, period boundaries, measured time, repeat starts, local hours, changing fingerprint inputs, monthly grouping, discovery and rediscovery. |
| Storage and transport | Tested version 1 migration, unknown duration, stale writer rejection, interrupted recovery, duplicate checkpoint suppression, skip and completion, disabling, clearing, reopening and corrupt-file protection. The real callback clock remained fixed during a paused seek. |
| Controlled sources | An opposite-polarity 1 kHz stereo sine at 0.1 peak passed −20 LUFS ±0.15, −20 dBFS sample peak, −23.0103 dBFS RMS and 3.0103 dB crest within 0.001 dB, correlation −1 and correct spectral localization. A half-level right channel gave −6.0206 dB balance. Two 15-second levels 20 dB apart gave 20 LU LRA within 0.25 LU. Silence, mono, invalid stereo comparisons, rail counts and an intersample excursion above full scale passed. |
| Cache and cancellation | A generated WAV cancelled during decoding left no usable partial entry. The next run measured, repeat hit the cache and a same-length replacement moved dominant energy from 1 kHz to 100 Hz on a cache miss. The Windows UI cancelled and restarted a real FLAC scan successfully. |
| Windows integration | The audio output test, pause and resume latency test, five-FLAC test and interactive media-session transport test passed. 44.1, 48, 88.2, 96 and 192 kHz sources opened matching stereo streams with zero reported analysis drops. Longest observed progress gap was 14.13 ms or less. Eight pause cycles had zero position advance and at most 10.33 ms to resumed frame progress. |
| Native lifecycle | The release test host opened a temporary library, persisted sessions through restart and returned to Maps through a journal drill-down and Universe search. Seeking to 85 s while paused left consumed time at 13.403 s. A separate near-end seek logged about five seconds, one end event and a new Starboy session. Opt-out suppressed a new start. Cancelling clear retained data. Confirming clear left zero rows in the UI and on disk. |
| Regression and layout | Opening and handoff, Universe search, Now Playing, a local ELRC fixture, Celestial, Lyrical, Spectral and its native 120-band display were exercised. The two pages had zero horizontal overflow and a 65 px top inset at 1,360 × 860 and 960 × 640 logical pixels. The PNGs use 125% display scaling. Header clearance persisted through scrolling. |

**Concurrent analysis.** A 190.109-second stereo 24-bit 96 kHz FLAC copy of *Maps* took 4.246 s from job start to publication, about 45× real time. Content verification and a cache hit took 53 ms. The report showed −8.42 LUFS integrated, 9.10 LU range, a sample peak rounded to 0.00 dBFS, +0.43 dBTP estimated, −10.79 dBFS RMS, 10.79 dB crest and 0.7179 correlation. These are the meter’s readings for this file. The controlled signals above supplied the independent expected values.

During that scan, 76 host observations spanned 4.25 s of wall time and 4.25 s of native playback progress, with one transport revision, nonzero RMS and zero reported analysis drops. The process consumed 4.469 CPU seconds over a sampled 4.136 s, or about 6.75% of 16 logical CPUs. Across 37 samples the native host averaged 16.8 MiB private bytes and peaked at 17.2 MiB. This excludes WebView2 children, shared pages and system audio processes. WebView callback intervals for 616 samples were 6.9 ms median, 7.2 ms p95 and 7.5 ms p99. The measured run overlapped other build activity. This is a short local observation, without GPU or end-to-end acoustic measurement.

**Verification boundaries.** The Windows test build supplied test media, drove its own UI, collected playback state and captured the WebView2 surface. I reviewed the captures. One initial script navigated before the cinematic handoff, and another sent keys to the window instead of the Immersive dialog. Waiting for the handoff and targeting the dialog produced the successful run. The verification host omitted media-session registration to avoid owning the user’s controls. Media commands were tested separately. No test driver, fixture, test path or synthetic history ships in the production executable. The older egui application built and its unit tests passed. This phase did not physically audition the output, verify every codec, run a long soak, measure speaker latency, manually exercise egui or independently repeat every earlier visual test.

### Repeatable checks

From the repository root with installed UI dependencies and the Rust crates cached, use PowerShell. Set `AURELIS_TEST_FLACS` to semicolon-separated local files longer than four seconds for the Windows FLAC test. The Windows tests use the default output and interactive media service.

~~~powershell
Push-Location ui/aurelis
& .\node_modules\.bin\tsc.cmd --noEmit
& .\node_modules\.bin\vite.cmd build --mode native
& .\node_modules\.bin\vite.cmd build
node --test tests/*.test.mjs
Pop-Location
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --features aurelis-universe/desktop --locked --offline --jobs 4 -- -D warnings
cargo test --workspace --features aurelis-universe/desktop --locked --offline --jobs 4
cargo test --release -p aurelis-core --lib laboratory --locked --offline
cargo test --release -p aurelis-core --locked --offline --test pipeline_tail windows_ -- --ignored --nocapture --test-threads=1
cargo test -p aurelis-app --locked --offline windows_dispatches_pause_and_seek_to_our_session -- --ignored --nocapture --test-threads=1
cargo build --workspace --features aurelis-universe/desktop --locked --offline --jobs 4
cargo build --release -p aurelis-universe --features desktop --locked --offline --jobs 4
~~~

The desktop screenshots and process measurements used temporary instrumentation, separate from these repeatable project checks.

## Phase 6 file inventory

| Area | Paths |
| --- | --- |
| Dependency resolution | `Cargo.lock`, `crates/aurelis-core/Cargo.toml` |
| Measurement and history | `crates/aurelis-core/src/audio/{mod.rs,playback.rs,laboratory.rs}`, `crates/aurelis-core/src/library/{mod.rs,listening_history.rs}`, `crates/aurelis-core/tests/pipeline_tail.rs` |
| Desktop application | `crates/aurelis-app/src/{lib.rs,player_controller.rs,application/desktop.rs}` |
| Native host | `crates/aurelis-universe/src/{main.rs,player.rs,protocol.rs,lab.rs}` |
| Frontend | `ui/aurelis/src/native/{NativeApp.tsx,LivingUniverse.tsx,bridge.ts,Listening.tsx,portrait.ts,Fingerprint.tsx,Laboratory.tsx,studio.css}` |
| Verification and documentation | `ui/aurelis/tests/portrait.test.mjs`, `ui/aurelis/README.md`, `ui/aurelis/plans/phase-6-report.md` and eight screenshots in `ui/aurelis/plans/phase-6/` |

Phase 6 ends here for review.
