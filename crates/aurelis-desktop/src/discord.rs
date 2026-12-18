mod covers;
mod ipc;
mod recent;
use recent::Recent;

use std::{
    fs, io,
    path::PathBuf,
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use aurelis_app::{DesktopApplication, DesktopPlaybackState, PlaybackView, TrackId};
use eframe::egui;
use serde_json::{Value, json};

const PORTAL: &str = "https://discord.com/developers/applications";
const DEFAULT_APPLICATION_ID: &str = "1582983288866209885";
const WAITING: &str = "Waiting for Discord";
const READY: &str = "Ready to share";
const OFF: &str = "Off";

pub(crate) struct Discord {
    open: bool,
    online_covers: bool,
    id: String,
    worker: Option<Worker>,
    last: Option<ListeningTrack>,
    status: &'static str,
    error: Option<String>,
}

fn config_file() -> io::Result<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(unix)]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".config")));
    let base = base
        .filter(|p| p.is_absolute())
        .ok_or_else(|| io::Error::other("No user settings folder"))?;
    Ok(base.join("Aurelis").join("discord.json"))
}

fn valid_id(id: &str) -> bool {
    (17..=20).contains(&id.len())
        && !id.starts_with('0')
        && id.bytes().all(|b| b.is_ascii_digit())
        && id.parse::<u64>().is_ok()
}

fn sharing_id(config: &Value) -> Option<&str> {
    let id = config["application_id"].as_str()?;
    (config["enabled"] == true && valid_id(id)).then_some(id)
}

impl Discord {
    pub(crate) fn new() -> Self {
        let config: Value = config_file()
            .ok()
            .and_then(|path| recent::read_json(&path))
            .unwrap_or_default();
        let saved_id = config["application_id"].as_str().filter(|id| valid_id(id));
        let id = saved_id
            .or_else(|| option_env!("AURELIS_DISCORD_APP_ID").filter(|id| valid_id(id)))
            .unwrap_or(DEFAULT_APPLICATION_ID)
            .to_owned();
        let mut discord = Self {
            open: false,
            online_covers: sharing_id(&config).is_some() && config["online_covers"] == true,
            id,
            worker: None,
            last: None,
            status: OFF,
            error: None,
        };
        // Never transfer an opt-in from damaged settings to a fallback app ID.
        if sharing_id(&config).is_some() {
            discord.enable();
        }
        discord
    }

    fn enable(&mut self) {
        match Worker::start(self.id.clone(), self.online_covers) {
            Ok(worker) => {
                self.worker = Some(worker);
                self.status = READY;
                self.last = None;
            }
            Err(error) => self.error = Some(format!("Could not start Discord sharing. {error}")),
        }
    }

    fn save(&mut self, enabled: bool) {
        self.error = None;
        if !enabled {
            self.worker = None;
            self.last = None;
            self.status = OFF;
            self.online_covers = false;
        }
        let data = json!({"application_id": self.id, "enabled": enabled, "online_covers": self.online_covers});
        let result = config_file().and_then(|path| {
            fs::create_dir_all(path.parent().unwrap())?;
            recent::save_json(&path, &data)?;
            if !enabled {
                match fs::remove_file(path.with_file_name("discord-last.json")) {
                    Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
                    _ => (),
                }
            }
            Ok(())
        });
        if let Err(error) = result {
            self.error = Some(format!(
                "Change could not be saved for future launches. {error}"
            ));
        } else if enabled && self.worker.is_none() {
            self.enable();
        }
    }

    pub(crate) fn sidebar(&mut self, ui: &mut egui::Ui) {
        if ui.button(format!("Discord · {}", self.status)).clicked() {
            self.open = true;
        }
    }

    pub(crate) fn settings(&mut self, context: &egui::Context) {
        if !self.open {
            return;
        }
        let mut open = true;
        egui::Window::new("Discord activity")
            .open(&mut open)
            .collapsible(false)
            .resizable(false)
            .default_width(380.0)
            .show(context, |ui| {
                ui.strong(self.status);
                ui.label("Show the title, artist, album and playback time on your Discord profile. Untagged songs use the filename without its extension.");
                ui.label("AURELIS remembers the last shared song and shows how long ago you played it, even after reopening. Turn off sharing to forget it.");
                ui.separator();
                let enabled = self.worker.is_some();
                ui.label("Keep Discord desktop open and allow activity sharing in Discord settings.");
                if enabled {
                    if ui.checkbox(&mut self.online_covers, "Online album covers").changed() {
                        if let Some(worker) = &self.worker {
                            let _ = worker.tx.send(Event::Covers(self.online_covers));
                        }
                        self.save(true);
                    }
                    ui.label("Search Apple's iTunes catalog using artist and album tags. Only the public cover URL goes to Discord for artwork.");
                    ui.label(format!("Application ID  {}", self.id));
                    if ui.button("Turn off sharing").clicked() {
                        self.save(false);
                    }
                } else {
                    ui.hyperlink_to("Create or open AURELIS in the Discord Developer Portal", PORTAL);
                    ui.label("Paste the public Application ID from General Information. Keep tokens and secrets private.");
                    ui.add(egui::TextEdit::singleline(&mut self.id)
                        .hint_text("Application ID").desired_width(f32::INFINITY));
                    let valid = valid_id(self.id.trim());
                    if !self.id.is_empty() && !valid {
                        ui.label("Enter a numeric Discord Application ID.");
                    }
                    if ui.add_enabled(valid, egui::Button::new("Enable sharing")).clicked() {
                        self.id = self.id.trim().to_owned();
                        self.save(true);
                    }
                }
                if let Some(error) = &self.error {
                    ui.colored_label(crate::theme::palette::ERROR, error);
                }
            });
        self.open = open;
    }

    pub(crate) fn sync(&mut self, app: &DesktopApplication, playback: &PlaybackView) {
        let Some(worker) = &self.worker else { return };
        for status in worker.status.try_iter() {
            self.status = status;
        }
        let update = if playback.state == DesktopPlaybackState::Playing {
            let Some(id) = playback.current_track_id else {
                return;
            };
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default();
            let start = now.saturating_sub(playback.position).as_secs();
            // Normal playback keeps the same start time. Allow for timer rounding.
            if self.last.as_ref().is_some_and(|last| {
                last.id == id && last.state == playback.state && last.start.abs_diff(start) <= 1
            }) {
                return;
            }
            let (Some(track), Some(tags)) = (app.track(id), app.current_track_metadata()) else {
                return;
            };
            let artist = tags.artist.as_deref().or(tags.album_artist.as_deref());
            let song = Recent {
                application_id: self.id.clone(),
                title: field(&track.title),
                artist: artist.map(field),
                album: covers::Album::new(
                    tags.album_artist.as_deref().or(tags.artist.as_deref()),
                    tags.album.as_deref(),
                ),
                cover_url: None,
                played_at: now.as_secs(),
            };
            let activity = listening(
                &track.title,
                artist,
                tags.album.as_deref(),
                start,
                playback.duration,
            );
            self.last = Some(ListeningTrack {
                id,
                start,
                state: playback.state,
            });
            Event::Playing { song, activity }
        } else {
            let Some(last) = self.last.as_mut() else {
                return;
            };
            let state = if playback.state == DesktopPlaybackState::Paused
                && playback.current_track_id == Some(last.id)
            {
                DesktopPlaybackState::Paused
            } else {
                DesktopPlaybackState::Stopped
            };
            if last.state == state {
                return;
            }
            last.state = state;
            Event::Inactive {
                paused: state == DesktopPlaybackState::Paused,
            }
        };
        if worker.tx.send(update).is_err() {
            self.status = "Unavailable";
        }
    }
}

fn field(text: &str) -> String {
    let mut result = String::new();
    for ch in text.trim().chars().filter(|ch| !ch.is_control()) {
        if result.len() + ch.len_utf8() > 128 {
            break;
        }
        result.push(ch);
    }
    result
}

fn listening(
    title: &str,
    artist: Option<&str>,
    album: Option<&str>,
    start: u64,
    duration: Option<Duration>,
) -> Value {
    let mut activity = json!({"type": 2, "details": field(title), "timestamps": {"start":start}});
    let state = [artist, album]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ");
    if !state.is_empty() {
        activity["state"] = json!(field(&state));
    }
    if let Some(length) = duration.filter(|d| d.as_secs() > 0) {
        activity["timestamps"]["end"] = json!(start.saturating_add(length.as_secs()));
    }
    activity
}

struct ListeningTrack {
    id: TrackId,
    start: u64,
    state: DesktopPlaybackState,
}

enum Event {
    Playing { song: Recent, activity: Value },
    Inactive { paused: bool },
    Covers(bool),
    Exit,
}

struct Worker {
    tx: Sender<Event>,
    status: Receiver<&'static str>,
    thread: Option<thread::JoinHandle<()>>,
}

impl Worker {
    fn start(id: String, online_covers: bool) -> io::Result<Self> {
        let path = config_file()?.with_file_name("discord-last.json");
        let (tx, rx) = mpsc::channel();
        let (status_tx, status) = mpsc::channel();
        let thread = thread::Builder::new()
            .name("aurelis-discord".into())
            .spawn(move || {
                run(&id, rx, status_tx, path, online_covers);
            })?;
        Ok(Self {
            tx,
            status,
            thread: Some(thread),
        })
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.tx.send(Event::Exit);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn run(
    id: &str,
    rx: Receiver<Event>,
    status: Sender<&'static str>,
    path: PathBuf,
    mut online_covers: bool,
) {
    let mut covers = covers::Lookup::default();
    let mut client: Option<ipc::Client> = None;
    let mut recent = Recent::load(&path, id);
    let mut playing = false;
    let mut paused = false;
    let mut refresh_at = 0;
    let mut activity = Value::Null;
    let mut dirty = false;
    let mut rejected_cover = false;
    let save = |song: &Recent| {
        if let Err(error) = song.save(&path) {
            eprintln!("Could not save the last shared song: {error}");
        }
    };
    let mut retry = Instant::now();
    let mut next_update = Instant::now();
    let mut last_status = READY;
    let mut report = |message| {
        if last_status != message {
            let _ = status.send(message);
            last_status = message;
        }
    };

    loop {
        let message = if recent.is_some() {
            rx.recv_timeout(Duration::from_millis(250))
        } else {
            rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        match message {
            Ok(Event::Playing {
                mut song,
                activity: current,
            }) => {
                if let Some(previous) = &recent
                    && previous.album == song.album
                {
                    song.cover_url = previous.cover_url.clone();
                }
                save(&song);
                recent = Some(song);
                activity = current;
                playing = true;
                rejected_cover = false;
                dirty = true;
            }
            Ok(Event::Inactive { paused: is_paused }) => {
                if playing && let Some(song) = &mut recent {
                    song.played_at = recent::now();
                    save(song);
                }
                playing = false;
                paused = is_paused;
                refresh_at = 0;
            }
            Ok(Event::Covers(enabled)) => {
                online_covers = enabled;
                rejected_cover = false;
                if let Some(fields) = activity.as_object_mut() {
                    fields.remove("assets");
                }
                dirty = true;
            }
            Err(RecvTimeoutError::Timeout) => (),
            Ok(Event::Exit) | Err(RecvTimeoutError::Disconnected) => {
                if playing && let Some(song) = &mut recent {
                    song.played_at = recent::now();
                    save(song);
                }
                if let Some(mut connection) = client.take() {
                    connection.clear();
                }
                return;
            }
        }
        let Some(song) = &mut recent else {
            continue;
        };
        let now = recent::now();
        if !playing && now >= refresh_at {
            (activity, refresh_at) = song.inactive(paused, now);
            dirty = true;
        }
        if client.is_none() {
            if Instant::now() < retry {
                continue;
            }
            match ipc::Client::connect(id) {
                Ok(connection) => {
                    client = Some(connection);
                    dirty = true;
                    report("Connecting");
                }
                Err(_) => {
                    report(WAITING);
                    retry = Instant::now() + Duration::from_secs(10);
                    continue;
                }
            }
        }
        if online_covers
            && !rejected_cover
            && activity.get("assets").is_none()
            && let Some(key) = song.album.as_ref()
        {
            if song.cover_url.is_none()
                && let Some(url) = covers.get(key)
            {
                song.cover_url = Some(url.to_owned());
                save(song);
            }
            dirty |= song.attach_cover(&mut activity);
        }
        let connection = client.as_mut().unwrap();
        let result = connection.poll().and_then(|()| {
            if connection.idle() {
                if dirty && Instant::now() >= next_update {
                    connection.set(&activity)?;
                    next_update = Instant::now() + Duration::from_secs(2);
                    dirty = false;
                } else if !dirty {
                    report("Sharing");
                }
            }
            Ok(())
        });
        if let Err(error) = result {
            client = None;
            if error.kind() == io::ErrorKind::InvalidData && activity.get("assets").is_some() {
                activity.as_object_mut().unwrap().remove("assets");
                rejected_cover = true;
                continue;
            }
            report(match error.kind() {
                io::ErrorKind::InvalidData | io::ErrorKind::ConnectionAborted => "Check app ID",
                _ => WAITING,
            });
            retry = Instant::now() + Duration::from_secs(10);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_requires_explicit_consent_and_a_valid_saved_id() {
        let id = DEFAULT_APPLICATION_ID;
        let mut settings = json!({"enabled":true, "application_id":id});
        assert_eq!(sharing_id(&settings), Some(id));
        settings["enabled"] = json!(false);
        assert!(sharing_id(&settings).is_none());
        assert!(sharing_id(&json!({"enabled":true})).is_none());
        assert!(sharing_id(&json!({"enabled":true,"application_id":"invalid"})).is_none());
    }

    #[test]
    fn only_accepts_numeric_application_ids() {
        assert!(valid_id("1234567890123456789"));
        for invalid in [
            "",
            "123",
            "12345678901234567a",
            "01234567890123456",
            "99999999999999999999",
        ] {
            assert!(!valid_id(invalid));
        }
    }

    #[test]
    fn listening_activity_uses_seconds_and_optional_metadata() {
        let song = listening(
            "Blue Train",
            Some("John Coltrane"),
            Some("Blue Train"),
            1_700_000_000,
            Some(Duration::from_secs(642)),
        );
        assert_eq!(
            song,
            json!({
                "type": 2, "details": "Blue Train", "state": "John Coltrane · Blue Train",
                "timestamps": {"start": 1_700_000_000, "end": 1_700_000_642}
            })
        );
        let untagged = listening("Track 01", None, None, 100, None);
        assert_eq!(
            untagged,
            json!({"type":2, "details":"Track 01", "timestamps":{"start":100}})
        );
    }

    #[test]
    fn truncated_fields_preserve_unicode_boundaries() {
        assert_eq!(field(&"曲".repeat(60)), "曲".repeat(42));
        assert_eq!(field(" Test\r\nSong "), "TestSong");
    }
}
