use crate::{
    art,
    protocol::{Control, Event, PageRequest, Song, Transport},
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
    ack: u64,
    preview: Option<Preview>,
    decoding: Option<Receiver<Event>>,
    orbit: Vec<(usize, TrackId)>,
    media_stamp: Option<(u32, Option<usize>, DesktopPlaybackState, u64)>,
    search: Vec<String>,
    history_stamp: Option<(u32, usize, Option<usize>, Option<u64>)>,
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
            ack: 0,
            preview: None,
            decoding: None,
            orbit: Vec::new(),
            media_stamp: None,
            search: Vec::new(),
            history_stamp: None,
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
        // At most eight adjacent tracks plus the current one can be in orbit.
        // Only one artwork lookup/decode is in flight, and the current cover wins.
        self.orbit = songs
            .iter()
            .take(9)
            .rev()
            .map(|s| (s.index, self.app.tracks()[s.index].id))
            .collect();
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
            self.error("Could not scan this folder. Check access or choose another folder.");
            return;
        };
        self.generation = self.generation.wrapping_add(1);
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
        // The scan installs a fresh native controller. Seed its queue once, in list order.
        let ids: Vec<_> = self.app.tracks().iter().map(|t| t.id).collect();
        let queued = self.app.enqueue_tracks(ids);
        self.library();
        if queued.is_err() {
            self.error("Unable to prepare the library queue.");
        }
        if summary.failed > 0 || summary.issues > 0 {
            self.error("Some files or subfolders could not be read.");
        }
        if self.app.listening_history_storage_error().is_some()
            || self.app.playlist_storage_error().is_some()
        {
            self.error("A local history or playlist file could not be loaded. Protected data was left in place.");
        }
    }

    fn control(&mut self, action: Control) -> Result<bool, String> {
        match action {
            Control::Play { index } => {
                self.app.play_queue_entry(index)?;
            }
            Control::Toggle => {
                if self.app.current_track_id().is_none() {
                    self.app.play_queue_entry(0)?;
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
                Ok(true)
            }
        }
    }

    fn handle(&mut self, message: Message) -> Result<bool, String> {
        match message {
            Message::Subscribe(events) => {
                self.events = Some(events);
                self.history_stamp = None;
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
        let index = view.current_queue_index.unwrap_or(0);
        let generation = self.generation;
        if self.preview.as_ref().is_none_or(|p| p.index != index) {
            let song = self
                .app
                .tracks()
                .get(index)
                .map(|t| Song::from(&self.app, index, t));
            self.preview = self.app.tracks().get(index).map(|t| Preview {
                id: t.id,
                index,
                art_done: false,
                lyrics_done: false,
            });
            self.emit(Event::Track { generation, song });
        }
        let history = self.app.listening_analytics();
        let history_stamp = (
            generation,
            history.total_play_starts,
            view.current_queue_index,
            history
                .recent_plays
                .first()
                .map(|p| p.played_at_unix_seconds),
        );
        if self.history_stamp != Some(history_stamp) {
            self.history_stamp = Some(history_stamp);
            self.emit(Event::history(generation, &self.app));
        }
        self.emit(Event::State {
            generation,
            state: Transport::snapshot(&self.app, &view),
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
                } else if !small {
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
        loop {
            let active = self.app.is_playing();
            let loading = self.app.is_scanning()
                || !self.orbit.is_empty()
                || self.app.artwork_loading_track().is_some()
                || self.decoding.is_some()
                || self
                    .preview
                    .as_ref()
                    .is_some_and(|p| !p.art_done || !p.lyrics_done);
            let wait = if loading || (active && self.visible) {
                FRAME.saturating_sub(self.last_frame.elapsed())
            } else {
                POSITION.saturating_sub(self.last_state.elapsed())
            };
            let incoming = if active || loading {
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
            if dirty
                || active != playing
                || before != self.app.current_track_id()
                || (playing && self.last_state.elapsed() >= POSITION)
            {
                self.publish();
            }
            self.assets();
            if self.last_frame.elapsed() >= FRAME {
                self.last_frame = Instant::now();
                if playing && self.visible && self.frame - self.ack < 4 {
                    self.frame += 1;
                    self.emit(Event::Spectrum {
                        generation: self.generation,
                        frame: self.frame,
                        bands: self.app.spectrum().bands().to_vec(),
                    });
                }
            }
        }
    }
}
