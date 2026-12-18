use aurelis_app::{DesktopApplication, DesktopPlaybackState, Lyrics, PlaybackView, TrackSummary};
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Control {
    Play { index: usize },
    Toggle,
    Next,
    Previous,
    Seek { index: usize, seconds: f64 },
    Volume { value: f32 },
    Visible { value: bool },
    Acknowledge { frame: u64 },
}

impl Control {
    pub fn validate(&self) -> Result<(), &'static str> {
        match self {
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
    codec: String,
    rate: Option<u32>,
    depth: Option<u16>,
    channels: Option<u16>,
    duration: Option<f64>,
}

fn clean(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(512).collect()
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
            codec: clean(&t.codec),
            rate: t.sample_rate,
            depth: t.bit_depth,
            channels: t.channels,
            duration: t.duration.map(|t| t.as_secs_f64()),
        }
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
    pub status: &'static str,
    pub elapsed: f64,
    pub duration: Option<f64>,
    pub rate: Option<u32>,
    pub volume: f32,
    pub starts: usize,
    pub artists: usize,
    pub unique: usize,
    pub repeats: usize,
}

impl Transport {
    pub fn snapshot(app: &DesktopApplication, view: &PlaybackView) -> Self {
        let dna = &app.listening_analytics().listening_dna;
        Self {
            index: view.current_queue_index,
            status: match view.state {
                DesktopPlaybackState::Playing => "playing",
                DesktopPlaybackState::Paused => "paused",
                DesktopPlaybackState::Stopped => "stopped",
                DesktopPlaybackState::Finished => "finished",
            },
            elapsed: view.position.as_secs_f64(),
            duration: view.duration.map(|d| d.as_secs_f64()),
            rate: app.output_rate(),
            volume: view.volume,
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
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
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
        artists: Vec<(String, usize)>,
        genres: Vec<(String, usize)>,
        tracks: Vec<(String, usize)>,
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
        bands: Vec<f32>,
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
        let a = app.listening_analytics();
        Self::History {
            generation,
            artists: a
                .top_artists
                .iter()
                .map(|a| (clean(&a.artist), a.play_count))
                .collect(),
            genres: a
                .listening_dna
                .genre_distribution
                .iter()
                .take(5)
                .map(|g| (clean(&g.genre), g.play_count))
                .collect(),
            tracks: a
                .top_tracks
                .iter()
                .map(|t| {
                    (
                        format!("{} · {}", clean(&t.title), clean(&t.artist)),
                        t.play_count,
                    )
                })
                .collect(),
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
                            .map(|w| (w.timestamp().as_secs_f64(), w.text().to_owned()))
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
    fn numeric_limits() {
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
