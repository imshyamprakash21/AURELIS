# AURELIS Music Player

**In development**

AURELIS is a local-first Rust music player and library toolkit. AURELIS includes a native desktop player and a terminal diagnostic interface. Both use the same Rust audio engine, library scanner, artwork cache, and application playback controller.

The project is version `0.1.0` and remains under active development. The core crate handles audio playback and the artwork visual model. The application crate provides library and playback workflows, command routing, terminal input, and shared presentation helpers; the desktop crate provides the native window, UI, and nonblocking artwork and lyric presentation.

## Build and test

Use a stable Rust toolchain that supports the Rust 2024 edition.

```powershell
cargo check --workspace
cargo test --workspace
cargo run -p aurelis-app -- --help
```

## Run

For everyday playback, launch the optimized desktop build with `cargo run --release -p aurelis-desktop`. On Windows you can then open `target\release\aurelis-desktop.exe` directly. Run the Cargo command again after changing the source.

For development, use `cargo run -p aurelis-desktop`.
Use `cargo run -p aurelis-app -- --help` for the command-line diagnostic interface.

```powershell
# Play a file
cargo run -p aurelis-app -- "C:\Music\song.flac"

# Browse a local library
cargo run -p aurelis-app -- library "C:\Music"

# Search the library
cargo run -p aurelis-app -- library-search "C:\Music" "Blue Train"

# Filter and sort a library query
cargo run -p aurelis-app -- library-query "C:\Music" --artist "John Coltrane" --sort album --order asc

# Play every discovered track in order
cargo run -p aurelis-app -- library-play "C:\Music" --all

# Display technical metadata
cargo run -p aurelis-app -- --info "C:\Music\song.flac"
```

Run `aurelis-app --help` for the complete command list. Library scanning currently recognizes FLAC, MP3, AAC, M4A, OGG, and WAV file extensions. Direct playback uses the file decoders provided by Symphonia.

During playback, left/right arrows seek by five seconds; `p` pauses, `r` resumes, `s` stops, and `q` quits. Library playback also supports `n`/`b` for next/previous track and `c` to clear the remaining queue. Press `d` for details, including artwork during library playback. In line-based input, `status` and `show` also work. The Windows console handles one key at a time, so `s` immediately stops playback.

The desktop Now Playing view exposes queue controls to play, reorder, remove, and clear upcoming tracks. Library and search rows can add tracks to the queue; clearing upcoming tracks leaves current playback running.

## Desktop playback controls

With the player focused, press Space to play or pause. Use the left and right arrows or scroll horizontally to seek in five-second steps. Text fields keep their usual editing shortcuts.

On Windows, play a track to activate the media session. Windows can then route play, pause, stop, previous, next, fast-forward, rewind and position changes to AURELIS, including when minimized. A touchpad tap assigned to **Play/pause** in Windows uses the same controls as media keys and headset buttons. Manufacturer-specific gestures depend on which events the driver sends.

## Discord activity

The desktop player can show **Listening to AURELIS** through [Discord Rich Presence](https://docs.discord.com/developers/discord-social-sdk/development-guides/setting-rich-presence). Sharing starts off. It uses the running Discord desktop client and needs no bot token, client secret, subscription or hosted service.

1. In AURELIS, click **Discord · Off** in the sidebar and choose **Enable sharing**. The official AURELIS Application ID is filled in for you.
2. Play a song with Discord desktop open. Check Discord's activity privacy settings if friends can't see the activity. The sidebar shows **Sharing** when Discord acknowledges the update.

While playing, AURELIS sends the title (or file stem if the title is missing), tagged artist and album, and timestamps to Discord. When you pause or stop, the live card shows the song, artist, and time since playback, such as **Paused 5m ago** or **Played 3w ago**.

Closing AURELIS clears the live card. With sharing enabled, AURELIS saves the last shared song, time and available cover URL in `discord-last.json` beside its Discord settings. Reopening the player restores the card before you scan your library. Turning off sharing clears the saved song and switches off online cover lookups. Discord manages the separate Recent Activity list.

For artwork, click **Discord · Sharing** and turn on **Online album covers**. This optional setting sends the tagged album artist (or artist) and album title to Apple's iTunes catalog. AURELIS shares a matching public image URL with Discord and never uploads your local artwork. Missing tags, offline playback or an unmatched album can leave Discord showing its default image.

The preference and public ID are stored in `%APPDATA%\Aurelis\discord.json` on Windows or `$XDG_CONFIG_HOME/Aurelis/discord.json` (default `~/.config/Aurelis/discord.json`) on Unix. To use a custom Discord application, enter its public Application ID in the sidebar settings or set `AURELIS_DISCORD_APP_ID` when building a custom desktop binary.

## Library data

The library index is stored under `.aurelis_cache/library-index.json` inside each scanned music folder. It is rebuilt when missing or invalid and is ignored by Git. AURELIS does not require network access or a database for local playback and scanning.

Desktop playlists are stored per library at `.aurelis_cache/playlists.json`. Playlists keep track paths and order across scans. Tracks that are missing from the current library remain visible in their playlist so they can be removed, and a damaged playlist file is reported without being overwritten.

A failed scan of the selected folder keeps the open library and playback session. An incomplete scan lists only discovered paths and leaves the previous index on disk. Playlist files have a 64 MiB limit. AURELIS expects regular cache files and a real cache directory. Lyrics fall back to plain text if timing expansion exceeds 4 MiB or 16,384 timed rows.

The desktop Universe view maps up to 72 real library tracks as selectable stars and upcoming queue entries as orbiting objects around the AURELIS Core. The Core and queue respond to the actual playback state. Select a track to play it or add it to the queue; select the Core to open Now Playing. Larger libraries are sampled deterministically across their track list, while the full library remains available in Library.

The desktop Analytics page records successful playback starts for the selected library in `.aurelis_cache/listening-history.json`. It shows recent plays, most-played tracks and artists, and unique track/artist counts from that saved history. The file stays on the device and retains the newest 4,096 starts; these counts describe playback starts and do not estimate listening time. Invalid history is reported and left untouched.

The desktop Listening DNA page derives a descriptive profile from that same retained history: known-tag genre mix, unique tracks and artists, and repeat starts inside the retained window. It makes no personality claims, excludes untagged starts from genre shares, and does not estimate listening time. Older history without saved genre tags remains readable.

The core library also provides APIs for local LRC/enhanced-LRC/plain-text lyrics, artwork discovery and caching, and artwork-derived visual colors. The desktop library supports persistent playlists with create, rename, delete, ordered track editing, and play or queue actions. The desktop Now Playing screen loads same-stem `.elrc`, `.lrc`, or `.txt` sidecars off the UI thread, keeps a bounded cache for the current library, follows synchronized lines and enhanced timed text segments using the real playback position, and scrolls the current line into view; plain text remains scrollable in its original language. It also displays a real 40-band logarithmic spectrum derived from output PCM, with FFT processing isolated from the real-time audio callback, and provides an output-volume slider in the persistent transport. Volume changes take effect during playback and remain in memory for the current application session. Artwork is loaded lazily from embedded JPEG/PNG data first, then explicit albumart files, then common folder names such as cover, folder, front, album, and artwork; the cache retains hits and misses until cleared. The desktop presentation decodes artwork off the UI thread and passes a bounded pixel sample to the core visual model, caching each track's derived visual for the current library. Now Playing uses the resulting dominant and accent colors for a subtle background tint and artist accent, transitioning over 200 ms when artwork changes. Missing or invalid artwork returns to the fixed AURELIS theme. The screen reports artwork availability, format, and source filename (or embedded source); the terminal reports artwork metadata without drawing image pixels.

## Known limitation

Live playback depends on an available system audio output device and working drivers. Hardware output should be verified on the target machine; automated tests cover decoding and application logic without claiming successful hardware playback.

Desktop lyrics load same-stem `.elrc` files first, then `.lrc`, then `.txt`. Both timed formats support line timestamps; inline `<mm:ss.xx>` segments in either `.elrc` or `.lrc` are highlighted against playback position. Embedded lyrics are not implemented.

## License

AURELIS is licensed under the MIT License. See [LICENSE](LICENSE).
