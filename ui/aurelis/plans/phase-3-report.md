# AURELIS Phase 3 · The Living Musical Universe

**19 December 2026 · Windows · Local review build**

The native Universe now draws from the selected folder's full catalog. Its contents are independent of the Library page. The release was built locally on `integration/figma-universe` at base `3579bab`. The changes remain in the working tree. No merge or push was performed.

## Launch and try it

Run this in PowerShell. Close an earlier Universe session first if one is open. The host protects the playback owner with a single-instance lock.

```powershell
& 'C:\Users\ASUS\OneDrive\Documents\AURELIS\target\release\aurelis-universe.exe'
```

Choose a folder after the opening. Press **/** and type part of a song, artist or album. Up and Down step through the results, Page Up and Page Down change pages, and Enter plays a selected song. Escape releases focus, then clears search. The result list also has direct play buttons.

Click a planet for details or double-click a song to play it. Select a ringed album, an artist constellation or a genre cloud to browse its recordings. A distant star opens its recording. **Explore more** cycles through the catalog. The central mark opens Now Playing.

Drag or swipe horizontally to rotate. Shift-drag, middle-drag or Shift plus arrow keys pan. Wheel, supported pinch gestures and the plus or minus controls zoom from 0.72× to 1.85×. Reset restores the default camera. The Universe consumes its navigation gestures so they do not seek through the song.

## What changed

I reviewed the [Phase 1 import](phase-1-report.md), the [Phase 2 host](phase-2-report.md) and their source before implementing discovery. Phase 2 already had a suitable Canvas 2D background, styled DOM planets, a single shared logo, pointer lighting and a native artwork pipeline. Its native neighborhood was limited to the current song and up to eight Library rows. Extending those rendering primitives kept the approved visual treatment and avoided a new graphics dependency.

### Native data and privacy

- Rust owns scanning, queue order, decoding, audio output, media controls and retained play starts. Catalog requests use the existing Tauri channel. The player sends up to 384 recordings per reply. The worker requests the next batch after appending the previous one.
- The catalog carries an opaque string ID, title, artist, album, album artist, genre and a new-this-scan flag. It excludes paths and audio bytes. The history join happens in Rust. Only current catalog offsets and start timestamps cross for gravity. The per-library history retains up to 4,096 starts. Missing files stay in historical analytics and cannot be selected in discovery.
- The cached library ID supplies recording identity across normal rescans and reordering. The queue offset is valid only for that scan generation. A rescan replaces the worker and thumbnail cache. Generation checks, sequential offset validation and request revisions protect against outdated results and wrong-track actions.
- A recording added since a previous valid cached index can carry a short comet trail. The first scan establishes a baseline. The marker lasts for that scan and makes no claim about the file's creation date.
- No new network service, permission, telemetry, listening-duration estimate, mood, BPM or acoustic inference was introduced. Existing analytics and audio views retain their native inputs. The browser demo and synthetic benchmarks have separate entry points.

### Gravity and discovery

For a candidate and the current selection, the bounded weight is

```text
min(1, 0.08 + 0.30 × album + 0.23 × artist + 0.13 × genre
            + 0.16 × frequency + 0.10 × recency)
```

Album, artist and genre terms are 0 or 1. Album identity combines normalized album artist and title, falling back to the track artist for the owner. Missing values do not count as matches. Genre requires an exact normalized label. Frequency is `min(1, log1p(starts) / log(33))`. Recency is `2^(-ageDays / 14)` from the most recent valid retained start, or zero without one. Future timestamps contribute no recency. A first selection can anchor the view without implying a play.

A stable hash of each identity supplies its base phase and a small deterministic ranking adjustment below 0.012. This adjustment affects neighbor selection only. The displayed weight stays bounded. Stronger relationships favor inner orbital bands. A bounded top-six pass finds close neighbors. Explore advances three positions through a stable seed order, reserving additional space for up to two recordings with at most one retained start and a fresh import when available. Duplicates collapse by recording. Search preserves up to three related background songs around its leading result.

The camera and retained bodies ease toward targets with a time-based exponential response. Search saves the previous camera goal, shifts the orbital center away from the result list, pauses free drift and brightens matching bodies. Clearing restores that camera. A fixed central exclusion zone protects the logo. Other occupied regions reserve the navigation, search, detail panel and camera controls. Labels try four positions against live projected bounds. If there is no clear space the label yields to the results list or focus details.

### Search and rendering

The dedicated worker indexes normalized text once. NFKC normalization and lowercase matching include handling for sharp S, Greek final sigma and dotted I. The first character triggers a query. Extensions filter prior candidates in original order. Other edits rescan the index. Ranking favors exact and prefix matches, with higher title weights. The same query gives the same tie order when pasted or typed. Results are paged eight at a time. Clearing a query never sends a transport command.

The rendering loop projects at most **18 detailed objects**, including up to two examples per group type. Up to 18 inert outgoing nodes can fade for 450 ms. DOM nodes are keyed, projection state is reused, and the visible star sample is limited to **640 actual recordings**. Separate static dust is purely decorative and has no hit targets. The moving canvas draws orbits, artist lines, album arcs, real stars and at most two trails. A second canvas rasterizes fine dust on resize. Genre labels seed loose clusters. Stars and bodies outside the viewport are culled.

The native artwork worker serializes thumbnail work. The UI caches 72 small cover results, including absent covers. Circular shading and pointer lighting wrap the image. Missing covers get a shaded material. The current song retains the existing larger artwork path. Audio and position updates do not rebuild the catalog. The field reads the shared analysis frame. Reduced motion disables drift and CSS transitions and snaps the camera to its target. Hidden documents skip drawing.

## Visual verification

These PNGs were captured from the app's WebView2 surface with local FLAC copies in a separate test build. The player volume was zero. The test build supplied the scan folder and scripted component states, with the native artwork, worker, queue and playback pipeline active. No synthetic catalog was used for these images. The visible titles and covers come from the local test selection.

| Native view | What to inspect |
| --- | --- |
| [Restored Universe](phase-3/orbits.png) | “Maps” remains active after search clears. The center mark and outer orbits remain separated. |
| [Artist search and comet](phase-3/artist-comet.png) | “Week” returns seven tracks. “Heartless” was copied in after the initial scan and carries a trail. |
| [Album focus](phase-3/album-focus.png) | “my ever” groups five local recordings under *My Everything*, including different featured artists. The focused song has playback controls. |
| [Rotated and zoomed camera](phase-3/camera.png) | The projected field moves while the logo and navigation remain fixed. |

![Restored native Universe with local album covers](phase-3/orbits.png)

![Album search with a focused recording and playback actions](phase-3/album-focus.png)

## Performance

The Windows test machine reported an Intel Core 7 240H, 16 logical processors, about 15.6 GiB usable RAM, Intel Graphics and an NVIDIA GeForce RTX 4050 Laptop GPU. Windows build 26300. The active GPU adapter was not independently identified. WebView2 used a 1280 × 800 logical viewport with a 1600 × 1000 capture.

### WebView2 field redraws during native FLAC playback

An instrumented test build counted 160 consecutive field redraw intervals per synthetic catalog after warm-up. The timestamps were taken after the field's rate limiter. These measure redraw scheduling, including delays from other work. They cannot establish GPU presentation latency. The synthetic scenes exercised the same projection, star and DOM pools while a real FLAC advanced in Rust. They excluded scanning tens of thousands of files and loading that many distinct covers.

| Catalog | Stars | Detailed bodies | Mean ms | Median ms | p95 ms | Intervals >25 ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 100 | 18 | 13.89 | 13.9 | 14.2 | 0/160 |
| 1,000 | 640 | 18 | 14.37 | 13.9 | 20.8 | 0/160 |
| 10,000 | 640 | 18 | 13.89 | 13.9 | 14.2 | 0/160 |
| 50,000 | 640 | 18 | 15.28 | 13.9 | 20.9 | 4/160 |

During the earlier 80-interval sample with real artwork, track changes and palette settling, mean spacing was 20.31 ms and p95 was 41.6 ms. Occasional slower frames remain. An independent mixed-session Windows counter sample across the test host and six WebView2 processes measured 610.6 to 666.7 MiB private memory and approximately 2.73 logical CPUs over 10.6 seconds. Five summed per-process 3D-engine samples ranged from 46.4% to 60.5%. These are whole-session observations with capture overhead. The 3D-engine sums do not measure total GPU utilization or isolate a particular library size.

### Repeatable catalog and projection benchmark

Node 24.20.0 ran each size in a separate process. Build time includes generated records, 384-row indexing batches, retained-start assignment and seed ordering. Heap is the post-GC increase with the catalog retained. Search timings include scene selection, including the linear pass for close neighbors. Queries include broad prefixes that match most of the catalog. Projection timings cover layout math only.

| Tracks | Build ms | Heap MiB | First character median / p95 ms | Extended query median / p95 ms | Projection p95 ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 5.25 | 0.11 | 0.10 / 0.18 | 0.11 / 0.27 | 0.123 |
| 1,000 | 13.90 | 0.69 | 0.24 / 0.70 | 0.29 / 0.69 | 0.077 |
| 10,000 | 70.16 | 5.61 | 1.73 / 4.29 | 1.97 / 4.28 | 0.061 |
| 50,000 | 332.34 | 27.56 | 13.98 / 18.91 | 15.17 / 21.86 | 0.088 |

## Regression checks

| Check | Result |
| --- | --- |
| Rust workspace with the desktop host enabled | 309 passed, 0 failed, 5 opt-in tests skipped by default. Counts were 81 app, 198 core, 2 pipeline, 21 egui and 7 Universe. |
| Windows opt-in checks | Three passed separately. Audio output at 44.1 kHz stereo exercised signal, pause, seek, resume and completion. Eight zero-volume cycles measured 0 ms maximum position advance after pause and 27.1 ms maximum wait for the next advancing frame after resume. Windows media play, pause, skip and seek passed in the interactive desktop session after the sandbox reported an unavailable service. |
| Toolchain | Rust formatting, strict all-target Clippy, locked offline workspace build, optimized Tauri executable, TypeScript, both Vite builds and Git whitespace validation passed. |
| Frontend | Seven tests passed. They cover incremental Unicode search, album ownership, missing metadata, history bounds, stable identity, full Explore coverage, paging, camera restoration and label clearance at 960 × 640, 1280 × 800 and 1920 × 1080. |
| Native integration | Scanned 19 copied FLACs, then 20 after a new import. “M” → “Ma” → “Maps” returned 10 → 2 → 1. A component double-click event started “Maps”. The position advanced through artist and album searches, restoration, pause, resume and the benchmark. No playback error was reported. |
| Camera | Synthetic horizontal wheel, vertical wheel, Ctrl-wheel and Shift-arrow events changed the native view to 0.4 radians, 1.209× zoom and 0.0375 horizontal pan. Tests verified bounds and restoration. |
| Existing egui player | The workspace binary built and all 21 standard egui tests passed. An isolated startup copy with temporary settings rendered four UI passes and closed cleanly. |

### How to rerun the checks locally

Run these from the repository root with the existing frontend dependencies installed. The Node scripts use Node 24's TypeScript support. The Windows tests open an output device and a temporary media session. The output test plays a quiet tone.

```powershell
Push-Location ui/aurelis
& .\node_modules\.bin\tsc.cmd --noEmit
& .\node_modules\.bin\vite.cmd build --mode native
& .\node_modules\.bin\vite.cmd build
node --test tests/universe.test.mjs
node tests/universe.bench.mjs
Pop-Location
cargo fmt --all -- --check
cargo test --workspace --features aurelis-universe/desktop --locked --offline
cargo clippy --workspace --all-targets --features aurelis-universe/desktop --locked --offline -- -D warnings
cargo build --workspace --features aurelis-universe/desktop --locked --offline
cargo build -p aurelis-universe --release --features desktop --locked --offline
cargo test -p aurelis-core --locked --offline --test pipeline_tail windows_ -- --ignored --nocapture --test-threads=1
cargo test -p aurelis-app --locked --offline windows_dispatches_pause_and_seek_to_our_session -- --ignored --nocapture --test-threads=1
```

## Files in this phase

| Area | Files |
| --- | --- |
| Library identity, scan baseline and retained starts | `crates/aurelis-core/src/library/{track.rs,mod.rs,persistence.rs,listening_history.rs}` |
| Native history join and observation | `crates/aurelis-app/src/application/desktop.rs` |
| Bounded catalog, history and cover messages | `crates/aurelis-universe/src/{player.rs,protocol.rs}` |
| Native routing, lifecycle, worker and thumbnail cache | `ui/aurelis/src/native/{NativeApp.tsx,bridge.ts,catalog.worker.ts}` |
| Discovery, camera, projection, drawing, interaction and styling | `ui/aurelis/src/native/{gravity.ts,orbits.ts,field.ts,LivingUniverse.tsx,living.css}` |
| Shared hover behavior and demo-only star initialization | `ui/aurelis/src/Universe.tsx` |
| Test-only synthetic catalogs, checks and benchmarks | `ui/aurelis/tests/{catalog-fixture.mjs,universe.test.mjs,universe.bench.mjs}` |
| Documentation and evidence | `ui/aurelis/README.md`, this report and `ui/aurelis/plans/phase-3/*.png` |

The worktree also contains earlier requested changes to pause/resume and the 20, 23 and 25 kHz spectrum bands in the Rust audio files, pipeline test, frontend analyser and audio sources, plus Space-key handling in NativeApp. Those changes predate Phase 3 and are included in this local build. Phase 3 adds no audio processing changes.

## Limits and follow-up for review

- Identity depends on the local cached library index. A rename, move or deleted index can change identity. Recent imports use a scan comparison. There is no import timestamp. Grouping depends on available tags and does not infer missing artists or acoustic features.
- A real touchpad, pinch hardware and a physical mouse were not independently exercised. WebView event support depends on the device and driver. Rapid motion may briefly bring moving bodies close together. Collision tests cover the bounded settled layouts.
- The 50,000-record case used synthetic metadata. It does not measure a cold 50,000-file disk scan, every possible art format or a long playback soak. The temporary WebView capture and timing instrumentation was removed after measurement. Only the repeatable Node benchmark ships as test source.
- Native playback was verified from engine state, timing, signal and completion. Speaker quality, end-to-end audible latency and zero dropouts were not independently measured. The remote iTunes and Discord opt-in tests were left off. No external sharing is needed to use discovery.
- The screenshots show a test build before final formatting and the additional defensive check for missing or duplicate catalog batches. The release executable passed the production build checks. No test driver is embedded in it.
