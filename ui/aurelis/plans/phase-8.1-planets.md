# AURELIS Universe 0.1.3 · Song planets

This private Windows correction supersedes the Universe rendering section of [the 0.1.2 review](phase-8.1-report.md). The earlier private executable and its gallery are unchanged. Work stayed local on `integration/figma-universe`.

## What changed

Each recording in the visible layer gets a real song button with its own library identity, artwork or shaded title initial, accessible title and artist, hover text, selection and direct playback. The earlier renderer had a small foreground pool and represented the remaining tracks with tiny markers. That second representation has been removed. Album, artist and genre navigation remains distinct from the recording count. Decorative dust carries no track identity.

The worker now returns the active layer plus the current neighborhood and search results, deduplicated by track index. With 191 or 192 recordings the whole library fits at once. Larger libraries use a layer selector. The window determines the layer budget of 200–320 tracks, with room for additional matches. Full-library search still reaches other layers.

The layout estimates how many ellipses fit and distributes slots by circumference. A per-ring arc-length lookup keeps moving planets apart near the ends of each ellipse. The logo, light and orbits share a center when search opens. The smaller-library renderer also tries alternate positions for any song that would otherwise be hidden.

Cover loads run in batches of up to 24. A bounded 384-entry cache retains thumbnails and missing-cover results. The frontend coalesces updates for 75 ms. The native player thread polls the existing artwork worker at up to 8 ms intervals while a visible batch is pending. Audio output, the real-time callback, spectrum generation and history accounting were unchanged.

## Windows verification

The instrumented WebView2 host used isolated copies of 190 FLAC files and one M4A. Stereo Love (Radio Edit) was selected for the matching view. The 192nd item in the earlier folder survey was an MKV video and remains outside the scanner's supported audio formats. All 193 temporary copies including the two adjacent assets were checked against their originals by SHA-256 and removed after testing.

All 191 song buttons were selected individually. Each selected state and detail title matched. The tests exercised hover text, double-click playback, rotation, search, zoom in and out, reset and a return trip to Library. All measured views below had 191 distinct recordings, 174 resolved cover images and 17 shaded initials. In the sampled layouts, no song disk overlapped another, no disk was clipped and every song center passed the WebView hit test. Focus and hover intentionally enlarge individual planets. Covers load progressively during startup.

| View at 125% scaling | Song diameter in physical pixels, min / mean / max |
| --- | --- |
| Matching window, 1536 × 938 CSS px | 49.8 / 54.1 / 58.5 |
| Same window with search | 41.7 / 45.2 / 53.1 |
| 1920 × 1200 | 50.2 / 54.9 / 63.9 |
| 1920 × 1080 | 41.7 / 45.3 / 53.2 |
| 1600 × 1000 | 35.7 / 38.7 / 45.5 |
| 1280 × 720 | 26.3 / 28.5 / 33.5 |

Two short playback samples at the matching size gave animation callback p50 / p95 / p99 intervals of 7.1 / 27.9 / 48.7 ms and 7.1 / 34.6 / 48.6 ms. The first overlapped a release build. The timings include occasional slow frames and do not measure physical display rate. The Node 50,000-record benchmark built its index in 151 ms. With 213 visible objects its projection p95 was 0.048 ms, excluding DOM, drawing and image decoding.

- All 29 frontend tests passed. TypeScript and the native Vite build passed.
- Rust workspace tests with desktop enabled had 332 passes and 11 ignored tests. Formatting and strict Clippy passed.
- The production executable opened a responsive window, then closed normally with exit code 0. Automated controls, measurements and screenshots used the separate instrumented build. No physical listening assessment or long-duration soak was performed for this correction.
- The unsigned executable is 13,230,592 bytes. Its SHA-256 is `CEC75767F2D61BBDF0ADEB35A5C68632064BC38348A9EECCA7461458277E0F25`. The release folder includes checksums, the license, notices and a 287-component dependency inventory. The realfft 3.5.0 package declares MIT without a standalone license file. This is a standalone WebView2 build. No installer was changed.

## Launch and review

```powershell
& "C:\Users\ASUS\OneDrive\Documents\AURELIS\private-builds\phase-8.1-planets\release\aurelis-universe.exe"
```

The local screenshots are in `private-builds/phase-8.1-planets/review/`. Open `universe.png` for the matching size and `previous.png` for the retained 0.1.2 view. The earlier executable is in `private-builds/phase-8.1/release/`. The two private folders are excluded from version control.

Implementation files include `ui/aurelis/src/native/{LivingUniverse.tsx,depth.ts,orbits.ts,field.ts,gravity.ts,catalog.worker.ts,bridge.ts,living.css}`, `crates/aurelis-universe/src/player.rs`, `ui/aurelis/tests/{universe.test.mjs,universe.bench.mjs}` and the version references in `Cargo.toml`, `Cargo.lock`, `LibraryPanel.tsx` and `packaging/windows/INSTALL.txt`.
