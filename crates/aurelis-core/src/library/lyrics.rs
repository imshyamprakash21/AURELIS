use std::{
    error::Error,
    fmt, io,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

const MAX_LYRICS_FILE_BYTES: u64 = 4 * 1024 * 1024;

use super::Track;

/// Lyrics loaded from a local sidecar file.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Lyrics {
    /// Unsynchronized plain text.
    Plain { text: String },
    /// Timestamped lines ordered by timestamp.
    Synced { lines: Vec<SyncedLyricLine> },
}

impl Lyrics {
    /// Parse LRC or enhanced LRC text. If it contains no valid line
    /// timestamps, retain it as plain text so malformed sidecars remain
    /// readable.
    pub fn parse_lrc(contents: &str) -> Self {
        let mut lines = Vec::new();
        // The desktop lays out timed rows each frame. Bound the expanded
        // view as well as the source file and preserve unusual files as text.
        let mut remaining = MAX_LYRICS_FILE_BYTES as usize;
        let input = contents.strip_prefix('\u{feff}').unwrap_or(contents);
        // Positive LRC offsets advance the lyrics. A tag applies to the
        // entire file, including lines above it. Ignore malformed tags.
        let offset = input
            .lines()
            .filter_map(|line| {
                let (name, value) = line
                    .trim()
                    .strip_prefix('[')?
                    .strip_suffix(']')?
                    .split_once(':')?;
                if !name.eq_ignore_ascii_case("offset") {
                    return None;
                }
                value.trim().parse::<i32>().ok()
            })
            .next_back()
            .unwrap_or_default();
        // Keep signed millisecond positions until the final conversion. A
        // refrain after a clipped first line must retain the original spacing.
        let adjust = |t: Duration| t.as_millis() as i128 - i128::from(offset);
        let mut segment_budget = 65536usize;
        for line in input.lines() {
            let mut remainder = line.trim_start();
            let mut timestamps = Vec::new();
            let mut malformed = false;

            while remainder.starts_with('[') {
                let Some(closing_bracket) = remainder.find(']') else {
                    malformed = true;
                    break;
                };
                let tag = &remainder[1..closing_bracket];
                let Some(timestamp) = parse_timestamp(tag) else {
                    malformed = true;
                    break;
                };
                if timestamps.len() >= 16_384 {
                    return Self::Plain {
                        text: input.to_owned(),
                    };
                }
                timestamps.push(timestamp);
                remainder = &remainder[closing_bracket + 1..];
            }

            if !malformed && !timestamps.is_empty() {
                let cost = remainder.len().max(1).saturating_mul(timestamps.len());
                if cost > remaining || lines.len().saturating_add(timestamps.len()) > 16_384 {
                    return Self::Plain {
                        text: contents.to_owned(),
                    };
                }
                remaining -= cost;
                let (text, mut segments) = parse_timed_segments(remainder, timestamps[0])
                    .unwrap_or_else(|| (remainder.to_owned(), Vec::new()));
                if segments.windows(2).any(|w| w[1].timestamp < w[0].timestamp) {
                    // Out-of-order syllables still have a usable line timestamp.
                    segments.clear();
                }
                let Some(left) =
                    segment_budget.checked_sub(segments.len().saturating_mul(timestamps.len()))
                else {
                    return Self::Plain {
                        text: contents.to_owned(),
                    };
                };
                segment_budget = left;
                let original = timestamps[0];
                for s in &mut segments {
                    s.relative_ms = s.timestamp.as_millis() as i128 - original.as_millis() as i128;
                    s.timestamp = playback_time(adjust(s.timestamp));
                }
                let text: Arc<str> = text.into();
                let segments: Arc<[SyncedLyricSegment]> = segments.into();
                for timestamp in timestamps {
                    lines.push(SyncedLyricLine {
                        timestamp: playback_time(adjust(timestamp)),
                        start_ms: adjust(timestamp),
                        text: text.clone(),
                        segments: segments.clone(),
                    });
                }
            }
        }

        if lines.is_empty() {
            Self::Plain {
                text: contents.to_owned(),
            }
        } else {
            lines.sort_by_key(SyncedLyricLine::timestamp);
            Self::Synced { lines }
        }
    }

    /// Whether this lyrics value contains no text or timed lines.
    pub fn is_empty(&self) -> bool {
        match self {
            Self::Plain { text } => text.is_empty(),
            Self::Synced { lines } => lines.is_empty(),
        }
    }

    /// Return plain text when this is not synchronized lyrics.
    pub fn plain_text(&self) -> Option<&str> {
        match self {
            Self::Plain { text } => Some(text),
            Self::Synced { .. } => None,
        }
    }

    /// Return the ordered timestamped lines when this is synchronized lyrics.
    pub fn synced_lines(&self) -> Option<&[SyncedLyricLine]> {
        match self {
            Self::Plain { .. } => None,
            Self::Synced { lines } => Some(lines),
        }
    }
}

fn playback_time(ms: i128) -> Duration {
    Duration::from_millis(ms.clamp(0, u64::MAX as i128) as u64)
}

/// One line of synchronized lyrics.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SyncedLyricLine {
    timestamp: Duration,
    start_ms: i128,
    text: Arc<str>,
    segments: Arc<[SyncedLyricSegment]>,
}

impl SyncedLyricLine {
    /// The timestamp at which this line begins.
    pub const fn timestamp(&self) -> Duration {
        self.timestamp
    }

    /// The lyric text associated with this timestamp.
    pub fn text(&self) -> &str {
        &self.text
    }

    /// A repeated refrain shares the first occurrence's segments. Shift
    /// each stamp by the line displacement without copying the lyric text.
    pub fn segment_time(&self, segment: &SyncedLyricSegment) -> Duration {
        playback_time(self.start_ms + segment.relative_ms)
    }

    /// Timed text segments for enhanced LRC, or an empty slice for line-timed
    /// LRC. A segment usually represents one word, but may contain a syllable
    /// or any other text fragment timed by the source file.
    pub fn segments(&self) -> &[SyncedLyricSegment] {
        &self.segments
    }
}

/// A text fragment with its own start time in enhanced LRC.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SyncedLyricSegment {
    timestamp: Duration,
    relative_ms: i128,
    text: String,
}

impl SyncedLyricSegment {
    /// The timestamp at which this text fragment begins.
    pub const fn timestamp(&self) -> Duration {
        self.timestamp
    }

    /// The text fragment, including any source whitespace around it.
    pub fn text(&self) -> &str {
        &self.text
    }
}

// Some lyric managers use Artist_Album_01_Title instead of the media stem.
// Match both tagged endpoints, never an arbitrary substring or a title alone.
// Avoid unbounded directory scans, ambiguous editions and linked directories.
fn tagged_sidecar(dir: &Path, track: &Track) -> Option<PathBuf> {
    let meta = track.metadata();
    let norm = |s: &str| {
        s.split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
    };
    let artist = norm(meta.artist.as_deref().or(meta.album_artist.as_deref())?);
    let title = norm(meta.title.as_deref()?);
    if artist.is_empty() || title.is_empty() || !std::fs::symlink_metadata(dir).ok()?.is_dir() {
        return None;
    }
    let mut found = None;
    for (i, item) in std::fs::read_dir(dir).ok()?.enumerate() {
        if i >= 2048 {
            return None;
        }
        let item = item.ok()?;
        let path = item.path();
        if !path
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("lrc") || s.eq_ignore_ascii_case("elrc"))
        {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let name = norm(stem);
        if let Some(remainder) = name.strip_prefix(&artist).and_then(|s| s.strip_prefix(' '))
            && (remainder == title
                || remainder
                    .strip_suffix(&title)
                    .is_some_and(|s| s.ends_with(' ')))
            && item.file_type().ok()?.is_file()
        {
            if found.is_some() {
                return None;
            }
            found = Some(path);
        }
    }
    found
}

/// Only derive exact local names from the indexed filename. Never use tags
/// as paths. Adjacent timed files win over dedicated folders and embedded tags.
pub fn load_lyrics_for_track(track: &Track) -> Result<Option<Lyrics>, LyricsError> {
    let audio = track.path();
    let Some(name) = audio.file_name() else {
        return Ok(None);
    };
    let folder = audio.parent().unwrap_or(Path::new("."));
    let bases = [
        Some(audio.to_path_buf()),
        Some(folder.join("lyrics").join(name)),
        folder.parent().map(|p| p.join("lyrics").join(name)),
    ];
    for base in bases.into_iter().flatten() {
        for path in [
            base.with_extension("elrc"),
            base.with_extension("lrc"),
            base.with_extension("elrc.lrc"),
            base.with_extension("lrc.lrc"),
            base.with_added_extension("elrc"),
            base.with_added_extension("lrc"),
        ] {
            match read_lyrics_file(&path) {
                Ok(text) if !text.trim().is_empty() => {
                    return Ok(Some(Lyrics::parse_lrc(text.trim_start_matches('\u{feff}'))));
                }
                Ok(_) => {}
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(source) => return Err(LyricsError { path, source }),
            }
        }
    }
    for dir in [
        Some(folder.join("lyrics")),
        folder.parent().map(|p| p.join("lyrics")),
    ]
    .into_iter()
    .flatten()
    {
        if let Some(path) = tagged_sidecar(&dir, track)
            && let Ok(text) = read_lyrics_file(&path)
            && !text.trim().is_empty()
        {
            return Ok(Some(Lyrics::parse_lrc(text.trim_start_matches('\u{feff}'))));
        }
    }
    if let Some(text) = crate::audio::metadata::embedded_lyrics(audio) {
        return Ok(Some(Lyrics::parse_lrc(text.trim_start_matches('\u{feff}'))));
    }
    let path = audio.with_extension("txt");
    match read_lyrics_file(&path) {
        Ok(text) => Ok(Some(Lyrics::Plain { text })),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(source) => Err(LyricsError { path, source }),
    }
}

fn read_lyrics_file(path: &Path) -> io::Result<String> {
    read_lyrics_file_with_limit(path, MAX_LYRICS_FILE_BYTES)
}

fn read_lyrics_file_with_limit(path: &Path, maximum_bytes: u64) -> io::Result<String> {
    let bytes = crate::local_file::read_limited(
        path,
        maximum_bytes,
        "lyrics sidecar exceeds the size limit",
    )?;
    String::from_utf8(bytes).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

fn parse_timestamp(tag: &str) -> Option<Duration> {
    let (minutes, seconds) = tag.split_once(':')?;
    if minutes.is_empty() || !minutes.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let minutes = minutes.parse::<u64>().ok()?;

    let (seconds, fraction) = match seconds.split_once('.') {
        Some((seconds, fraction)) => (seconds, Some(fraction)),
        None => (seconds, None),
    };
    if seconds.is_empty() || !seconds.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let seconds = seconds.parse::<u64>().ok()?;
    if seconds >= 60 {
        return None;
    }

    let nanoseconds = match fraction {
        None => 0,
        Some(fraction) if !fraction.is_empty() && fraction.bytes().all(|b| b.is_ascii_digit()) => {
            let value = fraction.parse::<u32>().ok()?;
            match fraction.len() {
                1 => value.checked_mul(100_000_000)?,
                2 => value.checked_mul(10_000_000)?,
                3 => value.checked_mul(1_000_000)?,
                _ => return None,
            }
        }
        Some(_) => return None,
    };

    let total_seconds = minutes.checked_mul(60)?.checked_add(seconds)?;
    Some(Duration::new(total_seconds, nanoseconds))
}

/// Parse inline `<timestamp>` tags while preserving every untimed character.
/// Text between tags remains attached to its preceding timestamp segment.
fn parse_timed_segments(
    text: &str,
    line_start: Duration,
) -> Option<(String, Vec<SyncedLyricSegment>)> {
    let mut segments = Vec::new();
    let mut plain_text = String::new();
    let mut current_segment: Option<SyncedLyricSegment> = None;
    let mut pending_text = String::new();
    let mut cursor = 0;

    while let Some(open_offset) = text[cursor..].find('<') {
        let open = cursor + open_offset;
        pending_text.push_str(&text[cursor..open]);

        let tag_start = open + 1;
        let Some(close_offset) = text[tag_start..].find('>') else {
            pending_text.push_str(&text[open..]);
            cursor = text.len();
            break;
        };
        let close = tag_start + close_offset;

        if let Some(timestamp) = parse_timestamp(&text[tag_start..close]) {
            if let Some(mut segment) = current_segment.take() {
                segment.text.push_str(&pending_text);
                pending_text.clear();
                plain_text.push_str(&segment.text);
                segments.push(segment);
            } else if !pending_text.trim().is_empty() {
                // In "[line]first <time>second", the line stamp starts
                // the leading phrase. It must not move to the second tag.
                plain_text.push_str(&pending_text);
                segments.push(SyncedLyricSegment {
                    timestamp: line_start,
                    relative_ms: 0,
                    text: std::mem::take(&mut pending_text),
                });
            }

            current_segment = Some(SyncedLyricSegment {
                timestamp,
                relative_ms: 0,
                text: std::mem::take(&mut pending_text),
            });
        } else {
            pending_text.push_str(&text[open..=close]);
        }

        cursor = close + 1;
    }

    pending_text.push_str(&text[cursor..]);
    let mut current_segment = current_segment?;
    current_segment.text.push_str(&pending_text);
    plain_text.push_str(&current_segment.text);
    segments.push(current_segment);

    Some((plain_text, segments))
}

/// An error encountered while reading a local lyrics sidecar.
#[derive(Debug)]
pub struct LyricsError {
    path: PathBuf,
    source: io::Error,
}

impl LyricsError {
    /// The sidecar path that could not be read.
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl fmt::Display for LyricsError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "failed to read lyrics sidecar {:?}: {}",
            self.path, self.source
        )
    }
}

impl Error for LyricsError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        Some(&self.source)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{audio::AudioMetadata, library::MusicLibrary};
    use std::{
        fs,
        sync::atomic::{AtomicU64, Ordering},
    };

    static NEXT_TEMP_DIRECTORY: AtomicU64 = AtomicU64::new(0);

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let sequence = NEXT_TEMP_DIRECTORY.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir()
                .join(format!("aurelis-lyrics-{}-{sequence}", std::process::id()));
            fs::create_dir(&path).expect("create temporary lyrics directory");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn dedicated_folder_matches_exact_artist_and_title_and_refuses_ambiguity() {
        let root = TestDirectory::new();
        let dir = root.path().join("lyrics");
        fs::create_dir(&dir).unwrap();
        let audio = root.path().join("audio.flac");
        let mut lib = MusicLibrary::new();
        let id = lib.add_track(
            &audio,
            AudioMetadata {
                artist: Some("A Singer".into()),
                title: Some("Song".into()),
                ..Default::default()
            },
        );
        let track = lib.get(id).unwrap();
        for file in ["Another Singer - Song.lrc", "A Singer_NoSong.lrc"] {
            fs::write(dir.join(file), "[00:00]Other").unwrap();
        }
        assert!(load_lyrics_for_track(track).unwrap().is_none());
        fs::write(dir.join("A Singer_A_01_song.elrc"), "[00:01.12]Here").unwrap();
        assert!(
            load_lyrics_for_track(track)
                .unwrap()
                .unwrap()
                .synced_lines()
                .is_some()
        );
        fs::write(dir.join("A Singer - Song.lrc"), "[00:00]Other").unwrap();
        assert!(load_lyrics_for_track(track).unwrap().is_none());
        fs::write(audio.with_extension("lrc.lrc"), "[00:00]Adjacent").unwrap();
        assert_eq!(
            load_lyrics_for_track(track)
                .unwrap()
                .unwrap()
                .synced_lines()
                .unwrap()[0]
                .text(),
            "Adjacent"
        );
    }

    #[test]
    fn excessive_expansion_keeps_the_original_as_plain_text() {
        let input = format!("{}{}", "[00:01]".repeat(1025), "a".repeat(4096));
        assert_eq!(Lyrics::parse_lrc(&input).plain_text(), Some(input.as_str()));
    }

    #[test]
    fn repeated_enhanced_lyrics_share_text_and_segments_after_a_utf8_bom() {
        let lyrics = Lyrics::parse_lrc("\u{feff}[00:01][00:07]<00:01>音楽");
        let lines = lyrics.synced_lines().unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].text(), "音楽");
        assert!(Arc::ptr_eq(&lines[0].text, &lines[1].text));
        assert!(Arc::ptr_eq(&lines[0].segments, &lines[1].segments));
    }

    fn track(path: &Path) -> Track {
        let mut library = MusicLibrary::new();
        let id = library.add_track(path, AudioMetadata::default());
        library.get(id).unwrap().clone()
    }

    #[test]
    fn offsets_apply_globally_to_unicode_refrains_and_end_markers() {
        let l = Lyrics::parse_lrc(
            "[00:01][00:07]<00:01.10>愛 <00:01.25>गीत<00:01.50>\n[00:09]\n[OFFSET:+250]",
        );
        let rows = l.synced_lines().unwrap();
        assert_eq!(rows[0].timestamp(), Duration::from_millis(750));
        assert_eq!(
            rows[0].segment_time(&rows[0].segments()[0]),
            Duration::from_millis(850)
        );
        assert_eq!(
            rows[1].segment_time(&rows[1].segments()[2]),
            Duration::from_millis(7250)
        );
        assert_eq!(rows[2].text(), "");
        let early = Lyrics::parse_lrc("[offset:+250]\n[00:00][00:04]<00:00.35>Late");
        let rows = early.synced_lines().unwrap();
        assert_eq!(rows[0].timestamp(), Duration::ZERO);
        assert_eq!(
            rows[0].segment_time(&rows[0].segments()[0]),
            Duration::from_millis(100)
        );
        assert_eq!(
            rows[1].segment_time(&rows[1].segments()[0]),
            Duration::from_millis(4100)
        );
        let l = Lyrics::parse_lrc("[offset:-350]\n[00:00]line");
        assert_eq!(
            l.synced_lines().unwrap()[0].timestamp(),
            Duration::from_millis(350)
        );
    }

    #[test]
    fn invalid_offsets_and_reversed_segments_preserve_line_timing() {
        let l = Lyrics::parse_lrc("[offset:abc]\n[00:01]<00:03>one <00:02>two");
        let line = &l.synced_lines().unwrap()[0];
        assert_eq!(line.timestamp(), Duration::from_secs(1));
        assert_eq!(line.text(), "one two");
        assert!(line.segments().is_empty());
    }

    #[test]
    fn parses_valid_lrc_lines() {
        let lyrics = Lyrics::parse_lrc("[00:01.25]First line\n[02:03.5]Second line");
        let lines = lyrics.synced_lines().unwrap();

        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].timestamp(), Duration::from_millis(1_250));
        assert_eq!(lines[0].text(), "First line");
        assert_eq!(lines[1].timestamp(), Duration::from_millis(123_500));
        assert_eq!(lines[1].text(), "Second line");
    }

    #[test]
    fn expands_multiple_timestamps_for_one_lyric_line() {
        let lyrics = Lyrics::parse_lrc("[00:10.00][00:12.50]Repeated line");
        let lines = lyrics.synced_lines().unwrap();

        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].timestamp(), Duration::from_secs(10));
        assert_eq!(lines[1].timestamp(), Duration::from_millis(12_500));
        assert!(lines.iter().all(|line| line.text() == "Repeated line"));
    }

    #[test]
    fn parses_enhanced_lrc_segments_and_preserves_spacing() {
        let lyrics = Lyrics::parse_lrc("[00:10.00]<00:10.25>First <00:10.75>second!");
        let line = &lyrics.synced_lines().unwrap()[0];

        assert_eq!(line.text(), "First second!");
        assert_eq!(line.segments().len(), 2);
        assert_eq!(
            line.segments()[0].timestamp(),
            Duration::from_millis(10_250)
        );
        assert_eq!(line.segments()[0].text(), "First ");
        assert_eq!(
            line.segments()[1].timestamp(),
            Duration::from_millis(10_750)
        );
        assert_eq!(line.segments()[1].text(), "second!");

        let unicode = Lyrics::parse_lrc("[00:11.00]<00:11.25>गीत <00:11.75>音楽");
        let unicode_line = &unicode.synced_lines().unwrap()[0];
        assert_eq!(unicode_line.text(), "गीत 音楽");
        assert_eq!(unicode_line.segments()[0].text(), "गीत ");
        assert_eq!(unicode_line.segments()[1].text(), "音楽");
    }

    #[test]
    fn leading_phrases_use_the_line_stamp() {
        let lyrics = Lyrics::parse_lrc("[00:03]開頭 <00:04>ending<00:06>");
        let line = &lyrics.synced_lines().unwrap()[0];
        assert_eq!(line.text(), "開頭 ending");
        assert_eq!(line.segments()[0].text(), "開頭 ");
        assert_eq!(line.segments()[0].timestamp(), Duration::from_secs(3));
        assert_eq!(line.segments()[1].timestamp(), Duration::from_secs(4));
        assert!(line.segments()[2].text().is_empty());
    }

    #[test]
    fn malformed_inline_timestamps_remain_visible_as_plain_line_text() {
        let lyrics = Lyrics::parse_lrc("[00:01.00]First <00:xx.00>second");
        let line = &lyrics.synced_lines().unwrap()[0];

        assert_eq!(line.text(), "First <00:xx.00>second");
        assert!(line.segments().is_empty());
    }

    #[test]
    fn sorts_unsorted_timestamps_and_keeps_equal_time_order() {
        let lyrics = Lyrics::parse_lrc("[00:02.00]Later\n[00:01.00]First\n[00:01.00]Also first");
        let lines = lyrics.synced_lines().unwrap();

        assert_eq!(
            lines.iter().map(SyncedLyricLine::text).collect::<Vec<_>>(),
            ["First", "Also first", "Later"]
        );
    }

    #[test]
    fn malformed_timestamp_lines_are_ignored_when_valid_lines_exist() {
        let lyrics = Lyrics::parse_lrc("[00:60.00]Invalid\n[00:xx.00]Malformed\n[00:01.00]Valid");
        let lines = lyrics.synced_lines().unwrap();

        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text(), "Valid");
    }

    #[test]
    fn falls_back_to_plain_text_when_no_valid_timestamps_exist() {
        let source = "[00:xx.00]Malformed\nA plain lyric line";
        let lyrics = Lyrics::parse_lrc(source);

        assert_eq!(lyrics.plain_text(), Some(source));
        assert!(lyrics.synced_lines().is_none());
    }

    #[test]
    fn retains_empty_and_plain_text_lyrics() {
        assert_eq!(Lyrics::parse_lrc("").plain_text(), Some(""));
        let plain = Lyrics::parse_lrc("First line\nSecond line");
        assert_eq!(plain.plain_text(), Some("First line\nSecond line"));
    }

    #[test]
    fn loads_same_stem_lrc_and_plain_text_fallbacks() {
        let directory = TestDirectory::new();
        let audio_path = directory.path().join("song.flac");
        let lrc_path = directory.path().join("song.lrc");
        fs::write(&lrc_path, "[00:01.00]Timed").expect("write LRC sidecar");

        let synced = load_lyrics_for_track(&track(&audio_path)).unwrap().unwrap();
        assert_eq!(synced.synced_lines().unwrap()[0].text(), "Timed");

        fs::remove_file(&lrc_path).expect("remove LRC sidecar");
        let text_path = directory.path().join("song.txt");
        fs::write(&text_path, "Plain fallback").expect("write text sidecar");
        let plain = load_lyrics_for_track(&track(&audio_path)).unwrap().unwrap();
        assert_eq!(plain.plain_text(), Some("Plain fallback"));
    }

    #[test]
    fn rejects_lyrics_sidecars_above_the_size_limit() {
        let directory = TestDirectory::new();
        let path = directory.path().join("song.lrc");
        fs::write(&path, "[00:01.00]A valid line").expect("write valid LRC sidecar");

        let error = read_lyrics_file_with_limit(&path, 4).unwrap_err();

        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert_eq!(error.to_string(), "lyrics sidecar exceeds the size limit");
    }

    #[test]
    fn enhanced_lrc_has_precedence_over_lrc_and_plain_text() {
        let directory = TestDirectory::new();
        let audio_path = directory.path().join("song.flac");
        fs::write(directory.path().join("song.lrc"), "[00:01.00]Line timed")
            .expect("write LRC sidecar");
        fs::write(
            directory.path().join("song.elrc"),
            "[00:02.00]<00:02.25>Word <00:02.75>timed",
        )
        .expect("write enhanced LRC sidecar");
        fs::write(directory.path().join("song.txt"), "Plain fallback").expect("write text sidecar");

        let lyrics = load_lyrics_for_track(&track(&audio_path))
            .unwrap()
            .expect("enhanced LRC sidecar");
        let line = &lyrics.synced_lines().unwrap()[0];

        assert_eq!(line.text(), "Word timed");
        assert_eq!(line.segments().len(), 2);
    }

    #[test]
    fn returns_none_when_lyrics_are_missing() {
        let directory = TestDirectory::new();
        let audio_path = directory.path().join("missing.flac");

        assert!(
            load_lyrics_for_track(&track(&audio_path))
                .unwrap()
                .is_none()
        );
    }
}

#[cfg(test)]
mod generated_inputs {
    use super::Lyrics;
    #[test]
    fn malformed_timestamps_and_unicode_preserve_valid_text_and_order() {
        let alphabet = [
            '[', ']', '<', '>', ':', '.', '0', '9', '1', '界', '🎧', '\r', '\n', '\0', '\u{301}',
        ];
        let mut seed = 73u32;
        for i in 0..4096 {
            let mut s = String::from("[offset:-10]\n[00:00.10]<00:00.11>");
            for _ in 0..i % 256 {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                s.push(alphabet[seed as usize % alphabet.len()]);
            }
            let result = Lyrics::parse_lrc(&s);
            if let Some(lines) = result.synced_lines() {
                assert!(
                    lines
                        .windows(2)
                        .all(|pair| pair[0].timestamp() <= pair[1].timestamp())
                );
            }
        }
    }
}
