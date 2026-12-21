use std::{
    collections::{BTreeMap, HashMap, HashSet},
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        mpsc::{self, Receiver, Sender, TryRecvError},
    },
    thread::{self, JoinHandle},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use aurelis_core::audio::SpectrumSnapshot;
use aurelis_core::library::{
    Album, Artist, Artwork, ArtworkCache, ArtworkFormat, ArtworkSource, HistoryStore,
    ListeningAnalytics, ListeningHistory, ListeningPlay, Lyrics, MusicLibrary, Outcome, Playlist,
    PlaylistCollection, PlaylistError, PlaylistId, PlaylistTrack, Session, Track, TrackId,
    TrackQuery, load_lyrics_for_track,
};

use crate::player_controller::{PlaybackControlTarget, PlaybackStatus, PlayerController};

const MAX_LYRICS_CACHE_ENTRIES: usize = 32;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DesktopPlaybackState {
    Stopped,
    Playing,
    Paused,
    Finished,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ArtworkImageFormat {
    Jpeg,
    Png,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ArtworkView {
    pub data: Vec<u8>,
    pub format: ArtworkImageFormat,
    pub source: String,
}

impl From<&Artwork> for ArtworkView {
    fn from(artwork: &Artwork) -> Self {
        let format = match artwork.format() {
            ArtworkFormat::Jpeg => ArtworkImageFormat::Jpeg,
            ArtworkFormat::Png => ArtworkImageFormat::Png,
        };
        let source = match artwork.source() {
            ArtworkSource::Embedded => "Embedded artwork".to_owned(),
            ArtworkSource::FileSystem { path } => path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| "Folder artwork".to_owned()),
        };
        Self {
            data: artwork.data().to_vec(),
            format,
            source,
        }
    }
}

#[derive(Clone, Debug)]
pub struct TrackSummary {
    pub id: TrackId,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub year: Option<String>,
    pub genre: Option<String>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub path: PathBuf,
    pub duration: Option<Duration>,
    pub codec: String,
    pub sample_rate: Option<u32>,
    pub bit_depth: Option<u16>,
    pub channels: Option<u16>,
    pub bits_per_coded_sample: Option<u32>,
}

impl From<&Track> for TrackSummary {
    fn from(track: &Track) -> Self {
        let metadata = track.metadata();
        Self {
            id: track.id(),
            title: track.display_title().into_owned(),
            artist: track.display_artist().into_owned(),
            album: track.display_album().into_owned(),
            year: metadata.year.clone(),
            genre: metadata.genre.clone(),
            track_number: metadata.track,
            disc_number: metadata.disc,
            path: track.path().to_path_buf(),
            duration: metadata.duration,
            codec: metadata.codec.clone(),
            sample_rate: metadata.sample_rate,
            bit_depth: metadata.bit_depth,
            channels: metadata.channels,
            bits_per_coded_sample: metadata.bits_per_coded_sample,
        }
    }
}

#[derive(Clone, Debug)]
pub struct AlbumSummary {
    pub title: String,
    pub album_artist: String,
    pub track_ids: Vec<TrackId>,
}

#[derive(Clone, Debug)]
pub struct ArtistSummary {
    pub name: String,
    pub track_ids: Vec<TrackId>,
}

#[derive(Clone, Debug)]
pub struct GenreSummary {
    pub name: String,
    pub track_ids: Vec<TrackId>,
}

#[derive(Clone, Debug)]
pub struct FolderSummary {
    pub path: PathBuf,
    pub name: String,
    pub display_path: String,
    pub track_ids: Vec<TrackId>,
}

#[derive(Clone, Debug)]
pub struct PlaylistSummary {
    pub id: PlaylistId,
    pub name: String,
    pub track_count: usize,
}

impl From<&Playlist> for PlaylistSummary {
    fn from(playlist: &Playlist) -> Self {
        Self {
            id: playlist.id(),
            name: playlist.name().to_owned(),
            track_count: playlist.len(),
        }
    }
}

#[derive(Clone, Debug)]
pub struct PlaylistTrackSummary {
    pub path: PathBuf,
    pub track: Option<TrackSummary>,
}

#[derive(Clone, Debug, Default)]
pub struct LibrarySearchResults {
    pub tracks: Vec<TrackSummary>,
    pub albums: Vec<AlbumSummary>,
    pub artists: Vec<ArtistSummary>,
    pub genres: Vec<GenreSummary>,
}

#[derive(Clone, Debug)]
pub struct PlaybackView {
    pub current_track_id: Option<TrackId>,
    pub state: DesktopPlaybackState,
    pub position: Duration,
    pub duration: Option<Duration>,
    pub queue_track_ids: Arc<Vec<TrackId>>,
    pub current_queue_index: Option<usize>,
    pub spectrum: SpectrumSnapshot,
    pub volume: f32,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct LibraryScanSummary {
    pub discovered: usize,
    pub added: usize,
    pub updated: usize,
    pub failed: usize,
    pub issues: usize,
}

struct ScanResult {
    root: PathBuf,
    library: MusicLibrary,
    summary: LibraryScanSummary,
    summaries: LibrarySummaries,
    playlists: PlaylistCollection,
    playlist_error: Option<String>,
    history_store: Option<HistoryStore>,
    listening_history: ListeningHistory,
    listening_history_error: Option<String>,
}

enum HistoryChange {
    Start(ListeningPlay),
    Update(Session),
    Collect(bool),
    Clear,
}

enum ListeningHistoryCommand {
    SelectLibrary {
        epoch: u64,
        data: Option<(HistoryStore, ListeningHistory)>,
    },
    Apply {
        epoch: u64,
        change: HistoryChange,
    },
    Flush(Sender<()>),
}

struct ListeningHistoryWriteResult {
    epoch: u64,
    result: Result<(), String>,
}

struct LibrarySummaries {
    tracks: Vec<TrackSummary>,
    albums: Vec<AlbumSummary>,
    artists: Vec<ArtistSummary>,
    genres: Vec<GenreSummary>,
    folders: Vec<FolderSummary>,
}

/// Application facade used by the native desktop presentation.
pub struct DesktopApplication {
    library: MusicLibrary,
    tracks: Vec<TrackSummary>,
    albums: Vec<AlbumSummary>,
    artists: Vec<ArtistSummary>,
    genres: Vec<GenreSummary>,
    folders: Vec<FolderSummary>,
    player: PlayerController,
    artwork_cache: Arc<Mutex<ArtworkCache>>,
    artwork_result_rx: Option<Receiver<Result<Option<ArtworkView>, String>>>,
    artwork_loading_track: Option<TrackId>,
    lyrics_cache: HashMap<TrackId, Option<Lyrics>>,
    lyrics_result_rx: Option<Receiver<Result<Option<Lyrics>, String>>>,
    lyrics_loading_track: Option<TrackId>,
    library_root: Option<PathBuf>,
    scan_result_rx: Option<Receiver<Result<ScanResult, String>>>,
    playlists: PlaylistCollection,
    playlist_path: Option<PathBuf>,
    playlists_edited_during_scan: bool,
    playlist_error: Option<String>,
    listening_history: ListeningHistory,
    listening_analytics: ListeningAnalytics,
    listening_history_error: Option<String>,
    listening_history_writable: bool,
    listening_history_epoch: u64,
    listening_history_writer: Option<Sender<ListeningHistoryCommand>>,
    listening_history_result_rx: Option<Receiver<ListeningHistoryWriteResult>>,
    listening_history_writer_thread: Option<JoinHandle<()>>,
    observed_session_generation: Option<u64>,
    pending_track: Option<TrackId>,
    last_saved: Option<u64>,
    pending_writes: usize,
    history_revision: u64,
}

impl DesktopApplication {
    pub fn new() -> Self {
        aurelis_core::initialize();
        let (
            listening_history_writer,
            listening_history_result_rx,
            listening_history_writer_thread,
            listening_history_error,
        ) = match start_listening_history_writer() {
            Ok((writer, result_rx, thread)) => (Some(writer), Some(result_rx), Some(thread), None),
            Err(error) => (None, None, None, Some(error)),
        };
        Self {
            library: MusicLibrary::new(),
            tracks: Vec::new(),
            albums: Vec::new(),
            artists: Vec::new(),
            genres: Vec::new(),
            folders: Vec::new(),
            player: PlayerController::new(),
            artwork_cache: Arc::new(Mutex::new(ArtworkCache::new())),
            artwork_result_rx: None,
            artwork_loading_track: None,
            lyrics_cache: HashMap::new(),
            lyrics_result_rx: None,
            lyrics_loading_track: None,
            library_root: None,
            scan_result_rx: None,
            playlists: PlaylistCollection::new(),
            playlist_path: None,
            playlists_edited_during_scan: false,
            playlist_error: None,
            listening_history: ListeningHistory::default(),
            listening_analytics: ListeningAnalytics::default(),
            listening_history_error,
            listening_history_writable: false,
            listening_history_epoch: 0,
            listening_history_writer,
            listening_history_result_rx,
            listening_history_writer_thread,
            observed_session_generation: None,
            pending_track: None,
            last_saved: None,
            pending_writes: 0,
            history_revision: 0,
        }
    }

    pub fn tracks(&self) -> &[TrackSummary] {
        &self.tracks
    }

    pub fn newly_indexed(&self, id: TrackId) -> bool {
        self.library.newly_indexed(id)
    }

    /// Distinguishes consecutive starts even at the history limit and within one second.
    pub fn listening_session(&self) -> Option<u64> {
        self.observed_session_generation
    }

    /// Join the bounded local start history to the current scan before IPC.
    pub fn indexed_starts(&self) -> impl Iterator<Item = (usize, u64)> + '_ {
        self.listening_history.starts().filter_map(|play| {
            let track = self.library.get_by_path(&play.path)?;
            Some((
                self.library.index_of(track.id())?,
                play.played_at_unix_seconds,
            ))
        })
    }

    /// Stable only within this library generation. Queue positions are independent.
    pub fn track_index(&self, id: TrackId) -> Option<usize> {
        self.library.index_of(id)
    }

    pub fn playlist_at(&self, index: usize) -> Option<PlaylistSummary> {
        self.playlists.iter().nth(index).map(PlaylistSummary::from)
    }

    pub fn playlist_count(&self) -> usize {
        self.playlists.len()
    }

    pub fn track(&self, track_id: TrackId) -> Option<&TrackSummary> {
        // Summaries are built in library iteration order on the scan worker.
        self.tracks.get(self.library.index_of(track_id)?)
    }

    /// Return source tags without artist or album folder fallbacks.
    pub fn track_metadata(&self, id: TrackId) -> Option<&aurelis_core::audio::AudioMetadata> {
        self.library.get(id).map(Track::metadata)
    }

    pub fn track_by_path(&self, path: &Path) -> Option<&TrackSummary> {
        self.track(self.library.get_by_path(path)?.id())
    }

    pub fn albums(&self) -> &[AlbumSummary] {
        &self.albums
    }

    pub fn artists(&self) -> &[ArtistSummary] {
        &self.artists
    }

    pub fn genres(&self) -> &[GenreSummary] {
        &self.genres
    }

    pub fn folders(&self) -> &[FolderSummary] {
        &self.folders
    }

    pub fn playlists(&self) -> Vec<PlaylistSummary> {
        self.playlists.iter().map(PlaylistSummary::from).collect()
    }

    pub fn playlist(&self, id: PlaylistId) -> Option<PlaylistSummary> {
        self.playlists.get(id).map(PlaylistSummary::from)
    }

    /// Borrow saved paths for visible playlist rows, including missing tracks.
    pub fn playlist_entries(&self, id: PlaylistId) -> Option<&[PlaylistTrack]> {
        Some(self.playlists.get(id)?.tracks())
    }

    pub fn playlist_tracks(
        &self,
        playlist_id: PlaylistId,
    ) -> Result<Vec<PlaylistTrackSummary>, String> {
        let playlist = self
            .playlists
            .get(playlist_id)
            .ok_or_else(|| "The selected playlist is no longer available.".to_owned())?;
        Ok(playlist
            .tracks()
            .iter()
            .map(|entry| {
                let path = entry.path().to_path_buf();
                let track = self.library.get_by_path(&path).map(TrackSummary::from);
                PlaylistTrackSummary { path, track }
            })
            .collect())
    }

    pub fn playlist_storage_error(&self) -> Option<&str> {
        self.playlist_error.as_deref()
    }

    pub fn listening_analytics(&self) -> &ListeningAnalytics {
        &self.listening_analytics
    }

    pub fn listening_history_storage_error(&self) -> Option<&str> {
        self.listening_history_error.as_deref()
    }

    pub fn can_edit_playlists(&self) -> bool {
        self.playlist_path.is_some() && self.playlist_error.is_none()
    }

    pub fn create_playlist(&mut self, name: &str) -> Result<PlaylistId, String> {
        self.update_playlists(|playlists| playlists.create_playlist(name))
    }

    pub fn rename_playlist(&mut self, id: PlaylistId, name: &str) -> Result<(), String> {
        self.update_playlists(|playlists| playlists.rename_playlist(id, name))
    }

    pub fn delete_playlist(&mut self, id: PlaylistId) -> Result<(), String> {
        self.update_playlists(|playlists| playlists.delete_playlist(id).map(|_| ()))
    }

    pub fn add_track_to_playlist(
        &mut self,
        playlist_id: PlaylistId,
        track_id: TrackId,
    ) -> Result<(), String> {
        let track = self
            .library
            .get(track_id)
            .cloned()
            .ok_or_else(|| "The selected track is no longer in the library.".to_owned())?;
        self.update_playlists(|playlists| playlists.add_track(playlist_id, &track))
    }

    pub fn remove_playlist_track(
        &mut self,
        playlist_id: PlaylistId,
        index: usize,
    ) -> Result<(), String> {
        self.update_playlists(|playlists| playlists.remove_track(playlist_id, index).map(|_| ()))
    }

    pub fn move_playlist_track(
        &mut self,
        playlist_id: PlaylistId,
        from: usize,
        to: usize,
    ) -> Result<(), String> {
        self.update_playlists(|playlists| playlists.move_track(playlist_id, from, to))
    }

    pub fn queue_playlist(&mut self, playlist_id: PlaylistId) -> Result<(), String> {
        let track_ids = self
            .playlists
            .resolve_track_ids(playlist_id, &self.library)
            .map_err(|error| error.to_string())?;
        if track_ids.is_empty() {
            return Err("This playlist has no tracks to queue.".to_owned());
        }
        self.player
            .enqueue_tracks(&self.library, track_ids)
            .map_err(|error| error.to_string())
    }

    pub fn play_playlist(&mut self, playlist_id: PlaylistId) -> Result<(), String> {
        let track_ids = self
            .playlists
            .resolve_track_ids(playlist_id, &self.library)
            .map_err(|error| error.to_string())?;
        let Some((&first, remaining)) = track_ids.split_first() else {
            return Err("This playlist has no tracks to play.".to_owned());
        };

        self.player
            .play_track(&self.library, first)
            .map_err(|error| error.to_string())?;
        self.record_new_playback_session();
        self.player.clear_upcoming_queue();
        self.player
            .enqueue_tracks(&self.library, remaining.iter().copied())
            .map_err(|error| error.to_string())
    }

    pub fn search_tracks(&self, search: &str) -> Vec<TrackSummary> {
        let search = search.trim();
        if search.is_empty() {
            return Vec::new();
        }

        self.library
            .query(&TrackQuery::new().search(search))
            .into_iter()
            .map(TrackSummary::from)
            .collect()
    }

    pub fn search_library(&self, search: &str) -> LibrarySearchResults {
        let search = search.trim();
        if search.is_empty() {
            return LibrarySearchResults::default();
        }

        let tracks = self.search_tracks(search);
        let matching_ids: HashSet<_> = tracks.iter().map(|track| track.id).collect();
        let normalized_search = search.to_lowercase();
        let has_matching_track = |track_ids: &[TrackId]| {
            track_ids
                .iter()
                .any(|track_id| matching_ids.contains(track_id))
        };

        LibrarySearchResults {
            tracks,
            albums: self
                .albums
                .iter()
                .filter(|album| {
                    album.title.to_lowercase().contains(&normalized_search)
                        || album
                            .album_artist
                            .to_lowercase()
                            .contains(&normalized_search)
                        || has_matching_track(&album.track_ids)
                })
                .cloned()
                .collect(),
            artists: self
                .artists
                .iter()
                .filter(|artist| {
                    artist.name.to_lowercase().contains(&normalized_search)
                        || has_matching_track(&artist.track_ids)
                })
                .cloned()
                .collect(),
            genres: self
                .genres
                .iter()
                .filter(|genre| {
                    genre.name.to_lowercase().contains(&normalized_search)
                        || has_matching_track(&genre.track_ids)
                })
                .cloned()
                .collect(),
        }
    }

    pub fn library_root(&self) -> Option<&Path> {
        self.library_root.as_deref()
    }

    pub fn is_scanning(&self) -> bool {
        self.scan_result_rx.is_some()
    }

    /// Start one cached directory scan on a worker thread.
    pub fn begin_scan(&mut self, root: impl Into<PathBuf>) -> Result<(), String> {
        if self.is_scanning() {
            return Err("A library scan is already in progress.".to_owned());
        }

        let root = root.into();
        let worker_root = root.clone();
        let (flush, flushed) = mpsc::channel();
        if let Some(writer) = &self.listening_history_writer {
            let _ = writer.send(ListeningHistoryCommand::Flush(flush));
        } else {
            drop(flush);
        }
        let (result_tx, result_rx) = mpsc::channel();

        thread::Builder::new()
            .name("aurelis-library-scan".to_owned())
            .spawn(move || {
                let mut library = MusicLibrary::new();
                let report = library.scan_directory_cached(&worker_root);
                // A failed root is not a successful scan of an empty library.
                // Keep the active controller and avoid reading any stores under it.
                for issue in &report.issues {
                    if let aurelis_core::library::ScanIssue::Discovery(issue) = issue
                        && issue.path == worker_root
                    {
                        let _ = result_tx.send(Err(format!(
                            "Could not scan {}: {}",
                            worker_root.display(),
                            issue.message
                        )));
                        return;
                    }
                }
                let summary = LibraryScanSummary {
                    discovered: report.discovered,
                    added: report.added,
                    updated: report.updated,
                    failed: report.failed,
                    issues: report.issues.len(),
                };
                let summaries = build_library_summaries(&library);
                let playlist_path = worker_root.join(".aurelis_cache").join("playlists.json");
                let (playlists, playlist_error) = load_playlists(&playlist_path);
                let _ = flushed.recv();
                let (history_store, listening_history, listening_history_error) =
                    match open_history(&worker_root) {
                        Ok((store, history)) => (Some(store), history, None),
                        Err(e) => (
                            None,
                            ListeningHistory::default(),
                            Some(format!("Could not load listening history: {e}")),
                        ),
                    };
                let _ = result_tx.send(Ok(ScanResult {
                    root: worker_root,
                    library,
                    summary,
                    summaries,
                    playlists,
                    playlist_error,
                    history_store,
                    listening_history,
                    listening_history_error,
                }));
            })
            .map_err(|error| format!("Could not start the library scan: {error}"))?;

        self.playlists_edited_during_scan = false;
        self.scan_result_rx = Some(result_rx);
        Ok(())
    }

    /// Apply a completed scan on the application thread.
    pub fn poll_library_scan(&mut self) -> Option<Result<LibraryScanSummary, String>> {
        let received = match self.scan_result_rx.as_ref()?.try_recv() {
            Ok(result) => result,
            Err(TryRecvError::Empty) => return None,
            Err(TryRecvError::Disconnected) => {
                self.scan_result_rx = None;
                return Some(Err("The library scan ended unexpectedly.".to_owned()));
            }
        };
        self.scan_result_rx = None;
        let received = match received {
            Ok(scan) => scan,
            Err(error) => return Some(Err(error)),
        };

        let same_library_root = self.library_root.as_deref() == Some(received.root.as_path());
        let retain_session = same_library_root
            && matches!(
                self.player.playback_state(),
                PlaybackStatus::Playing | PlaybackStatus::Paused
            );
        if retain_session {
            // Never retarget an active queue to unrelated tracks after an index shift.
            let unchanged = self.player.queue().iter().all(|&id| {
                self.library
                    .get(id)
                    .zip(received.library.get(id))
                    .is_some_and(|(a, b)| a.path() == b.path())
            });
            if !unchanged {
                return Some(Err(
                    "Queue identities changed. Stop before rescanning.".into()
                ));
            }
        } else {
            let volume = self.player.volume();
            if let Err(error) = self.player.shutdown() {
                return Some(Err(format!(
                    "Could not stop playback before replacing the library: {error}"
                )));
            }
            self.observe_history(Outcome::Stopped);
            let auto_advance = self.player.auto_advance();
            self.player = PlayerController::new();
            self.player.set_auto_advance(auto_advance);
            self.player.set_volume(volume);
            self.observed_session_generation = None;
            self.pending_track = None;
            self.last_saved = None;
        }
        self.library = received.library;
        self.tracks = received.summaries.tracks;
        self.albums = received.summaries.albums;
        self.artists = received.summaries.artists;
        self.genres = received.summaries.genres;
        self.folders = received.summaries.folders;
        self.library_root = Some(received.root.clone());
        self.playlist_path = Some(received.root.join(".aurelis_cache").join("playlists.json"));
        // The scan worker may have read the old file just before an edit.
        if !same_library_root || !self.playlists_edited_during_scan {
            self.playlists = received.playlists;
            self.playlist_error = received.playlist_error;
        }
        if !same_library_root {
            self.listening_history = received.listening_history;
            self.listening_analytics = self.listening_history.analytics(8, 5);
            self.listening_history_error = received.listening_history_error;
            self.listening_history_writable = self.listening_history_error.is_none();
        }
        if !same_library_root {
            self.pending_writes = 0;
            self.listening_history_epoch = self.listening_history_epoch.wrapping_add(1);
            let data = received
                .history_store
                .map(|store| (store, self.listening_history.clone()));
            if self.listening_history_writer.as_ref().is_none_or(|writer| {
                writer
                    .send(ListeningHistoryCommand::SelectLibrary {
                        epoch: self.listening_history_epoch,
                        data,
                    })
                    .is_err()
            }) {
                self.listening_history_writable = false;
                self.listening_history_error =
                    Some("The local listening history writer is unavailable.".into());
            }
        }
        self.artwork_result_rx = None;
        self.artwork_loading_track = None;
        self.artwork_cache = Arc::new(Mutex::new(ArtworkCache::new()));
        self.lyrics_result_rx = None;
        self.lyrics_loading_track = None;
        self.lyrics_cache.clear();

        Some(Ok(received.summary))
    }

    fn record_new_playback_session(&mut self) {
        self.observe_history(Outcome::Skipped);
    }

    // Observe the old engine before looking at the new one. Queue auto-advance
    // can both finish and replace a source between two desktop polls.
    fn observe_history(&mut self, stopped: Outcome) {
        use aurelis_core::audio::PlaybackEndReason;
        if let Some((duration, reason)) = self.player.take_closed() {
            self.observe_duration(
                duration,
                match reason {
                    Some(PlaybackEndReason::Completed) => Outcome::Completed,
                    Some(PlaybackEndReason::Stopped) => stopped,
                    None => Outcome::Interrupted,
                },
            );
            self.pending_track = None;
            self.last_saved = None;
        }
        let generation = self.player.session_generation();
        if self.observed_session_generation != Some(generation) {
            self.observed_session_generation = Some(generation);
            self.pending_track = self
                .history_enabled()
                .then(|| self.player.current_track_id())
                .flatten();
        }
        self.observe_duration(self.player.consumed(), Outcome::Open);
    }

    fn observe_duration(&mut self, duration: Duration, outcome: Outcome) {
        let ms = duration.as_millis() as u64;
        if ms == 0 || !self.history_enabled() {
            return;
        }
        if let Some(track_id) = self.pending_track.take() {
            self.record_track_start(track_id, Session { ms, outcome });
            return;
        }
        let Some(previous) = self.last_saved else {
            return;
        };
        if outcome == Outcome::Open && ms < previous + 15_000 && self.is_playing() {
            return;
        }
        let update = Session { ms, outcome };
        if self.listening_history.checkpoint(update) {
            self.last_saved = Some(ms);
            self.save_history(HistoryChange::Update(update));
        }
    }

    pub fn history_enabled(&self) -> bool {
        self.listening_history_writable && self.listening_history.collecting()
    }
    pub fn history_pending(&self) -> bool {
        self.pending_writes > 0
    }
    pub fn history_revision(&self) -> u64 {
        self.history_revision
    }

    pub fn history_rows(&self) -> impl Iterator<Item = (Option<usize>, &ListeningPlay)> {
        self.listening_history.starts().map(|p| {
            let index = self
                .library
                .get_by_path(&p.path)
                .and_then(|t| self.library.index_of(t.id()));
            (index, p)
        })
    }
    pub fn live_history_ms(&self) -> Option<u64> {
        self.last_saved
            .map(|ms| ms.max(self.player.consumed().as_millis() as u64))
    }

    pub fn set_history_enabled(&mut self, enabled: bool) {
        if !self.listening_history_writable || self.history_enabled() == enabled {
            return;
        }
        if !enabled {
            self.observe_duration(self.player.consumed(), Outcome::Disabled);
        }
        // Enabling mid-song never backfills the private portion of a session.
        self.pending_track = None;
        self.last_saved = None;
        self.listening_history.set_collecting(enabled);
        self.save_history(HistoryChange::Collect(enabled));
    }

    pub fn clear_history(&mut self) {
        if !self.listening_history_writable {
            return;
        }
        self.pending_track = None;
        self.last_saved = None;
        self.listening_history.clear();
        self.listening_analytics = ListeningAnalytics::default();
        self.save_history(HistoryChange::Clear);
    }

    fn record_track_start(&mut self, track_id: TrackId, session: Session) {
        if !self.history_enabled() {
            return;
        }
        let Some(track) = self.library.get(track_id) else {
            return;
        };
        let tags = track.metadata();
        // Avoid storing unrelated folder or account labels as artist names.
        let tag = |v: Option<&str>| {
            v.map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
        };
        let play = ListeningPlay {
            path: track.path().to_path_buf(),
            title: track.display_title().into_owned(),
            artist: tag(tags.artist.as_deref())
                .or_else(|| tag(tags.album_artist.as_deref()))
                .unwrap_or_default(),
            album: tag(tags.album.as_deref()).unwrap_or_default(),
            genre: tag(tags.genre.as_deref()),
            played_at_unix_seconds: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            session: Some(session),
        };
        if let Err(error) = self.listening_history.record_play(play.clone()) {
            self.listening_history_error = Some(format!(
                "Could not record this playback in listening history: {error}"
            ));
            return;
        }
        self.last_saved = Some(session.ms);
        self.listening_analytics = self.listening_history.analytics(8, 5);
        self.save_history(HistoryChange::Start(play));
    }

    fn save_history(&mut self, change: HistoryChange) {
        // Live duration travels in the small transport snapshot. Do not resend
        // the journal or rebuild Universe weights for periodic checkpoints.
        if !matches!(
            &change,
            HistoryChange::Update(Session {
                outcome: Outcome::Open,
                ..
            })
        ) {
            self.history_revision = self.history_revision.wrapping_add(1);
        }
        if self
            .listening_history_writer
            .as_ref()
            .is_some_and(|writer| {
                writer
                    .send(ListeningHistoryCommand::Apply {
                        epoch: self.listening_history_epoch,
                        change,
                    })
                    .is_ok()
            })
        {
            self.pending_writes += 1;
        } else {
            self.listening_history_writable = false;
            self.listening_history_error =
                Some("Local history storage stopped unexpectedly.".into());
        }
    }

    fn poll_listening_history_writer(&mut self) {
        let Some(result_rx) = &self.listening_history_result_rx else {
            return;
        };
        let mut latest_result = None;
        loop {
            match result_rx.try_recv() {
                Ok(result) if result.epoch == self.listening_history_epoch => {
                    self.pending_writes = self.pending_writes.saturating_sub(1);
                    latest_result = Some(result.result);
                }
                Ok(_) => {}
                Err(TryRecvError::Empty | TryRecvError::Disconnected) => break,
            }
        }
        match latest_result {
            Some(Ok(())) => self.listening_history_error = None,
            Some(Err(error)) => self.listening_history_error = Some(error),
            None => {}
        }
    }

    fn update_playlists<T>(
        &mut self,
        update: impl FnOnce(&mut PlaylistCollection) -> Result<T, PlaylistError>,
    ) -> Result<T, String> {
        let path = self
            .playlist_path
            .clone()
            .ok_or_else(|| "Scan a music folder before editing playlists.".to_owned())?;
        if let Some(error) = &self.playlist_error {
            return Err(format!(
                "Saved playlists could not be loaded and are protected from being overwritten: {error}"
            ));
        }

        let mut updated = self.playlists.clone();
        let result = update(&mut updated).map_err(|error| error.to_string())?;
        updated
            .save_to_path(&path)
            .map_err(|error| format!("Could not save playlists: {error}"))?;
        self.playlists = updated;
        self.playlists_edited_during_scan = self.is_scanning();
        Ok(result)
    }

    /// Poll playback completion and return any playback error for presentation.
    pub fn poll_playback(&mut self) -> Option<String> {
        let error = self
            .player
            .poll_playback(&self.library)
            .and_then(Result::err)
            .map(|error| error.to_string());
        self.observe_history(Outcome::Stopped);
        self.poll_listening_history_writer();
        error
    }

    pub fn current_track_id(&self) -> Option<TrackId> {
        self.player.current_track_id()
    }

    /// Original tags for sharing, without artist or album folder fallbacks.
    pub fn current_track_metadata(&self) -> Option<&aurelis_core::audio::AudioMetadata> {
        self.player
            .current_track(&self.library)
            .map(Track::metadata)
    }

    pub fn is_playing(&self) -> bool {
        self.player.playback_state() == PlaybackStatus::Playing
    }

    /// Audio-frame clock for the high-frequency UI channel, without a queue clone.
    pub fn playback_position(&self) -> Duration {
        self.player.position()
    }

    pub fn playback(&self) -> PlaybackView {
        let snapshot = self.player.snapshot(&self.library);
        let state = match snapshot.state() {
            PlaybackStatus::Stopped => DesktopPlaybackState::Stopped,
            PlaybackStatus::Playing => DesktopPlaybackState::Playing,
            PlaybackStatus::Paused => DesktopPlaybackState::Paused,
            PlaybackStatus::Finished => DesktopPlaybackState::Finished,
        };

        PlaybackView {
            current_track_id: snapshot.current_track_id(),
            state,
            position: snapshot.position(),
            duration: snapshot.duration(),
            current_queue_index: snapshot.queue().current_index(),
            queue_track_ids: snapshot.into_queue_track_ids(),
            spectrum: self.player.spectrum_snapshot(),
            volume: self.player.volume(),
        }
    }

    pub fn play_track(&mut self, track_id: TrackId) -> Result<(), String> {
        self.player
            .play_track(&self.library, track_id)
            .map_err(|error| error.to_string())?;
        self.record_new_playback_session();
        Ok(())
    }

    /// Play the exact queue row, even when its track occurs more than once.
    pub fn play_queue_entry(&mut self, index: usize) -> Result<TrackId, String> {
        let id = self
            .player
            .start_queued_track(&self.library, index)
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "The selected queue entry is no longer available.".to_owned())?;
        self.record_new_playback_session();
        Ok(id)
    }

    pub fn enqueue_track(&mut self, track_id: TrackId) -> Result<(), String> {
        self.player
            .enqueue(&self.library, track_id)
            .map_err(|error| error.to_string())
    }

    pub fn enqueue_tracks(
        &mut self,
        track_ids: impl IntoIterator<Item = TrackId>,
    ) -> Result<(), String> {
        self.player
            .enqueue_tracks(&self.library, track_ids)
            .map_err(|error| error.to_string())
    }

    pub fn remove_upcoming_track(&mut self, index: usize) -> Result<TrackId, String> {
        self.player
            .remove_upcoming_track(index)
            .ok_or_else(|| "Only upcoming tracks can be removed from the queue.".to_owned())
    }

    pub fn move_upcoming_track(&mut self, from: usize, to: usize) -> Result<(), String> {
        self.player
            .move_upcoming_track(from, to)
            .then_some(())
            .ok_or_else(|| "Only upcoming tracks can be reordered in the queue.".to_owned())
    }

    /// Clear upcoming entries while keeping the active queue item and playback intact.
    pub fn clear_upcoming_queue(&mut self) -> usize {
        self.player.clear_upcoming_queue()
    }

    pub fn toggle_playback(&mut self) -> Result<(), String> {
        match self.player.playback_state() {
            PlaybackStatus::Playing => {
                self.player.pause();
                self.observe_history(Outcome::Stopped);
                Ok(())
            }
            PlaybackStatus::Paused => {
                self.player.resume();
                Ok(())
            }
            PlaybackStatus::Stopped | PlaybackStatus::Finished => {
                let Some(track_id) = self.player.current_track_id() else {
                    return Err("Select a track before starting playback.".to_owned());
                };
                self.play_track(track_id)
            }
        }
    }

    pub fn stop(&mut self) {
        self.player.stop();
    }

    /// Set the application-wide output volume for current and future playback.
    pub fn set_volume(&mut self, volume: f32) {
        self.player.set_volume(volume);
    }

    pub fn auto_advance(&self) -> bool {
        self.player.auto_advance()
    }
    pub fn set_auto_advance(&mut self, enabled: bool) {
        self.player.set_auto_advance(enabled)
    }

    pub fn play_next(&mut self) -> Result<Option<TrackId>, String> {
        let result = self
            .player
            .next(&self.library)
            .map_err(|error| error.to_string())?;
        self.record_new_playback_session();
        Ok(result)
    }

    pub fn play_previous(&mut self) -> Result<Option<TrackId>, String> {
        let result = self
            .player
            .previous(&self.library)
            .map_err(|error| error.to_string())?;
        self.record_new_playback_session();
        Ok(result)
    }

    /// Keep sub-second precision for the lyric and transport controls.
    pub fn seek_to(&mut self, position: Duration) -> Result<(), String> {
        self.player
            .seek_to(position)
            .map_err(|error| error.to_string())
    }

    pub fn output_rate(&self) -> Option<u32> {
        self.output_configuration()
            .map(|output| output.spec.sample_rate)
    }

    pub fn output_configuration(
        &self,
    ) -> Option<aurelis_core::audio::spectrum::OutputConfiguration> {
        self.player.output_configuration()
    }

    /// Get the latest measured frame without cloning the playback queue.
    pub fn spectrum(&self) -> SpectrumSnapshot {
        self.player.spectrum_snapshot()
    }

    pub fn artwork_loading_track(&self) -> Option<TrackId> {
        self.artwork_loading_track
    }

    /// Load artwork through the existing cache without blocking the UI thread.
    pub fn request_artwork(&mut self, track_id: TrackId) -> Result<(), String> {
        if self.artwork_loading_track.is_some() {
            if self.artwork_loading_track == Some(track_id) {
                return Ok(());
            }
            return Err("Another artwork lookup is already in progress.".to_owned());
        }

        let track = self
            .library
            .get(track_id)
            .cloned()
            .ok_or_else(|| "The selected track is no longer in the library.".to_owned())?;
        let artwork_cache = Arc::clone(&self.artwork_cache);
        let (result_tx, result_rx) = mpsc::channel();

        thread::Builder::new()
            .name("aurelis-artwork-lookup".to_owned())
            .spawn(move || {
                let artwork = artwork_cache
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .get_for_track(&track);
                // Materialize the encoded bytes here, off the UI thread.
                let view = artwork.as_deref().map(ArtworkView::from);
                let _ = result_tx.send(Ok(view));
            })
            .map_err(|error| format!("Could not start artwork lookup: {error}"))?;

        self.artwork_result_rx = Some(result_rx);
        self.artwork_loading_track = Some(track_id);
        Ok(())
    }

    pub fn poll_artwork(&mut self) -> Option<(TrackId, Result<Option<ArtworkView>, String>)> {
        let track_id = self.artwork_loading_track?;
        let result = match self.artwork_result_rx.as_ref()?.try_recv() {
            Ok(result) => result,
            Err(TryRecvError::Empty) => return None,
            Err(TryRecvError::Disconnected) => {
                self.artwork_result_rx = None;
                self.artwork_loading_track = None;
                return Some((
                    track_id,
                    Err("Artwork lookup ended unexpectedly.".to_owned()),
                ));
            }
        };
        self.artwork_result_rx = None;
        self.artwork_loading_track = None;
        Some((track_id, result))
    }

    pub fn lyrics_loading_track(&self) -> Option<TrackId> {
        self.lyrics_loading_track
    }

    /// Load a track's local lyrics sidecar without blocking the UI thread.
    pub fn request_lyrics(&mut self, track_id: TrackId) -> Result<(), String> {
        if self.lyrics_loading_track.is_some() {
            if self.lyrics_loading_track == Some(track_id) {
                return Ok(());
            }
            return Err("Another lyrics lookup is already in progress.".to_owned());
        }

        let (result_tx, result_rx) = mpsc::channel();
        if let Some(cached) = self.lyrics_cache.get(&track_id) {
            let _ = result_tx.send(Ok(cached.clone()));
            self.lyrics_result_rx = Some(result_rx);
            self.lyrics_loading_track = Some(track_id);
            return Ok(());
        }

        let track = self
            .library
            .get(track_id)
            .cloned()
            .ok_or_else(|| "The selected track is no longer in the library.".to_owned())?;

        thread::Builder::new()
            .name("aurelis-lyrics-lookup".to_owned())
            .spawn(move || {
                let lyrics = load_lyrics_for_track(&track).map_err(|error| error.to_string());
                let _ = result_tx.send(lyrics);
            })
            .map_err(|error| format!("Could not start lyrics lookup: {error}"))?;

        self.lyrics_result_rx = Some(result_rx);
        self.lyrics_loading_track = Some(track_id);
        Ok(())
    }

    pub fn poll_lyrics(&mut self) -> Option<(TrackId, Result<Option<Lyrics>, String>)> {
        let track_id = self.lyrics_loading_track?;
        let result = match self.lyrics_result_rx.as_ref()?.try_recv() {
            Ok(result) => result,
            Err(TryRecvError::Empty) => return None,
            Err(TryRecvError::Disconnected) => {
                self.lyrics_result_rx = None;
                self.lyrics_loading_track = None;
                return Some((
                    track_id,
                    Err("Lyrics lookup ended unexpectedly.".to_owned()),
                ));
            }
        };
        self.lyrics_result_rx = None;
        self.lyrics_loading_track = None;
        if let Ok(lyrics) = &result {
            if self.lyrics_cache.len() >= MAX_LYRICS_CACHE_ENTRIES
                && !self.lyrics_cache.contains_key(&track_id)
                && let Some(evicted_track_id) = self.lyrics_cache.keys().next().copied()
            {
                self.lyrics_cache.remove(&evicted_track_id);
            }
            self.lyrics_cache.insert(track_id, lyrics.clone());
        }
        Some((track_id, result))
    }
}

fn build_library_summaries(library: &MusicLibrary) -> LibrarySummaries {
    let tracks: Vec<_> = library.iter().map(TrackSummary::from).collect();
    let albums = library
        .albums()
        .into_iter()
        .map(|album: Album| AlbumSummary {
            title: album.title().to_owned(),
            album_artist: album.album_artist().to_owned(),
            track_ids: album.track_ids().to_vec(),
        })
        .collect();
    let artists = library
        .artists()
        .into_iter()
        .map(|artist: Artist| ArtistSummary {
            name: artist.name().to_owned(),
            track_ids: artist.track_ids().to_vec(),
        })
        .collect();
    let genres = summarize_genres(&tracks);
    let folders = summarize_folders(&tracks);

    LibrarySummaries {
        tracks,
        albums,
        artists,
        genres,
        folders,
    }
}

fn summarize_genres(tracks: &[TrackSummary]) -> Vec<GenreSummary> {
    let mut groups: BTreeMap<String, (String, Vec<&TrackSummary>)> = BTreeMap::new();

    for track in tracks {
        let Some(genre) = track
            .genre
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let key = genre.to_lowercase();
        let group = groups
            .entry(key)
            .or_insert_with(|| (genre.to_owned(), Vec::new()));
        if genre < group.0.as_str() {
            group.0 = genre.to_owned();
        }
        group.1.push(track);
    }

    groups
        .into_values()
        .map(|(name, mut tracks)| {
            tracks.sort_by_cached_key(|track| track.title.to_lowercase());
            GenreSummary {
                name,
                track_ids: tracks.iter().map(|track| track.id).collect(),
            }
        })
        .collect()
}

fn summarize_folders(tracks: &[TrackSummary]) -> Vec<FolderSummary> {
    let mut groups: BTreeMap<PathBuf, Vec<&TrackSummary>> = BTreeMap::new();

    for track in tracks {
        let folder = track
            .path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| track.path.clone());
        groups.entry(folder).or_default().push(track);
    }

    groups
        .into_iter()
        .map(|(path, mut tracks)| {
            tracks.sort_by_cached_key(|track| track.title.to_lowercase());
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| path.to_string_lossy().into_owned());
            let display_path = path.display().to_string();
            FolderSummary {
                path,
                name,
                display_path,
                track_ids: tracks.iter().map(|track| track.id).collect(),
            }
        })
        .collect()
}
impl Default for DesktopApplication {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for DesktopApplication {
    fn drop(&mut self) {
        let _ = self.player.shutdown();
        self.observe_history(Outcome::Stopped);
        self.listening_history_writer.take();
        if let Some(writer_thread) = self.listening_history_writer_thread.take() {
            let _ = writer_thread.join();
        }
    }
}

type ListeningHistoryWriter = (
    Sender<ListeningHistoryCommand>,
    Receiver<ListeningHistoryWriteResult>,
    JoinHandle<()>,
);

fn start_listening_history_writer() -> Result<ListeningHistoryWriter, String> {
    let (command_tx, command_rx) = mpsc::channel();
    let (result_tx, result_rx) = mpsc::channel();
    let worker = thread::Builder::new()
        .name("aurelis-listening-history".to_owned())
        .spawn(move || {
            let mut selected_library = None;
            let mut clear_legacy = false;
            while let Ok(command) = command_rx.recv() {
                match command {
                    ListeningHistoryCommand::Flush(tx) => {
                        let _ = tx.send(());
                    }
                    ListeningHistoryCommand::SelectLibrary { epoch, data } => {
                        selected_library = data.map(|(store, history)| (epoch, store, history));
                        clear_legacy = false;
                    }
                    ListeningHistoryCommand::Apply { epoch, change } => {
                        let Some((selected, store, history)) = selected_library.as_mut() else {
                            continue;
                        };
                        if *selected != epoch {
                            continue;
                        }
                        match change {
                            HistoryChange::Start(play) => {
                                history.record_play(play).expect("validated history start");
                            }
                            HistoryChange::Update(update) => {
                                history.checkpoint(update);
                            }
                            HistoryChange::Collect(value) => history.set_collecting(value),
                            HistoryChange::Clear => {
                                history.clear();
                                clear_legacy = true;
                            }
                        }
                        let result = store
                            .save(history, clear_legacy)
                            .map_err(|e| format!("Could not save listening history: {e}"));
                        if result.is_ok() {
                            clear_legacy = false;
                        }
                        let _ = result_tx.send(ListeningHistoryWriteResult { epoch, result });
                    }
                }
            }
        })
        .map_err(|error| format!("Could not start local listening history storage: {error}"))?;
    Ok((command_tx, result_rx, worker))
}

fn load_playlists(path: &Path) -> (PlaylistCollection, Option<String>) {
    match PlaylistCollection::load_from_path(path) {
        Ok(playlists) => (playlists, None),
        Err(PlaylistError::Io { source, .. }) if source.kind() == ErrorKind::NotFound => {
            (PlaylistCollection::new(), None)
        }
        Err(error) => (
            PlaylistCollection::new(),
            Some(format!(
                "Could not load playlists from {}: {error}",
                path.display()
            )),
        ),
    }
}

fn open_history(root: &Path) -> std::io::Result<(HistoryStore, ListeningHistory)> {
    if cfg!(windows) && !cfg!(test) {
        let dir = std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .ok_or_else(|| std::io::Error::other("Local application storage unavailable"))?;
        HistoryStore::open(root, Some(&PathBuf::from(dir).join("AURELIS/History")))
    } else {
        HistoryStore::open(root, None)
    }
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        path::{Path, PathBuf},
        sync::atomic::{AtomicU64, Ordering},
        time::Instant,
    };

    use super::{DesktopApplication, LibraryScanSummary, TrackSummary, build_library_summaries};
    use aurelis_core::audio::AudioMetadata;
    use aurelis_core::library::{ListeningHistory, ListeningPlay, Lyrics, MusicLibrary, TrackId};

    static NEXT_TEMP_DIRECTORY: AtomicU64 = AtomicU64::new(0);

    struct TemporaryDirectory(PathBuf);

    impl TemporaryDirectory {
        fn new() -> Self {
            let sequence = NEXT_TEMP_DIRECTORY.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "aurelis-desktop-app-{}-{sequence}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create test music directory");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TemporaryDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn write_test_wav(path: &Path) {
        let samples = [0_u8; 16];
        let data_len = samples.len() as u32;
        let sample_rate = 44_100_u32;
        let mut bytes = Vec::with_capacity(44 + samples.len());
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVE");
        bytes.extend_from_slice(b"fmt ");
        bytes.extend_from_slice(&16_u32.to_le_bytes());
        bytes.extend_from_slice(&1_u16.to_le_bytes());
        bytes.extend_from_slice(&1_u16.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2_u16.to_le_bytes());
        bytes.extend_from_slice(&16_u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        bytes.extend_from_slice(&samples);
        fs::write(path, bytes).expect("write test WAV");
    }

    fn wait_for_scan(application: &mut DesktopApplication) -> LibraryScanSummary {
        let deadline = Instant::now() + std::time::Duration::from_secs(5);
        loop {
            if let Some(result) = application.poll_library_scan() {
                return result.expect("apply completed library scan");
            }
            assert!(
                Instant::now() < deadline,
                "library scan did not complete before the deadline"
            );
            std::thread::yield_now();
        }
    }

    #[test]
    fn background_cached_scan_populates_real_track_summaries() {
        let directory = TemporaryDirectory::new();
        write_test_wav(&directory.path().join("Sample Song.wav"));

        let mut application = DesktopApplication::new();
        application
            .begin_scan(directory.path())
            .expect("start library scan");
        assert!(application.is_scanning());
        assert!(application.begin_scan(directory.path()).is_err());

        let summary = wait_for_scan(&mut application);

        assert_eq!(summary.discovered, 1);
        assert_eq!(summary.added, 1);
        assert_eq!(summary.failed, 0);
        assert_eq!(summary.issues, 0);
        assert_eq!(application.tracks().len(), 1);
        assert_eq!(application.tracks()[0].title, "Sample Song");
        assert_eq!(application.tracks()[0].codec, "PCM");
        assert_eq!(application.library_root(), Some(directory.path()));
        assert!(!application.is_scanning());
    }

    #[test]
    fn same_folder_scan_cannot_undo_a_newer_playlist_edit() {
        let directory = TemporaryDirectory::new();
        let mut app = DesktopApplication::new();
        app.begin_scan(directory.path()).unwrap();
        wait_for_scan(&mut app);
        let id = app.create_playlist("Before").unwrap();
        app.begin_scan(directory.path()).unwrap();

        // Delay applying the scan so the edit is guaranteed to be newer.
        let rx = app.scan_result_rx.take().unwrap();
        let scan = rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        app.scan_result_rx = Some(rx);
        app.rename_playlist(id, "After").unwrap();
        assert!(tx.send(scan).is_ok());
        wait_for_scan(&mut app);
        assert_eq!(app.playlist(id).unwrap().name, "After");
    }

    #[test]
    fn failed_scan_preserves_the_loaded_library_and_queue() {
        let directory = TemporaryDirectory::new();
        write_test_wav(&directory.path().join("Keep.wav"));
        let mut app = DesktopApplication::new();
        app.begin_scan(directory.path()).unwrap();
        wait_for_scan(&mut app);
        let id = app.tracks()[0].id;
        app.enqueue_track(id).unwrap();

        let missing = directory.path().join("missing");
        app.begin_scan(&missing).unwrap();
        let deadline = Instant::now() + std::time::Duration::from_secs(5);
        loop {
            if let Some(result) = app.poll_library_scan() {
                assert!(result.unwrap_err().contains("missing"));
                break;
            }
            assert!(Instant::now() < deadline);
            std::thread::yield_now();
        }
        assert!(!app.is_scanning());
        assert_eq!(app.library_root(), Some(directory.path()));
        assert_eq!(app.track(id).unwrap().title, "Keep");
        assert_eq!(app.playback().queue_track_ids.as_slice(), [id]);
        assert!(!missing.exists());
    }

    #[test]
    fn library_scan_preserves_the_session_output_volume() {
        let directory = TemporaryDirectory::new();
        write_test_wav(&directory.path().join("Sample Song.wav"));

        let mut application = DesktopApplication::new();
        application.set_volume(0.37);
        application
            .begin_scan(directory.path())
            .expect("start library scan");
        wait_for_scan(&mut application);

        assert_eq!(application.playback().volume, 0.37);
    }

    #[test]
    fn desktop_playlists_persist_order_and_keep_missing_tracks_visible() {
        let directory = TemporaryDirectory::new();
        write_test_wav(&directory.path().join("First.wav"));
        write_test_wav(&directory.path().join("Second.wav"));

        let mut application = DesktopApplication::new();
        application
            .begin_scan(directory.path())
            .expect("start library scan");
        assert_eq!(wait_for_scan(&mut application).added, 2);

        let tracks = application.tracks().to_vec();
        let first = tracks
            .iter()
            .find(|track| track.title == "First")
            .expect("first scanned track");
        let second = tracks
            .iter()
            .find(|track| track.title == "Second")
            .expect("second scanned track");
        let playlist_id = application
            .create_playlist("  Morning Set  ")
            .expect("create playlist");
        application
            .add_track_to_playlist(playlist_id, first.id)
            .expect("add first track");
        application
            .add_track_to_playlist(playlist_id, second.id)
            .expect("add second track");
        application
            .move_playlist_track(playlist_id, 0, 1)
            .expect("reorder playlist");
        application
            .rename_playlist(playlist_id, "Morning Drive")
            .expect("rename playlist");
        application
            .queue_playlist(playlist_id)
            .expect("queue playlist");
        assert_eq!(
            application.playback().queue_track_ids.as_slice(),
            [second.id, first.id]
        );

        let mut reopened = DesktopApplication::new();
        reopened
            .begin_scan(directory.path())
            .expect("rescan library");
        wait_for_scan(&mut reopened);
        let saved = reopened
            .playlists()
            .into_iter()
            .find(|playlist| playlist.id == playlist_id)
            .expect("saved playlist");
        assert_eq!(saved.name, "Morning Drive");
        assert_eq!(saved.track_count, 2);
        let saved_tracks = reopened
            .playlist_tracks(playlist_id)
            .expect("resolve saved playlist entries");
        assert_eq!(
            saved_tracks
                .iter()
                .map(|entry| entry.track.as_ref().map(|track| track.title.as_str()))
                .collect::<Vec<_>>(),
            [Some("Second"), Some("First")]
        );

        fs::remove_file(&saved_tracks[0].path).expect("remove a saved playlist track");
        let mut rescanned = DesktopApplication::new();
        rescanned
            .begin_scan(directory.path())
            .expect("scan after a saved track was removed");
        wait_for_scan(&mut rescanned);
        let entries = rescanned
            .playlist_tracks(playlist_id)
            .expect("show playlist entries after rescan");
        let paths = rescanned.playlist_entries(playlist_id).unwrap();
        assert!(rescanned.track_by_path(paths[0].path()).is_none());
        assert_eq!(
            rescanned.track_by_path(paths[1].path()).unwrap().id,
            first.id
        );
        assert!(entries[0].track.is_none());
        assert_eq!(
            entries[1].track.as_ref().map(|track| track.title.as_str()),
            Some("First")
        );
        assert!(
            rescanned
                .queue_playlist(playlist_id)
                .expect_err("queueing must report the missing entry")
                .contains("playlist track path is not in the library")
        );
        assert!(rescanned.playback().queue_track_ids.is_empty());
    }

    #[test]
    fn corrupt_playlist_store_is_reported_and_never_overwritten() {
        let directory = TemporaryDirectory::new();
        write_test_wav(&directory.path().join("Sample.wav"));
        let cache = directory.path().join(".aurelis_cache");
        fs::create_dir_all(&cache).expect("create test library cache");
        let playlist_path = cache.join("playlists.json");
        let corrupt_data = b"not a playlist file";
        fs::write(&playlist_path, corrupt_data).expect("write corrupt playlist data");

        let mut application = DesktopApplication::new();
        application
            .begin_scan(directory.path())
            .expect("start library scan");
        wait_for_scan(&mut application);

        assert!(!application.can_edit_playlists());
        assert!(
            application
                .playlist_storage_error()
                .is_some_and(|error| error.contains("Could not load playlists"))
        );
        assert!(
            application
                .create_playlist("Do not overwrite")
                .expect_err("corrupt saved playlists must be protected")
                .contains("protected from being overwritten")
        );
        assert_eq!(
            fs::read(&playlist_path).expect("read protected file"),
            corrupt_data
        );
    }

    #[test]
    fn listening_analytics_loads_saved_plays_and_persists_new_track_starts() {
        let directory = TemporaryDirectory::new();
        write_test_wav(&directory.path().join("Sample.wav"));
        let cache = directory.path().join(".aurelis_cache");
        fs::create_dir_all(&cache).expect("create test library cache");
        let history_path = cache.join("listening-history.json");
        let mut saved_history = ListeningHistory::default();
        saved_history
            .record_play(ListeningPlay {
                path: directory.path().join("Earlier.flac"),
                title: "Earlier track".to_owned(),
                artist: "Earlier artist".to_owned(),
                album: "Earlier album".to_owned(),
                genre: None,
                played_at_unix_seconds: 1_700_000_000,
                session: None,
            })
            .unwrap();
        saved_history
            .save_to_path(&history_path)
            .expect("save existing listening history");

        let mut application = DesktopApplication::new();
        application
            .begin_scan(directory.path())
            .expect("start library scan");
        wait_for_scan(&mut application);

        assert_eq!(application.listening_analytics().total_play_starts, 1);
        assert_eq!(
            application.listening_analytics().recent_plays[0].title,
            "Earlier track"
        );

        // A retained start for a missing file stays in analytics but has no
        // actionable object in the current discovery catalog.
        assert_eq!(application.indexed_starts().count(), 0);
        let track_id = application.tracks()[0].id;
        application.record_track_start(
            track_id,
            super::Session {
                ms: 500,
                outcome: super::Outcome::Completed,
            },
        );
        assert_eq!(application.listening_analytics().total_play_starts, 2);
        assert_eq!(
            application
                .indexed_starts()
                .map(|(i, _)| i)
                .collect::<Vec<_>>(),
            vec![0]
        );
        let deadline = Instant::now() + std::time::Duration::from_secs(5);
        loop {
            application.poll_listening_history_writer();
            let loaded = ListeningHistory::load_from_path(&history_path);
            if loaded.as_ref().is_ok_and(|history| history.len() == 2) {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "listening history was not persisted before the deadline: {loaded:?}"
            );
            std::thread::yield_now();
        }
        assert_eq!(application.listening_history_storage_error(), None);
    }

    #[test]
    fn checkpoints_skip_pause_privacy_and_reopen() {
        use super::{Duration, Outcome};
        let root = TemporaryDirectory::new();
        write_test_wav(&root.path().join("Sample.wav"));
        let load = || {
            let mut app = DesktopApplication::new();
            app.begin_scan(root.path()).unwrap();
            wait_for_scan(&mut app);
            app
        };
        let mut app = load();
        app.pending_track = Some(app.tracks[0].id);
        app.observe_duration(Duration::ZERO, Outcome::Open);
        assert_eq!(app.history_rows().count(), 0);
        let measured = Duration::from_millis(350);
        app.observe_duration(measured, Outcome::Open);
        for _ in 0..20 {
            app.observe_duration(measured, Outcome::Open);
        }
        app.observe_duration(Duration::from_millis(660), Outcome::Skipped);
        app.pending_track = Some(app.tracks[0].id);
        app.observe_duration(Duration::from_secs(3), Outcome::Completed);
        app.set_history_enabled(false);
        drop(app);
        let mut app = load();
        assert!(!app.history_enabled());
        let rows: Vec<_> = app
            .history_rows()
            .map(|(_, p)| p.session.unwrap())
            .collect();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].outcome, Outcome::Skipped);
        assert_eq!(rows[0].ms, 660);
        assert_eq!(rows[1].outcome, Outcome::Completed);
        app.set_history_enabled(true);
        app.observe_duration(Duration::from_secs(400), Outcome::Open);
        assert_eq!(app.history_rows().count(), 2);
        app.clear_history();
        drop(app);
        let app = load();
        assert_eq!(app.history_rows().count(), 0);
        assert!(app.history_enabled());
    }

    #[test]
    fn corrupt_listening_history_is_reported_and_never_overwritten() {
        let directory = TemporaryDirectory::new();
        write_test_wav(&directory.path().join("Sample.wav"));
        let cache = directory.path().join(".aurelis_cache");
        fs::create_dir_all(&cache).expect("create test library cache");
        let history_path = cache.join("listening-history.json");
        let corrupt_data = b"not a listening history file";
        fs::write(&history_path, corrupt_data).expect("write corrupt history data");

        let mut application = DesktopApplication::new();
        application
            .begin_scan(directory.path())
            .expect("start library scan");
        wait_for_scan(&mut application);
        let track_id = application.tracks()[0].id;
        application.record_track_start(
            track_id,
            super::Session {
                ms: 500,
                outcome: super::Outcome::Completed,
            },
        );

        assert!(
            application
                .listening_history_storage_error()
                .is_some_and(|error| error.contains("Could not load listening history"))
        );
        assert_eq!(
            fs::read(&history_path).expect("read protected history file"),
            corrupt_data
        );
    }

    fn wait_for_lyrics(
        application: &mut DesktopApplication,
        expected_id: TrackId,
    ) -> Option<Lyrics> {
        let deadline = Instant::now() + std::time::Duration::from_secs(5);
        loop {
            if let Some((track_id, result)) = application.poll_lyrics() {
                assert_eq!(track_id, expected_id);
                return result.expect("load local lyrics");
            }
            assert!(
                Instant::now() < deadline,
                "lyrics lookup did not complete before the deadline"
            );
            std::thread::yield_now();
        }
    }

    #[test]
    fn asynchronously_loads_and_caches_local_synced_lyrics() {
        let directory = TemporaryDirectory::new();
        let track_path = directory.path().join("Sample Song.flac");
        fs::write(
            track_path.with_extension("lrc"),
            "[00:01.00]First line\n[00:02.50]Second line",
        )
        .expect("write LRC sidecar");

        let mut application = DesktopApplication::new();
        let track_id = application
            .library
            .add_track(track_path, AudioMetadata::default());

        application
            .request_lyrics(track_id)
            .expect("start lyrics lookup");
        assert_eq!(application.lyrics_loading_track(), Some(track_id));
        let lyrics = wait_for_lyrics(&mut application, track_id).expect("synced lyrics");
        let lines = lyrics.synced_lines().expect("timestamped lines");
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].timestamp(), std::time::Duration::from_secs(1));
        assert_eq!(lines[1].text(), "Second line");

        application
            .request_lyrics(track_id)
            .expect("request cached lyrics");
        assert_eq!(wait_for_lyrics(&mut application, track_id), Some(lyrics));
    }

    #[test]
    fn reports_missing_local_lyrics_without_error() {
        let directory = TemporaryDirectory::new();
        let mut application = DesktopApplication::new();
        let track_id = application.library.add_track(
            directory.path().join("No Lyrics.flac"),
            AudioMetadata::default(),
        );

        application
            .request_lyrics(track_id)
            .expect("start lyrics lookup");

        assert!(wait_for_lyrics(&mut application, track_id).is_none());
    }

    #[test]
    fn desktop_queue_facade_enqueues_reorders_removes_and_clears_upcoming_tracks() {
        let mut application = DesktopApplication::new();
        let first = application
            .library
            .add_track("Music/First.flac", AudioMetadata::default());
        let second = application
            .library
            .add_track("Music/Second.flac", AudioMetadata::default());
        let third = application
            .library
            .add_track("Music/Third.flac", AudioMetadata::default());

        application
            .enqueue_tracks([first, second, third])
            .expect("enqueue tracks");
        assert_eq!(
            application.playback().queue_track_ids.as_slice(),
            [first, second, third]
        );

        application
            .move_upcoming_track(0, 2)
            .expect("reorder queued tracks");
        assert_eq!(
            application.playback().queue_track_ids.as_slice(),
            [second, third, first]
        );
        assert_eq!(
            application
                .remove_upcoming_track(1)
                .expect("remove upcoming track"),
            third
        );
        assert_eq!(application.clear_upcoming_queue(), 2);
        assert!(application.playback().queue_track_ids.is_empty());
    }

    #[test]
    fn track_summary_preserves_real_descriptive_tags() {
        let mut library = MusicLibrary::new();
        let id = library.add_track(
            "music/tagged.flac",
            aurelis_core::audio::AudioMetadata {
                genre: Some("Trip hop".to_owned()),
                year: Some("1998".to_owned()),
                track: Some(4),
                disc: Some(2),
                ..Default::default()
            },
        );
        let track = library.get(id).expect("inserted track");
        let summary = TrackSummary::from(track);

        assert_eq!(summary.genre.as_deref(), Some("Trip hop"));
        assert_eq!(summary.year.as_deref(), Some("1998"));
        assert_eq!(summary.track_number, Some(4));
        assert_eq!(summary.disc_number, Some(2));
    }
    #[test]
    fn desktop_search_uses_core_metadata_search() {
        let mut application = DesktopApplication::new();
        let matching = application.library.add_track(
            "Music/Blue Train.flac",
            AudioMetadata {
                title: Some("Blue Train".to_owned()),
                artist: Some("John Coltrane".to_owned()),
                album: Some("Blue Train Album".to_owned()),
                genre: Some("Jazz".to_owned()),
                ..AudioMetadata::default()
            },
        );
        application.library.add_track(
            "Music/Kind of Blue.flac",
            AudioMetadata {
                title: Some("Kind of Blue".to_owned()),
                artist: Some("Miles Davis".to_owned()),
                genre: Some("Jazz".to_owned()),
                ..AudioMetadata::default()
            },
        );

        let summaries = build_library_summaries(&application.library);
        application.tracks = summaries.tracks;
        application.albums = summaries.albums;
        application.artists = summaries.artists;
        application.genres = summaries.genres;
        application.folders = summaries.folders;

        let results = application.search_library("COLTRANE");

        assert_eq!(results.tracks.len(), 1);
        assert_eq!(results.tracks[0].id, matching);
        assert_eq!(results.albums.len(), 1);
        assert_eq!(results.albums[0].title, "Blue Train Album");
        assert_eq!(results.artists.len(), 1);
        assert_eq!(results.artists[0].name, "John Coltrane");
        assert_eq!(results.genres.len(), 1);
        assert_eq!(results.genres[0].name, "Jazz");
    }

    #[test]
    fn background_library_summaries_group_real_album_artist_genre_and_folder_data() {
        let mut library = MusicLibrary::new();
        let second_track = library.add_track(
            "Music/Album/02.flac",
            AudioMetadata {
                title: Some("Second".to_owned()),
                artist: Some("Singer B".to_owned()),
                album: Some("Compilation".to_owned()),
                album_artist: Some("Various Artists".to_owned()),
                genre: Some("Jazz".to_owned()),
                track: Some(2),
                ..AudioMetadata::default()
            },
        );
        let first_track = library.add_track(
            "Music/Album/01.flac",
            AudioMetadata {
                title: Some("First".to_owned()),
                artist: Some("Singer A".to_owned()),
                album: Some("Compilation".to_owned()),
                album_artist: Some("Various Artists".to_owned()),
                genre: Some(" jazz ".to_owned()),
                track: Some(1),
                ..AudioMetadata::default()
            },
        );
        library.add_track(
            "Music/Other/Track.flac",
            AudioMetadata {
                title: Some("Other".to_owned()),
                artist: Some("Singer C".to_owned()),
                album: Some("Other Album".to_owned()),
                genre: Some("Ambient".to_owned()),
                ..AudioMetadata::default()
            },
        );

        let summaries = build_library_summaries(&library);
        let album = summaries
            .albums
            .iter()
            .find(|album| album.title == "Compilation")
            .expect("compilation summary");

        assert_eq!(album.album_artist, "Various Artists");
        assert_eq!(album.track_ids, [first_track, second_track]);
        assert_eq!(summaries.artists.len(), 3);
        assert_eq!(summaries.genres.len(), 2);
        assert_eq!(summaries.folders.len(), 2);
    }
}
