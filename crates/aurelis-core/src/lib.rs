pub mod audio;
pub mod library;
mod local_file;

pub use library::{MusicLibrary, Track, TrackId};

pub const NAME: &str = "AURELIS";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn initialize() {
    use std::io::Write;
    // A desktop host may inherit a console pipe that closes after launch.
    let _ = writeln!(std::io::stdout(), "{NAME} core initialized — v{VERSION}");
}
