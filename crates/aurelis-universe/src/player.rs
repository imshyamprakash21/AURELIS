use crate::{
    art,
    protocol::{Control, Event, PageRequest, Recording, Song, Transport},
};
use aurelis_app::{DesktopApplication, DesktopPlaybackState, TrackId};
#[cfg(windows)]
use std::io::{self, Write};
use std::{
    path::PathBuf,
    sync::mpsc::{self, Receiver, RecvTimeoutError},
    time::{Duration, Instant},
};
use tauri::{AppHandle, ipc::Channel};

pub enum Message {
    Subscribe(Channel<Event>),
    Scan(PathBuf),
    Page(PageRequest),
    Control(u32, Control),
    #[cfg(windows)]
    Media(aurelis_app::windows_media::Command),
    Exit,
}

const PAGE_SIZE: usize = 48;
const FRAME: Duration = Duration::from_millis(50);
const POSITION: Duration = Duration::from_millis(250);

struct Preview {
    id: TrackId,
    index: usize,
    art_done: bool,
    lyrics_done: bool,
}
pub struct Player {
    app: DesktopApplication,
    host: AppHandle,
    events: Option<Channel<Event>>,
    generation: u32,
    visible: bool,
    frame: u64,
    revision: u32,
    last_spectrum: u64,
    ack: u64,
    preview: Option<Preview>,
    imports: std::collections::VecDeque<(usize, aurelis_app::Lyrics)>,
    decoding: Option<Receiver<Event>>,
    orbit: Vec<(usize, TrackId)>,
    media_stamp: Option<(u32, Option<usize>, DesktopPlaybackState, u64)>,
    search: Vec<String>,
    history_stamp: Option<(u32, Option<u64>)>,
    lab: crate::lab::Lab,
    privacy: Option<(u32, u64, bool, bool, bool)>,
    collection_rev: u32,
    presence: Option<crate::presence::Presence>,
    last_state: Instant,
    last_frame: Instant,
}

impl Player {
    pub fn new(host: AppHandle) -> Self {
        Self {
            app: DesktopApplication::new(),
            host,
            events: None,
            generation: 0,
            visible: true,
            frame: 0,
            revision: 0,
            last_spectrum: 0,
            ack: 0,
            preview: None,
            imports: Default::default(),
            decoding: None,
            orbit: Vec::new(),
            media_stamp: None,
            search: Vec::new(),
            history_stamp: None,
            lab: Default::default(),
            privacy: None,
            collection_rev: 0,
            presence: None,
            last_state: Instant::now(),
            last_frame: Instant::now(),
        }
    }

    fn emit(&self, e: Event) {
        if let Some(channel) = &self.events {
            let _ = channel.send(e);
        }
    }

    fn error(&self, message: &str) {
        self.emit(Event::Error {
            generation: self.generation,
            message: message.into(),
        });
    }

    fn library(&self) {
        self.emit(Event::Library {
            generation: self.generation,
            count: self.app.tracks().len(),
            scanning: self.app.is_scanning(),
        });
    }

    fn page(&mut self, page: PageRequest) {
        if page.generation != self.generation || page.offset > self.search.len() {
            return;
        }
        let q = page.query.trim().to_lowercase();
        let mut found = self
            .search
            .iter()
            .enumerate()
            .skip(page.offset)
            .filter(|(_, s)| s.contains(&q))
            .map(|(i, _)| i);
        let songs: Vec<_> = found
            .by_ref()
            .take(PAGE_SIZE)
            .map(|i| Song::from(&self.app, i, &self.app.tracks()[i]))
            .collect();
        let next = found.next();
        self.emit(Event::Page {
            generation: self.generation,
            request: page.request,
            offset: next.unwrap_or(self.search.len()),
            more: next.is_some(),
            songs,
        });
    }

    fn scan_finished(&mut self, result: Result<aurelis_app::LibraryScanSummary, String>) {
        let Ok(summary) = result else {
            self.library();
            self.error("Scan failed. If the folder order changed, stop playback first. Check folder access.");
            return;
        };
        self.generation = self.generation.wrapping_add(1);
        self.imports.clear();
        self.ack = self.frame;
        self.orbit.clear();
        self.preview = None;
        self.search = self
            .app
            .tracks()
            .iter()
            .enumerate()
            .map(|(i, t)| Song::from(&self.app, i, t).search_text())
            .collect();
        if self.app.current_track_id().is_none() {
            let ids: Vec<_> = self.app.tracks().iter().map(|t| t.id).collect();
            if self.app.enqueue_tracks(ids).is_err() {
                self.error("Unable to prepare the library queue.");
            }
        }
        self.library();
        if summary.failed > 0 || summary.issues > 0 {
            self.error("Some files or subfolders could not be read.");
        }
        if self.app.listening_history_storage_error().is_some()
            || self.app.playlist_storage_error().is_some()
        {
            self.error("A local history or playlist file could not be loaded. Protected data was left in place.");
        }
    }

    fn discontinuity(&mut self) {
        self.revision = self.revision.wrapping_add(1);
        self.last_spectrum = 0;
        self.ack = self.frame;
    }

    fn control(&mut self, action: Control) -> Result<bool, String> {
        match action {
            Control::Collection { mut request } => {
                let result = request.apply(&mut self.app, &mut self.collection_rev);
                if result.is_err() {
                    self.error("Change unavailable. Refresh the list and check that the library is writable.")
                }
                self.emit(Event::Collection {
                    generation: self.generation,
                    page: request.page(&self.app, self.collection_rev),
                });
                return Ok(result.unwrap_or(false));
            }
            Control::AutoAdvance { enabled } => self.app.set_auto_advance(enabled),
            Control::Stop => {
                self.app.stop();
                self.discontinuity();
            }
            Control::Rescan => {
                let path = self
                    .app
                    .library_root()
                    .ok_or("Choose a library first")?
                    .to_owned();
                return self.handle(Message::Scan(path));
            }
            Control::Reopen => {
                let view = self.app.playback();
                let index = view.current_queue_index.ok_or("No active track")?;
                self.app.play_queue_entry(index)?;
                if view.state == DesktopPlaybackState::Paused {
                    self.app.toggle_playback()?;
                }
                if matches!(
                    view.state,
                    DesktopPlaybackState::Paused | DesktopPlaybackState::Playing
                ) {
                    self.app.seek_to(view.position)?;
                }
                self.discontinuity();
            }
            Control::Presence { enabled } => {
                self.presence = if enabled {
                    Some(crate::presence::Presence::new().map_err(|_| "Presence unavailable")?)
                } else {
                    None
                };
            }
            Control::Journal { offset, revision } => {
                if revision == self.app.history_revision()
                    && offset <= self.app.listening_analytics().total_play_starts
                {
                    self.emit(Event::journal(self.generation, &self.app, offset));
                }
                return Ok(false);
            }
            Control::Collect { enabled } => self.app.set_history_enabled(enabled),
            Control::ClearHistory { confirmed } => {
                if confirmed {
                    self.app.clear_history();
                }
            }
            Control::Analyse { index } => {
                if self.preview.as_ref().is_some_and(|p| p.index == index)
                    && let Some(t) = self.app.tracks().get(index)
                    && let Err(message) = self.lab.start(self.generation, index, t)
                {
                    self.error(&message);
                }
                return Ok(false);
            }
            Control::ImportLyrics { index, text } => {
                if let Some(p) = self.preview.as_mut().filter(|p| p.index == index) {
                    let parsed =
                        aurelis_app::Lyrics::parse_lrc(text.trim_start_matches('\u{feff}'));
                    if !matches!(parsed, aurelis_app::Lyrics::Synced { .. }) {
                        return Err("No valid LRC timestamps found.".into());
                    }
                    p.lyrics_done = true;
                    self.imports.retain(|(i, _)| *i != index);
                    self.imports.push_front((index, parsed.clone()));
                    self.imports.truncate(8);
                    self.emit(Event::lyrics(self.generation, index, Some(parsed)));
                }
            }
            Control::CancelAnalysis => {
                self.lab.cancel();
                return Ok(false);
            }
            Control::Catalog { offset } => {
                let tracks = self
                    .app
                    .tracks()
                    .get(offset..)
                    .ok_or("Invalid catalog offset")?;
                self.emit(Event::Catalog {
                    generation: self.generation,
                    offset,
                    rows: tracks
                        .iter()
                        .take(384)
                        .map(|t| Recording::from(&self.app, t))
                        .collect(),
                });
                return Ok(false);
            }
            Control::Covers { indices } => {
                self.orbit = indices
                    .into_iter()
                    .rev()
                    .filter_map(|i| self.app.tracks().get(i).map(|t| (i, t.id)))
                    .collect();
                return Ok(false);
            }
            Control::Play { index } => {
                let id = self.app.tracks().get(index).ok_or("Invalid track")?.id;
                self.app.play_track(id)?;
                self.collection_rev = self.collection_rev.wrapping_add(1);
            }
            Control::Toggle => {
                if self.app.current_track_id().is_none() {
                    if self.app.playback().queue_track_ids.is_empty() {
                        let first = self.app.tracks().first().ok_or("Empty library")?.id;
                        self.app.play_track(first)?;
                    } else {
                        self.app.play_queue_entry(0)?;
                    }
                } else {
                    self.app.toggle_playback()?;
                }
            }
            Control::Next => {
                self.app.play_next()?;
            }
            Control::Previous => {
                self.app.play_previous()?;
            }
            Control::Seek { index, seconds } => {
                if self
                    .app
                    .tracks()
                    .get(index)
                    .is_none_or(|t| Some(t.id) != self.app.current_track_id())
                {
                    return Ok(false);
                }
                let duration = self.app.playback().duration.ok_or("Unknown duration")?;
                self.app
                    .seek_to(Duration::from_secs_f64(seconds).min(duration))?;
                self.discontinuity();
            }
            Control::Volume { value } => self.app.set_volume(value),
            Control::Visible { value } => {
                self.visible = value;
                self.ack = self.frame;
            }
            Control::Acknowledge { frame } => {
                self.ack = self.ack.max(frame.min(self.frame));
                return Ok(false);
            }
        }
        Ok(true)
    }

    #[cfg(windows)]
    fn media(&mut self, cmd: aurelis_app::windows_media::Command) -> Result<bool, String> {
        use aurelis_app::windows_media::Command;
        match cmd {
            Command::Play if !self.app.is_playing() => self.control(Control::Toggle),
            Command::Pause if self.app.is_playing() => self.control(Control::Toggle),
            Command::Play | Command::Pause => Ok(false),
            Command::Next => self.control(Control::Next),
            Command::Previous => self.control(Control::Previous),
            Command::Stop => {
                self.app.stop();
                Ok(true)
            }
            Command::Seek(pos) => {
                self.app.seek_to(pos)?;
                self.discontinuity();
                Ok(true)
            }
            Command::Skip(delta) => {
                let now = self.app.playback().position;
                let step = Duration::from_secs(delta.unsigned_abs());
                self.app.seek_to(if delta < 0 {
                    now.saturating_sub(step)
                } else {
                    now.saturating_add(step)
                })?;
                self.discontinuity();
                Ok(true)
            }
        }
    }

    fn handle(&mut self, message: Message) -> Result<bool, String> {
        match message {
            Message::Subscribe(events) => {
                self.events = Some(events);
                self.history_stamp = None;
                self.privacy = None;
                self.visible = true;
                self.ack = self.frame;
                self.preview = None;
                self.library();
                Ok(true)
            }
            Message::Scan(path) => {
                if self.app.begin_scan(path).is_err() {
                    self.error("Could not start scanning. Wait for any current scan to finish.");
                }
                self.library();
                Ok(false)
            }
            Message::Page(page) => {
                self.page(page);
                Ok(false)
            }
            Message::Control(generation, action) if generation == self.generation => {
                self.control(action)
            }
            #[cfg(windows)]
            Message::Media(cmd) => self.media(cmd),
            _ => Ok(false),
        }
    }

    fn publish(&mut self) {
        let view = self.app.playback();
        let index = view
            .current_track_id
            .or_else(|| view.queue_track_ids.first().copied())
            .and_then(|id| self.app.track_index(id))
            .unwrap_or(0);
        let generation = self.generation;
        if self.preview.as_ref().is_none_or(|p| p.index != index) {
            let song = self
                .app
                .tracks()
                .get(index)
                .map(|t| Song::selected(&self.app, index, t));
            self.preview = self.app.tracks().get(index).map(|t| Preview {
                id: t.id,
                index,
                art_done: false,
                lyrics_done: false,
            });
            self.emit(Event::Track { generation, song });
            if let Some((_, lyrics)) = self.imports.iter().find(|(i, _)| *i == index)
                && let Some(p) = self.preview.as_mut()
            {
                p.lyrics_done = true;
                self.emit(Event::lyrics(generation, index, Some(lyrics.clone())));
            }
        }
        let history_stamp = (generation, self.app.listening_session());
        if self.history_stamp != Some(history_stamp) {
            self.discontinuity();
            self.history_stamp = Some(history_stamp);
        }
        if let Some(p) = &mut self.presence {
            p.update(&self.app, &view, self.revision);
        }
        self.emit(Event::State {
            generation,
            state: Transport::snapshot(&self.app, &view, self.revision, self.presence.is_some()),
        });
        self.last_state = Instant::now();
        #[cfg(windows)]
        {
            let stamp = (
                generation,
                view.current_queue_index,
                view.state,
                view.position.as_secs(),
            );
            if self.media_stamp != Some(stamp) {
                self.media_stamp = Some(stamp);
                let track = view
                    .current_track_id
                    .and_then(|id| self.app.track(id))
                    .cloned();
                let _ = self.host.run_on_main_thread(move || {
                    crate::MEDIA.with_borrow_mut(|media| {
                        if let Some(session) = media
                            && let Err(e) = session.sync(track.as_ref(), &view)
                        {
                            let _ = writeln!(io::stderr(), "Media controls unavailable: {e}");
                        }
                    })
                });
            }
        }
    }

    fn assets(&mut self) {
        if let Some(rx) = &self.decoding {
            match rx.try_recv() {
                Ok(event) => {
                    if let Event::Artwork {
                        generation,
                        index,
                        small,
                        ..
                    } = &event
                        && *generation == self.generation
                        && (*small || self.preview.as_ref().is_some_and(|p| p.index == *index))
                    {
                        self.emit(event);
                    }
                    self.decoding = None;
                }
                Err(mpsc::TryRecvError::Disconnected) => self.decoding = None,
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }
        let Some(p) = self.preview.as_ref() else {
            return;
        };
        let (id, index, generation) = (p.id, p.index, self.generation);
        if let Some((loaded, result)) = self.app.poll_artwork() {
            let small = loaded != id;
            let target = if small {
                self.orbit
                    .iter()
                    .find(|(_, t)| *t == loaded)
                    .map(|(idx, _)| *idx)
            } else {
                self.preview.as_mut().unwrap().art_done = true;
                Some(index)
            };
            self.orbit.retain(|(_, t)| *t != loaded);
            if let Some(index) = target {
                if let Ok(Some(data)) = result {
                    let (tx, rx) = mpsc::channel();
                    self.decoding = Some(rx);
                    let _ = std::thread::Builder::new()
                        .name("aurelis-thumbnail".into())
                        .spawn(move || {
                            let _ = tx.send(Event::Artwork {
                                generation,
                                index,
                                small,
                                jpeg: art::thumbnail(data, if small { 128 } else { 768 }),
                            });
                        });
                } else {
                    self.emit(Event::Artwork {
                        generation,
                        index,
                        small,
                        jpeg: None,
                    });
                }
            }
        }
        if let Some((loaded, result)) = self.app.poll_lyrics()
            && loaded == id
            && !self.imports.iter().any(|(i, _)| *i == index)
        {
            self.preview.as_mut().unwrap().lyrics_done = true;
            if let Ok(loaded_lyrics) = result {
                self.emit(Event::lyrics(generation, index, loaded_lyrics));
            } else {
                self.emit(Event::lyrics(generation, index, None));
                self.error("Could not load local lyrics.");
            }
        }
        let p = self.preview.as_mut().unwrap();
        if self.decoding.is_none() && self.app.artwork_loading_track().is_none() {
            self.orbit.retain(|(_, t)| *t != id);
            if !p.art_done {
                if self.app.request_artwork(id).is_err() {
                    p.art_done = true;
                }
            } else if let Some(&(_, next)) = self.orbit.last()
                && self.app.request_artwork(next).is_err()
            {
                self.orbit.pop();
            }
        }
        if !p.lyrics_done
            && self.app.lyrics_loading_track().is_none()
            && self.app.request_lyrics(id).is_err()
        {
            p.lyrics_done = true;
            self.emit(Event::lyrics(generation, index, None));
            self.error("Could not start loading lyrics.");
        }
    }

    // The player is constructed and dropped on this thread. No locks, blocking IO
    // or frontend callbacks run on the audio callback or WebView thread.
    pub fn run(mut self, rx: Receiver<Message>) {
        // A pause command is asynchronous. Publish one final native position
        // after the driver has stopped, then sleep until the next command.
        let mut confirm_pause = false;
        loop {
            let active = self.app.is_playing();
            let loading = self.app.is_scanning()
                || self.lab.busy()
                || self.app.history_pending()
                || !self.orbit.is_empty()
                || self.app.artwork_loading_track().is_some()
                || self.decoding.is_some()
                || self
                    .preview
                    .as_ref()
                    .is_some_and(|p| !p.art_done || !p.lyrics_done);
            let wait = if loading || confirm_pause || (active && self.visible) {
                FRAME.saturating_sub(self.last_frame.elapsed())
            } else {
                POSITION.saturating_sub(self.last_state.elapsed())
            };
            // Drain bounded thumbnail batches promptly. The playback position
            // and spectrum still use their independent emission intervals.
            let wait = if self.visible && !self.orbit.is_empty() {
                wait.min(Duration::from_millis(8))
            } else {
                wait
            };
            let incoming = if active || loading || confirm_pause {
                rx.recv_timeout(wait)
            } else {
                rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
            };
            let mut dirty = match incoming {
                Ok(Message::Exit) | Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) => false,
                Ok(message) => self.handle(message).unwrap_or_else(|_| {
                    self.error(
                        "Could not play or update this track. Check the file and audio device.",
                    );
                    true
                }),
            };
            if let Some(result) = self.app.poll_library_scan() {
                self.scan_finished(result);
                dirty = true;
            }
            let before = self.app.current_track_id();
            if self.app.poll_playback().is_some() {
                self.error("Playback failed. Check your audio device or select another track.");
                dirty = true;
            }
            let playing = self.app.is_playing();
            let confirming = confirm_pause && self.last_frame.elapsed() >= FRAME;
            if dirty
                || confirming
                || active != playing
                || before != self.app.current_track_id()
                || (playing && self.last_state.elapsed() >= POSITION)
            {
                self.publish();
                confirm_pause = !playing
                    && !confirming
                    && self.app.playback().state == DesktopPlaybackState::Paused;
            }
            let stamp = (
                self.generation,
                self.app.history_revision(),
                self.app.history_enabled(),
                self.app.history_pending(),
                self.app.listening_history_storage_error().is_some(),
            );
            if self.privacy != Some(stamp) {
                let (generation, revision, enabled, saving, fault) = stamp;
                if self
                    .privacy
                    .is_none_or(|prev| prev.0 != generation || prev.1 != revision)
                {
                    self.emit(Event::history(generation, &self.app));
                }
                self.emit(Event::Privacy {
                    generation,
                    revision,
                    enabled,
                    saving,
                    fault,
                });
                self.privacy = Some(stamp);
            }
            if (self.last_frame.elapsed() >= FRAME || dirty)
                && let Some(event) = self
                    .lab
                    .poll(self.generation, self.preview.as_ref().map(|p| p.index))
            {
                self.emit(event);
            }
            self.assets();
            if self.last_frame.elapsed() >= FRAME {
                self.last_frame = Instant::now();
                if playing && self.visible && self.frame - self.ack < 4 {
                    let mut spectrum = self.app.spectrum();
                    if spectrum.sequence == 0 || spectrum.sequence == self.last_spectrum {
                        continue;
                    }
                    self.last_spectrum = spectrum.sequence;
                    spectrum.limit_to_source(
                        self.preview
                            .as_ref()
                            .and_then(|p| self.app.tracks().get(p.index))
                            .and_then(|t| t.sample_rate),
                    );
                    let f = spectrum.features;
                    self.frame += 1;
                    self.emit(Event::Spectrum {
                        generation: self.generation,
                        frame: self.frame,
                        revision: self.revision,
                        rate: spectrum.rate,
                        position: self.app.playback_position().as_secs_f64(),
                        levels: spectrum.levels.into_iter().chain(spectrum.peaks).collect(),
                        features: [f.bass, f.mid, f.high, f.rms, f.transient],
                    });
                }
            }
        }
    }
}
