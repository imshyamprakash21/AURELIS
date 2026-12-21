# AURELIS · Phase 7 production engineering

20 December 2026 · Windows x64 · AURELIS Universe 0.1.0 · Private evaluation

**Decision — keep this candidate private.** Functional tests, isolated Windows Installer lifecycle checks and payload verification passed. The CPU, GPU and frame results are mixed. The EXE and MSI are unsigned. Device loss, sleep, an overnight session and the WebView2 background connections remain open for qualification. No public distribution, Git push, merge or branch switch took place.

## Start or roll back

From PowerShell on the test machine, launch the verified release copy with

```powershell
& 'C:\Users\ASUS\OneDrive\Documents\AURELIS\private-builds\phase-7\release\aurelis-universe.exe'
```

The same executable is under `target\release`. The egui fallback built and smoke-tested here is `target\debug\aurelis-desktop.exe`. Settings, Play queue and Playlists are under the three-dot menu. Library also offers queue and playlist actions for each track.

Before editing, reviewed the six previous reports and inspected the Rust, Tauri and React owners. The integration branch started with substantial uncommitted work from previous phases. The branch is still `integration/figma-universe` at `3579bab8cbe39cb8b3fe764489a31816eeabc770`. Main stayed at `f4c5c8cf3f34fa8c98aaba8e93c1075355d7ef10`. HEAD alone does not contain the pre-phase work. The release includes local changes.

* `private-builds/phase-7/baseline/` holds the original executable, original status, HEAD, baseline measurements, source and SHA-256 manifest. All 156 tracked and untracked source snapshot files were verified twice. Ignored build products and user data are outside the source snapshot. The original 12,939,264-byte EXE has SHA-256 `2F618879AF802E653BB0F5CA17C848ECC368BEF6512E667D604F3F5BFF8EAEE6`.
* Close the running player before launching the baseline EXE. For a source rollback, restore the snapshot into a **separate** working directory and check it against `source.sha256`. Keep current edits intact. A binary rollback leaves local data in place. Back up library caches and app data separately before trying older data formats.
* `private-builds/` is ignored by Git and survives Cargo cleanup. It sits in the project’s existing OneDrive directory. Any OS-level file sync is outside the application’s control. No phase artifacts were uploaded by the build or shared externally.

## Release contents

All release files below are in `private-builds/phase-7/release/`. The build output in `target/phase7/release/` is identical. No user media, test profile, test IPC command, debug bridge or test installer belongs in the release.

| File | Bytes | Status |
|---|---:|---|
| aurelis-universe.exe | 13,140,480 | Unsigned native release, local web assets and ICO |
| AURELIS-0.1.0-x64.msi | 3,506,176 | Unsigned per-user MSI, Start menu entry |
| AURELIS-0.1.0-offline-x64.zip | 298,430,709 | MSI, instructions, Microsoft x64 standalone runtime and runtime checksum |
| aurelis.cdx.json | 138,502 | CycloneDX 1.5 inventory |
| THIRD-PARTY-NOTICES.txt | 622,466 | Package declarations, links and grouped license texts |
| LICENSE.txt | 1,086 | Existing project license |

SHA-256 values were checked again on the retained copies. The file `SHA256SUMS.txt` contains

```text
8EE838E25E1633D1EBC5E66FABF49F8DEDA6BD3DB66BBFDF8E4B7A288B2A8084  AURELIS-0.1.0-offline-x64.zip
7919BA23E2479265F4C0522EF7E517433AC95B200B88F5C4F6B2D3794C3032A6  AURELIS-0.1.0-x64.msi
395757970801B76E5B74459BA5E78E4CD4AEAAD0C8C7CE100B7958C5849DE308  LICENSE.txt
7E6D08D823D37BD77BD6DD3606CFA169F8FF727FAD03CE8359C2344CFC79EF3F  THIRD-PARTY-NOTICES.txt
77FA456FE1388439D1998A057086A2EE3DB4C5A2D3D1C1297DF236A29AEB46D3  aurelis-universe.exe
59078E28A034413C5DEABDDB7A4A988521CA10891F68F8BE90EE98FF9579859B  aurelis.cdx.json
```

The bundled WebView2 installer passed Authenticode verification with Microsoft Corporation as signer. Its SHA-256 is `6CC7C2C8B4B220AAC1D593AA80B1BEC425933CFC5C57F2A0156409FC13580E01`. The MSI checks machine and user Evergreen runtime version entries, with no automatic web download. Follow INSTALL.txt if the runtime is missing. See [Microsoft’s WebView2 deployment guidance](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution).

WiX 3.14.1 validated the per-user build with ICE91 per-user-directory warnings. In a separate test product namespace built from the same template, Windows Installer returned success for 0.0.9 install, 0.1.0 major upgrade, uninstall, previous-version reinstall and final removal. A downgrade over the newer version was blocked with 1603. A test marker survived. This verified package version behavior with a common payload. There was no destructive test on real user data, no induced mid-upgrade failure and no clean-machine first install. The final MSI was administratively extracted and **all four installed files** matched the release hashes. Every offline ZIP entry matched too. Install targets %LOCALAPPDATA%\\AURELIS Universe and the user Start menu. No custom action removes libraries, playlists, history, a WebView profile or the shared runtime.

Build from the repository root with Node 24, installed frontend dependencies and WiX v3 in WIX_TOOLS or `target/phase7/wix/tools`. Provide the Microsoft-signed x64 standalone executable in `target/phase7` for the offline kit.

```powershell
Push-Location ui/aurelis
& .\node_modules\.bin\tsc.cmd --noEmit
& .\node_modules\.bin\vite.cmd build --mode native
Pop-Location
cargo build --release -p aurelis-universe --features desktop --locked --offline --jobs 4
node packaging/windows/build.mjs --offline-kit
```

For a future signed build, sign the release EXE before packaging using Windows SDK SignTool, an approved certificate store identity, SHA-256 and an approved RFC 3161 timestamp service. Sign the final MSI before creating the archive. Verify both with SignTool verify /pa, regenerate the ZIP, hashes and payload checks, and never store private keys in the repository. The present script emits unsigned artifacts. No certificate was obtained. Version 0.1.0 comes from Cargo. Increment the first three MSI version fields as appropriate for a future upgrade. Avoid reinstalling an independently rebuilt same-version product over this candidate.

The SBOM follows the Windows Universe Rust normal/build graph and installed production JS dependencies, with 287 components besides the product. It does not inventory the system runtime, the whole frontend toolchain, test-only dependencies or egui as shipped software. Pinned license supplements cover Symphonia/MPL, WebView2 bindings and dasp. realfft 3.5.0 declares MIT in Cargo and its README but supplies no standalone copyright/license file in the crate. The notice records the declaration and upstream attribution. Review licensing before any wider distribution.

## Before and after

A test-only release host injected a local WebView2 driver into its own page. It used an isolated data folder, copies of four FLACs, a timestamped lyric fixture and native measurements. No user library, permissions or history were reset. The test executable omitted the Windows media-session registration, which was tested separately. Production does not include the driver. Timing covers intro entry, native scanning, a 190.11 s 24-bit 96 kHz FLAC, five approximately eight-second presentation samples and uncached full-file analysis. The post-change UI profile predates the final continuous-playback switch. The switch was unit-tested, type-checked and included in the final build. The actual final binary was smoke-launched separately.

| Metric | Phase 6 baseline | Phase 7 last comparable run |
|---|---:|---:|
| Release bytes | 12,939,264 | 13,140,480 |
| Actual EXE window creation, first / second, ms | 1,124 / 110 | 1,517 / 124 |
| Driver launch to page load, ms | 843 | 1,221 |
| Native CPU, % of 16 logical processors | 0.99 | 1.37 |
| Host and WebView2 CPU, % | 7.54 | 6.57 |
| Mean sum of sampled process-tree 3D engine counters, % | 35.0 | 27.7 |
| Average / max tree private memory, MiB | 627 / 795 | 593 / 725 |
| Peak native private memory, MiB | 16.4 | 16.8 |
| Offline analysis, ms | 5,568 | 12,488 |
| Reported FFT blocks dropped | 0 | 0 |

Actual startup used alternating original/candidate/candidate/original executable launches, fresh test profiles, MainWindowHandle polling at about 50 ms, then a responsiveness check. This measures a window becoming available, not completion of the cinematic intro. The driver measures JS load separately. CPU uses processor time deltas divided by elapsed time and logical processors. Memory is private bytes, not dedicated VRAM. Counters were sampled roughly every 1.5–3 seconds using Windows process descendants. GPU values estimate activity of 3D engines and can overlap. ANGLE identified Intel Graphics D3D11. No forced adapter changes or independent RTX 4050 run.

| WebView2 requestAnimationFrame intervals in ms, p50 / p95 / p99 | Before | After |
|---|---|---|
| Universe | 6.90 / 7.50 / 14.50 | 11.40 / 14.00 / 19.10 |
| Now Playing | 6.90 / 7.30 / 13.60 | 10.60 / 13.00 / 14.90 |
| Celestial | 6.90 / 7.20 / 7.50 | 11.30 / 12.80 / 13.70 |
| Lyrical | 6.90 / 7.30 / 8.00 | 11.30 / 13.80 / 15.10 |
| Spectral | 6.90 / 7.30 / 7.90 | 11.60 / 13.80 / 15.30 |
| Analysis | 6.90 / 7.40 / 7.80 | 10.70 / 13.20 / 15.50 |

These are callback intervals, not GPU present times or the intentionally lower canvas paint rates. Other Phase 7 analyses at 125% took 6,405 and 9,337 ms. The 100% DPI run took 14,046 ms. Timings varied with background compilation, other tests, machine load and scheduling. Some runs overlapped other work, including the soak. Initial test drive attempts with unexpected UI changes were excluded. One baseline run exhibited an unexplained in-app volume change. Subsequent test builds capped test gain and logged requests. This was not reproduced as a production defect. System volume was never adjusted.

The last run showed lower aggregate CPU, graphics counter and memory figures, alongside slower frame delivery, startup and analysis. These results do not establish a speedup or isolate a cause. Repeat under a fixed power profile on AC and battery before setting a performance gate. During a separate 110-second steady Universe segment, sampled private memory went from 603 to 439 MiB, with 452 MiB average and no FFT drops. That is too short to rule out leaks.

* Paged queue and playlist results carry 32 rows. Queue snapshots share immutable storage until an edit. A regression test checks shared allocation and old-snapshot independence. Playback state stays at approximately 4 Hz, live spectra at up to 20 Hz with four outstanding frames and a bounded message inbox. Artwork decoding stays native, with bounded preview sizes. No new FFT or playback callback work was added for UI effects.
* Adaptive scheduling responds to sustained late callbacks and reported battery state with hysteresis. Economy and Full are explicit user choices. The shared native environment avoids hidden updates, the analyser caps normal refresh, lyrics retain timestamp-driven updates and the covered Universe suspends its drawing. React state holds navigation and controls. No per-frame React spectrum state was introduced. React commit counts and GPU VRAM were not independently instrumented.
* A real native scan indexed 10,000 generated small WAV files in 28.804 s cold and 1.111 s cached, with zero failures. The 50,000-row JS fixture used about 27.5 MiB. Initial baseline load was 146 ms, later runs 405–508 ms. Repeating the unchanged benchmark against the retained and current sources back to back yielded 477 vs 426 ms load and 16.22 vs 21.53 ms first search p95. This separates the synthetic catalog from disk indexing.

## Security review and remaining exposure

The protected assets are local media, listening records, saved playlists, local identity, uninterrupted playback and installer integrity. Trust boundaries include user-selected folders, potentially hostile tags/images/lyrics, page-to-native commands, caches, Windows services and Discord. This was a defensive source review and regression exercise. It does not establish absolute security.

| Boundary and failure mode | Changes and evidence | Residual risk |
|---|---|---|
| React content, hostile text and navigation | Local document allowlist and blocked new windows. React text rendering and native thumbnails keep arbitrary media markup out of the DOM. CSP defaults to deny, restricts script, worker, image and IPC sources and denies forms, framing and object content. Native navigation regression tests passed. | Inline styles remain enabled for animation. A compromised trusted page can still operate permitted controls. |
| Tauri IPC and unintended access | Only the main window has subscribe, choose-folder, list-tracks, control, explicit presence consent and two fullscreen operations. No frontend shell, general filesystem or remote Origin grant. The picker supplies the root. Commands use generation-scoped IDs, strict schemas, bounded pages, checked ranges, queue revisions and edit confirmation flags. Presence enablement requires a separate native prompt. | A valid page can request repeated operations. Destructive library/history confirmations are UI and protocol safeguards, not a security boundary against an already compromised page. No broad IPC penetration testing. |
| Files replaced after discovery | Discovery skips links. Playback, probing, headers, analysis and bounded sidecar reads now check ancestor links, parent and file type again. On Windows a final reparse point is opened as such and the handle is rechecked. Playlist entries resolve against the current library. | Concurrent ancestor replacement, hard links, unusual reparse tags and all network-volume behavior have not been excluded. New checks add cold-open cost. |
| Resource pressure from metadata, artwork and lyrics | Added explicit Symphonia metadata and picture limits, a repeated timestamp cap while reading tags, and 4,096 deterministic malformed Unicode/timing inputs. Existing controls include 4 MiB LRC, 16,384 lines, 65,536 segments, JPEG/PNG thumbnails with 8,192-pixel side limits and a 128 MiB decoder allocation budget. Decoder, artwork, metadata and malformed media tests passed. | Parser-specific limits can vary. This was bounded generated-input testing, not coverage-guided native decoder fuzzing. A large permitted file or playlist rewrite can still consume significant memory or delay commands. |
| Cache corruption and local persistence | Existing version, length, checksum, ID, duplicate path, atomic replacement and history migration checks retained. Regression tests cover invalid stores and failed scans. Compatible same-folder scans keep the active session. A changed queue identity rejects replacement until playback stops. | Storage is local and unencrypted. OS permissions, backups and folder sync matter. File modification races and forced power loss were not simulated. |
| Outbound traffic and disclosure | Discord sharing is off at launch, session-only and requires native consent. It uses the existing local Discord transport without online cover lookup. No telemetry, user token or new remote endpoint was added. The release inventory and notices were screened for workstation paths. | Windows sampling saw zero established native host TCP sockets in the two role-separated profiles, but up to three WebView2 descendant connections to remote port 443. Destinations and content were not established. No claim of zero network traffic. The egui live artwork test explicitly queried a public sample and is separate from production. |
| Dependency supply chain | Locked offline builds, strict Clippy, direct review, RustSec and pnpm audit. The private installer was unpacked and compared against the verified payload. | No automated secret scanner or independent review of every transitive package. Unsigned artifacts require a trusted local source and separate hash verification. |

See [Tauri’s capability model](https://v2.tauri.app/security/capabilities/) for permission scope and [RustSec](https://rustsec.org/) for lockfile advisory coverage. cargo-audit 0.23.0 used database revision `c5d0516f42507460e57f18636b3dccc07e4344cb` with 1,663 advisories. Zero known vulnerability matches, four unmaintained warnings in the workspace lockfile. The warnings were ttf-parser 0.25.1 (RUSTSEC-2026-0192), zbus_names 4.3.4 (0371), zvariant 5.15.0 (0370) and zvariant_derive 5.15.0 (0372). None appear in the filtered Windows Universe graph. Recheck when updating egui and platform dependencies. pnpm reported 93 dependencies and zero advisories in all severity categories. No confirmed dependency vulnerability was found. Identified weaknesses addressed here include stale queue identities, post-discovery file substitution checks and excess timestamp buffering.

## Audio reliability

The existing Rust decode, conversion, resampling, ring buffer and CPAL output path remains in use. The Windows backend negotiates an f32 device stream and can convert channels or rate, apply volume, and pass through Windows mixing. Sample rate and f32 format do not establish bit-perfect delivery to a DAC. Natural completion starts a new session for the next entry. Final chunk and resampler flush tests passed, but seamless sample-continuous gapless playback is unverified and a transition gap is possible.

| Real FLAC source → reported stereo stream | First measured band | All precision bands ready | Longest observed progress interval |
|---|---:|---:|---:|
| 44.1 → 44.1 kHz | 72.7 ms | 3.122 s | 19.1 ms |
| 48 → 48 kHz | 97.8 ms | 2.901 s | 16.6 ms |
| 88.2 → 88.2 kHz | 91.3 ms | 3.135 s | 14.9 ms |
| 96 → 96 kHz | 73.6 ms | 2.860 s | 16.3 ms |
| 192 → 192 kHz | 109.8 ms | 2.901 s | 14.0 ms |

All five output tests reported zero dropped FFT blocks. The pause test observed 0 ns of additional **position** advance and at most 10.10 ms to a new frame after resume. Those figures describe the software playback clock, not acoustic latency. The ten-minute output soak ran across 96, 44.1 and 48 kHz FLAC sources with 600.015 s accumulated playback, 600.660 s wall time, a worst observed progress sampling interval of 78.75 ms and zero FFT drops. The soak began before the last file-open hardening edits. The subsequent five-rate integration tests used the revised file handling. A polling interval is not an underrun measurement.

WebView tests covered playing during full-track analysis, six rapid selections, pause, seek, resume, playlist and queue operations and a four-file same-root rescan. The separate 10,000-file benchmark measured indexing cost. This was automated output and clock testing. No physical listening, cable change, transport latency loopback or external capture was performed.

## Feature parity and verification

| Area | Candidate behavior | Evidence or limitation |
|---|---|---|
| Playlists | Native create, rename, confirmed delete, add, reorder, remove, play, append and unavailable rows | Existing Rust store and isolated UI create/rename/add/reorder/remove/append flow. Deletion and start are covered at the logic level. |
| Queue | Jump by queue position, add, move, remove, clear upcoming, cursor and pagination | ID-based library selection now survives reordering. Current and previous entries are protected from upcoming edits. |
| Library | Native folder picker, search, rescan and folder replacement | One root at a time as in the existing engine. Changing roots replaces playback. |
| Audio and playback | Device and stream readout, volume, stop, continuous playback switch, reopen Windows default | The OS chooses the device. Reopen is a new session, can interrupt sound and can count a new start. No exclusive mode or separate device picker. |
| Windows controls | OS play, pause, skip, stop, timeline and seek routing retained | Live temporary-session pause and seek test passed. Physical headset keys untested. |
| History | Collection on/off, review, confirmed clearing through Listening DNA | Existing per-library controls preserved, with settings shortcut. No user data cleared. |
| Discord | Optional title/artist/album and timestamps via shared desktop IPC | Native confirmation, session only, no automatic online artwork. Both local handshake tests passed without publishing. egui retains its separate optional artwork service and settings. |
| Appearance and visuals | Reduced motion, adaptive/economy/full quality, immersive intensity and lyric size | Ten settings sections, modal keyboard isolation and per-row controls. No redesign of the intro or player. |
| Existing features | Intro, Universe, search, Now Playing, live spectrum, ELRC, Immersive, Listening DNA and Analysis | Automated UI traversal, active lyric elements and unit tests. egui debug and the final production EXE responded and closed with exit code 0. Full egui manual parity was not performed. |

Automated results on Windows

* Baseline 323 regular Rust and 21 frontend tests. Final 328 regular Rust tests passed — 83 app, 210 core, 3 pipeline, 21 egui, 11 Universe. All nine ignored checks ran separately — five pipeline including indexing and soak, one Windows media test and three optional integration tests. Initial sandbox failures for the public sample and local Discord handshake cleared on the authorized retry. No Discord activity was published.
* Formatting, Clippy with warnings denied, workspace debug build and release Universe build passed. TypeScript, native and browser Vite builds, 22 Node tests and whitespace checks passed. Node tests cover adaptive policy and existing spectrum, Universe, palette and analytics behavior. No Windows protection was disabled. Packaging runs under Node because local PowerShell scripts are restricted on this host.
* Native WebView2 captures at 125% showed zero horizontal overflow in tested panels at 1280 × 800 and 960 × 640. A WebView2 scale override also exercised 1600 × 1000 at 100%. System scaling was unchanged. [Compact audio settings](phase-7/capture-compact.png) · [Playlist](phase-7/capture-playlists.png) · [Queue](phase-7/capture-queue.png) · [Library](phase-7/capture-library.png). Captures use an isolated test library.
* Logs, profile CSVs and script inputs remain under `target/phase7`. Release and rollback files are retained separately. Test FLAC duplicates were verified against the originals and removed from the fixture directory. Original music was left alone.

## Manual qualification checklist

- [ ] Compare Intel and RTX 4050 on the same power and refresh settings. Repeat the profile on AC and battery, isolated from compilers and installation work. Check multi-hour CPU, WebView private memory, GPU residency, artwork churn and device underruns.
- [ ] Play uninterrupted album transitions through a loopback capture, listen for gaps, verify mute and gain across pause, seek, fullscreen and rapid switches. Test default device changes and USB DAC unplug/reconnect, including paused recovery and a disconnected device at launch.
- [ ] Test sleep, hibernate, wake, display changes, high DPI on multiple monitors, hardware media keys, a large rescan during playback and a long session with background analysis.
- [ ] Exercise the final MSI on a clean Windows 11 account offline with and without Evergreen. Verify repair, interruption rollback, upgrades with real earlier payloads and preservation of backed-up playlists and history. Review the missing realfft standalone notice and re-audit before any wider distribution.
- [ ] Attribute the WebView2 background connections with platform diagnostics. Verify offline behavior and explicit Discord opt-in/off on a consented test account. Review media parsers, local file race handling and storage recovery separately.

## Reproduce the checks

```powershell
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --features aurelis-universe/desktop --locked --offline --jobs 4 -- -D warnings
cargo test --workspace --features aurelis-universe/desktop --locked --offline --jobs 4
cargo test --release -p aurelis-core --locked --offline --test pipeline_tail large_library_index -- --ignored --nocapture
node --test ui/aurelis/tests/*.test.mjs
node ui/aurelis/tests/universe.bench.mjs
```

For opt-in device tests set AURELIS_TEST_FLACS to a semicolon-separated list of local FLAC paths and run `cargo test --release -p aurelis-core --locked --offline --test pipeline_tail windows_ -- --ignored --nocapture --test-threads=1`. This plays on the default output and includes the soak. Optional integration tests require an interactive Windows desktop, Discord and access to the public sample catalog.

## Phase 7 change inventory

The following source files changed against the pre-phase manifest. This comparison excludes ignored build and rollback files. The report and four captures accompany the changes.

```text
.gitignore
Cargo.lock
crates/aurelis-app/src/application/desktop.rs
crates/aurelis-app/src/lib.rs
crates/aurelis-app/src/player_controller.rs
crates/aurelis-core/src/audio/album_art.rs
crates/aurelis-core/src/audio/decoder_stream.rs
crates/aurelis-core/src/audio/laboratory.rs
crates/aurelis-core/src/audio/metadata.rs
crates/aurelis-core/src/audio/mod.rs
crates/aurelis-core/src/library/lyrics.rs
crates/aurelis-core/src/local_file.rs
crates/aurelis-core/tests/pipeline_tail.rs
crates/aurelis-universe/Cargo.toml
crates/aurelis-universe/build.rs
crates/aurelis-universe/src/collection.rs
crates/aurelis-universe/src/main.rs
crates/aurelis-universe/src/player.rs
crates/aurelis-universe/src/presence.rs
crates/aurelis-universe/src/protocol.rs
crates/aurelis-universe/tauri.conf.json
packaging/windows/Aurelis.wxs
packaging/windows/INSTALL.txt
packaging/windows/build.mjs
packaging/windows/inventory.mjs
packaging/windows/licenses/dasp.txt
packaging/windows/licenses/mpl.txt
packaging/windows/licenses/webview2.txt
ui/aurelis/src/aurelis/Analyser.tsx
ui/aurelis/src/aurelis/NowPlaying.tsx
ui/aurelis/src/aurelis/audio.ts
ui/aurelis/src/aurelis/quality.ts
ui/aurelis/src/aurelis/sky.ts
ui/aurelis/src/native/LibraryPanel.tsx
ui/aurelis/src/native/NativeApp.tsx
ui/aurelis/src/native/bridge.ts
ui/aurelis/src/native/field.ts
ui/aurelis/src/native/panel.css
ui/aurelis/tests/quality.test.mjs
```
