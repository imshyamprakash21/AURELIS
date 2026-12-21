pub mod album_art;
pub mod channel_converter;
pub mod decoder_stream;
pub mod laboratory;
pub mod metadata;
pub mod output;
pub mod playback;
pub mod resampler;
pub mod ring_buffer;
pub mod spectrum;
pub mod stream;
pub mod types;

pub use album_art::{AlbumArt, ArtworkFormat, ArtworkSource, extract_album_art};
pub use metadata::AudioMetadata;
pub use spectrum::{SPECTRUM_BAND_COUNT, SpectrumSnapshot};

pub use playback::{PlaybackEndReason, PlaybackEngine, PlaybackState};

pub use types::{AudioSpec, PcmBuffer};

pub fn open_media(path: &std::path::Path) -> std::io::Result<std::fs::File> {
    crate::local_file::open_media(path)
}
fn probe_limits() -> symphonia::core::meta::MetadataOptions {
    use symphonia::core::meta::{Limit, MetadataOptions};
    MetadataOptions {
        limit_metadata_bytes: Limit::Maximum(1024 * 1024),
        limit_visual_bytes: Limit::Maximum(album_art::MAX_ARTWORK_BYTES),
    }
}
