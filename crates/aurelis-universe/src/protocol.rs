use aurelis_app::{DesktopApplication, DesktopPlaybackState, Lyrics, PlaybackView, TrackSummary};
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Control {
    Collection { request: crate::collection::Request },
    Stop,
    Rescan,
    Reopen,
    AutoAdvance { enabled: bool },
    Presence { enabled: bool },
    Journal { offset: usize, revision: u64 },
    Collect { enabled: bool },
    ClearHistory { confirmed: bool },
    Analyse { index: usize },
    CancelAnalysis,
    ImportLyrics { index: usize, text: String },
    Play { index: usize },
    Toggle,
    Next,
    Previous,
    Seek { index: usize, seconds: f64 },
    Volume { value: f32 },
    Visible { value: bool },
    Acknowledge { frame: u64 },
    Catalog { offset: usize },
    Covers { indices: Vec<usize> },
}

impl Control {
    pub fn validate(&self) -> Result<(), &'static str> {
        match self {
            Self::ImportLyrics { text, .. }
                if text.len() > 256 * 1024 || text.trim().is_empty() || text.contains('\0') =>
            {
                Err("Choose UTF-8 lyrics up to 256 KiB.")
            }
            Self::Collection { request } => request.validate(),
            Self::ClearHistory { confirmed: false } => Err("Confirmation required."),
            Self::Covers { indices } if indices.len() > 24 => Err("Too many cover requests."),
            Self::Seek { seconds, .. }
                if !seconds.is_finite() || !(0.0..=u32::MAX as f64).contains(seconds) =>
            {
                Err("Invalid seek position.")
            }
            Self::Volume { value } if !(0.0..=1.0).contains(value) => Err("Invalid volume."),
            _ => Ok(()),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PageRequest {
    pub generation: u32,
    pub request: u32,
    pub offset: usize,
    pub query: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    pub index: usize,
    title: String,
    artist: Option<String>,
    album: Option<String>,
    genre: Option<String>,
    year: Option<String>,
    file: String,
    container: Option<&'static str>,
    average_kbps: Option<u32>,
    codec: String,
    rate: Option<u32>,
    depth: Option<u16>,
    channels: Option<u16>,
    duration: Option<f64>,
}

pub(crate) fn clean(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(512).collect()
}

/// Only the fields needed to build the discovery index. Queue offsets are
/// generation-local, whereas the opaque string key survives cached rescans.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    id: String,
    title: String,
    artist: Option<String>,
    album: Option<String>,
    album_artist: Option<String>,
    genre: Option<String>,
    fresh: bool,
}

impl Recording {
    pub fn from(app: &DesktopApplication, track: &TrackSummary) -> Self {
        let tags = app.track_metadata(track.id);
        Self {
            id: track.id.to_string(),
            title: clean(&track.title),
            artist: tags
                .and_then(|t| t.artist.as_deref().or(t.album_artist.as_deref()))
                .map(clean),
            album: tags.and_then(|t| t.album.as_deref()).map(clean),
            album_artist: tags.and_then(|t| t.album_artist.as_deref()).map(clean),
            genre: track.genre.as_deref().map(clean),
            fresh: app.newly_indexed(track.id),
        }
    }
}

fn container(h: &[u8; 12], codec: &str) -> Option<&'static str> {
    match &h[..4] {
        b"fLaC" => Some("FLAC"),
        b"OggS" => Some("Ogg"),
        b"RIFF" | b"RF64" if &h[8..] == b"WAVE" => Some("WAV"),
        b"FORM" if matches!(&h[8..], b"AIFF" | b"AIFC") => Some("AIFF"),
        _ if &h[4..8] == b"ftyp" => Some("MPEG-4"),
        _ if codec == "MP3" && (&h[..3] == b"ID3" || h[0] == 255 && h[1] & 224 == 224) => {
            Some("MP3")
        }
        _ if codec == "AAC" && h[0] == 255 && h[1] & 246 == 240 => Some("ADTS"),
        _ => None,
    }
}
impl Song {
    pub fn from(app: &DesktopApplication, index: usize, t: &TrackSummary) -> Self {
        let tags = app.track_metadata(t.id);
        Self {
            index,
            title: clean(&t.title),
            artist: tags
                .and_then(|m| m.artist.as_deref().or(m.album_artist.as_deref()))
                .map(clean),
            album: tags.and_then(|m| m.album.as_deref()).map(clean),
            year: t.year.as_deref().map(clean),
            genre: t.genre.as_deref().map(clean),
            file: t
                .path
                .file_name()
                .map(|s| clean(&s.to_string_lossy()))
                .unwrap_or_default(),
            container: None,
            average_kbps: None,
            codec: clean(&t.codec),
            rate: t.sample_rate,
            depth: t.bit_depth,
            channels: t.channels,
            duration: t.duration.map(|t| t.as_secs_f64()),
        }
    }

    // Read only the selected file's short header, never the full catalog.
    // The average includes container overhead, artwork and tags.
    pub fn selected(app: &DesktopApplication, index: usize, t: &TrackSummary) -> Self {
        use std::io::Read;
        let mut song = Self::from(app, index, t);
        if let Ok(mut file) = aurelis_app::open_media(&t.path) {
            if let (Some(seconds), Ok(meta)) = (song.duration, file.metadata())
                && seconds > 0.0
                && meta.len() > 0
            {
                song.average_kbps = Some((meta.len() as f64 * 0.008 / seconds).round() as u32);
            }
            let mut header = [0; 12];
            if file.read_exact(&mut header).is_ok() {
                song.container = container(&header, &song.codec);
            }
        }
        song
    }

    pub fn search_text(&self) -> String {
        format!(
            "{}\n{}\n{}",
            self.title,
            self.artist.as_deref().unwrap_or_default(),
            self.album.as_deref().unwrap_or_default()
        )
        .to_lowercase()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transport {
    pub index: Option<usize>,
    pub cursor: Option<usize>,
    pub queue_length: usize,
    pub sharing: bool,
    pub auto_advance: bool,
    pub revision: u32,
    pub status: &'static str,
    pub elapsed: f64,
    pub duration: Option<f64>,
    pub rate: Option<u32>,
    pub device: Option<String>,
    pub channels: Option<usize>,
    pub volume: f32,
    pub live_ms: Option<u64>,
    pub starts: usize,
    pub artists: usize,
    pub unique: usize,
    pub repeats: usize,
}

impl Transport {
    pub fn snapshot(
        app: &DesktopApplication,
        view: &PlaybackView,
        revision: u32,
        sharing: bool,
    ) -> Self {
        let dna = &app.listening_analytics().listening_dna;
        let output = app.output_configuration();
        Self {
            index: view.current_track_id.and_then(|id| app.track_index(id)),
            cursor: view.current_queue_index,
            queue_length: view.queue_track_ids.len(),
            sharing,
            auto_advance: app.auto_advance(),
            revision,
            status: match view.state {
                DesktopPlaybackState::Playing => "playing",
                DesktopPlaybackState::Paused => "paused",
                DesktopPlaybackState::Stopped => "stopped",
                DesktopPlaybackState::Finished => "finished",
            },
            elapsed: view.position.as_secs_f64(),
            duration: view.duration.map(|d| d.as_secs_f64()),
            rate: output.as_ref().map(|o| o.spec.sample_rate),
            device: output.as_ref().and_then(|o| o.device.as_deref()).map(clean),
            channels: output.as_ref().map(|o| o.spec.channels),
            volume: view.volume,
            live_ms: app.live_history_ms(),
            starts: dna.play_starts,
            artists: dna.unique_artists,
            unique: dna.unique_tracks,
            repeats: dna.repeat_starts,
        }
    }
}

#[derive(Serialize)]
pub struct Timed {
    time: f64,
    text: String,
    segments: Vec<(f64, String)>,
}

#[derive(Serialize)]
pub struct Entry {
    seq: usize,
    key: String,
    index: Option<usize>,
    title: String,
    artist: String,
    album: String,
    genre: Option<String>,
    at: u64,
    session: Option<aurelis_app::Session>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    Collection {
        generation: u32,
        page: crate::collection::Page,
    },
    Privacy {
        generation: u32,
        revision: u64,
        enabled: bool,
        saving: bool,
        fault: bool,
    },
    Journal {
        generation: u32,
        revision: u64,
        offset: usize,
        total: usize,
        rows: Vec<Entry>,
    },
    Lab {
        generation: u32,
        index: usize,
        progress: u8,
        elapsed: u64,
        cached: bool,
        report: Option<Box<aurelis_app::laboratory::Report>>,
        error: Option<&'static str>,
    },
    Catalog {
        generation: u32,
        offset: usize,
        rows: Vec<Recording>,
    },
    Library {
        generation: u32,
        count: usize,
        scanning: bool,
    },
    Page {
        generation: u32,
        request: u32,
        offset: usize,
        more: bool,
        songs: Vec<Song>,
    },
    History {
        generation: u32,
        starts: Vec<(usize, u64)>,
    },
    Track {
        generation: u32,
        song: Option<Song>,
    },
    State {
        generation: u32,
        state: Transport,
    },
    Spectrum {
        generation: u32,
        frame: u64,
        revision: u32,
        rate: u32,
        position: f64,
        levels: Vec<i16>,
        features: [f32; 5],
    },
    Artwork {
        generation: u32,
        index: usize,
        small: bool,
        jpeg: Option<String>,
    },
    Lyrics {
        generation: u32,
        index: usize,
        plain: Option<String>,
        lines: Vec<Timed>,
    },
    Error {
        generation: u32,
        message: String,
    },
}

impl Event {
    pub fn history(generation: u32, app: &DesktopApplication) -> Self {
        Self::History {
            generation,
            starts: app.indexed_starts().collect(),
        }
    }

    pub fn journal(generation: u32, app: &DesktopApplication, offset: usize) -> Self {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let total = app.listening_analytics().total_play_starts;
        let rows = app
            .history_rows()
            .skip(offset)
            .take(128)
            .enumerate()
            .map(|(i, (index, p))| {
                let mut hash = DefaultHasher::new();
                p.path.hash(&mut hash);
                Entry {
                    seq: offset + i,
                    key: hash.finish().to_string(),
                    index,
                    title: clean(&p.title),
                    artist: clean(&p.artist),
                    album: clean(&p.album),
                    genre: p.genre.as_deref().map(clean),
                    at: p.played_at_unix_seconds,
                    session: p.session,
                }
            })
            .collect();
        Self::Journal {
            generation,
            revision: app.history_revision(),
            offset,
            total,
            rows,
        }
    }
    pub fn lyrics(generation: u32, index: usize, lyrics: Option<Lyrics>) -> Self {
        let mut lines = Vec::new();
        let mut plain = None;
        match lyrics {
            Some(Lyrics::Plain { text }) => plain = Some(text),
            Some(Lyrics::Synced { lines: source }) => {
                for l in source {
                    lines.push(Timed {
                        time: l.timestamp().as_secs_f64(),
                        text: l.text().to_owned(),
                        segments: l
                            .segments()
                            .iter()
                            .map(|w| (l.segment_time(w).as_secs_f64(), w.text().to_owned()))
                            .collect(),
                    });
                }
            }
            None => {}
        }
        Self::Lyrics {
            generation,
            index,
            plain,
            lines,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_headers_and_unknown_formats_stay_distinct() {
        assert_eq!(container(b"RIFF1234WAVE", "PCM"), Some("WAV"));
        assert_eq!(container(b"fLaC12345678", "FLAC"), Some("FLAC"));
        assert_eq!(container(b"0000ftypM4A ", "ALAC"), Some("MPEG-4"));
        assert_eq!(container(b"000000000000", "FLAC"), None);
    }

    #[test]
    fn original_line_and_word_timestamps_survive_ipc() {
        let lyrics = Lyrics::parse_lrc("[00:01.25]<00:01.25>One <00:02.75>two");
        let value = serde_json::to_value(Event::lyrics(8, 2, Some(lyrics))).unwrap();
        assert_eq!(value["generation"], 8);
        assert_eq!(value["index"], 2);
        assert_eq!(value["lines"][0]["time"], 1.25);
        assert_eq!(value["lines"][0]["segments"][1][0], 2.75);
    }

    #[test]
    fn track_contract_excludes_paths_and_preserves_unknown_duration() {
        let song = Song {
            index: 3,
            title: clean("title\n"),
            file: "sample.flac".into(),
            container: None,
            average_kbps: None,
            artist: None,
            album: None,
            genre: None,
            year: None,
            codec: "FLAC".into(),
            depth: None,
            rate: None,
            channels: None,
            duration: None,
        };
        let value = serde_json::to_value(Event::Track {
            generation: 5,
            song: Some(song),
        })
        .unwrap();
        assert_eq!(value["song"]["title"], "title");
        assert_eq!(value["song"]["file"], "sample.flac");
        assert!(value["song"]["duration"].is_null());
        assert!(value["song"].get("path").is_none());
    }
    #[test]
    fn discovery_contract_uses_opaque_keys_and_no_file_fields() {
        let event = Event::Catalog {
            generation: 2,
            offset: 384,
            rows: vec![Recording {
                id: u64::MAX.to_string(),
                title: clean("東京\n"),
                artist: None,
                album: None,
                album_artist: Some("Artist".into()),
                genre: None,
                fresh: false,
            }],
        };
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            serde_json::json!({
                "kind":"catalog", "generation":2, "offset":384,
                "rows":[{"id":"18446744073709551615", "title":"東京", "artist":null,
                    "album":null, "albumArtist":"Artist", "genre":null, "fresh":false}]
            })
        );
    }

    #[test]
    fn reject_paths_and_unknown_operations() {
        for bad in [
            r#"{"type":"play","index":2,"path":"bad"}"#,
            r#"{"type":"open","path":"bad"}"#,
            r#"{"type":"play","index":-1}"#,
        ] {
            assert!(serde_json::from_str::<Control>(bad).is_err());
        }
    }
    #[test]
    fn imported_lyrics_are_bounded_text_only() {
        for text in [" ".to_owned(), "x".repeat(262145), "a\0b".into()] {
            assert!(Control::ImportLyrics { index: 0, text }.validate().is_err());
        }
        assert!(
            serde_json::from_str::<Control>(
                r#"{"type":"importLyrics","index":1,"text":"[00:01]X","path":"invalid"}"#
            )
            .is_err()
        );
    }
    #[test]
    fn numeric_limits() {
        assert!(
            Control::ClearHistory { confirmed: false }
                .validate()
                .is_err()
        );
        assert!(serde_json::from_str::<Control>(r#"{"type":"clearHistory"}"#).is_err());
        assert!(
            Control::Covers {
                indices: vec![1; 25]
            }
            .validate()
            .is_err()
        );
        for value in [f32::NAN, -0.1, 1.01] {
            assert!(Control::Volume { value }.validate().is_err());
        }
        for seconds in [f64::INFINITY, -0.1, 1e230] {
            assert!(Control::Seek { index: 0, seconds }.validate().is_err());
        }
        assert!(
            Control::Seek {
                index: 1,
                seconds: 1.125
            }
            .validate()
            .is_ok()
        );
    }
}
