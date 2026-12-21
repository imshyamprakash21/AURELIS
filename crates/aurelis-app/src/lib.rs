mod application;
mod cli;
mod input;
mod library_browser;
mod library_play_test;
mod library_search;
mod library_test;
mod player_controller;
mod presentation;
#[cfg(windows)]
pub mod windows_media;

pub use application::desktop::{
    AlbumSummary, ArtistSummary, ArtworkImageFormat, ArtworkView, DesktopApplication,
    DesktopPlaybackState, FolderSummary, GenreSummary, LibraryScanSummary, LibrarySearchResults,
    PlaybackView, PlaylistSummary, PlaylistTrackSummary, TrackSummary,
};
pub use aurelis_core::audio::{SPECTRUM_BAND_COUNT, SpectrumSnapshot, laboratory, open_media};
pub use aurelis_core::library::{
    ArtworkVisual, ListeningAnalytics, ListeningDNA, ListeningPlay, Lyrics, Outcome, PlaylistId,
    Session, SyncedLyricLine, SyncedLyricSegment, TrackId, TrackPlayCount,
};

/// Run the existing command-line interface.
pub fn run_cli() {
    aurelis_core::initialize();
    cli::run();
}
