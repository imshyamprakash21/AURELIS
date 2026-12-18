use aurelis_app::ArtworkView;
use base64::{Engine, engine::general_purpose::STANDARD};
use image::{ImageFormat, ImageReader, codecs::jpeg::JpegEncoder};
use std::io::Cursor;

// Keep full-size untrusted picture bytes entirely outside the webview.
pub fn thumbnail(art: ArtworkView, edge: u32) -> Option<String> {
    let mut reader = ImageReader::new(Cursor::new(art.data))
        .with_guessed_format()
        .ok()?;
    if !matches!(reader.format(), Some(ImageFormat::Jpeg | ImageFormat::Png)) {
        return None;
    }
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?;
    let small = image.thumbnail(edge, edge).to_rgb8();
    let mut encoded = Vec::new();
    JpegEncoder::new_with_quality(&mut encoded, 90)
        .encode_image(&small)
        .ok()?;
    Some(STANDARD.encode(encoded))
}

#[cfg(test)]
mod tests {
    use super::*;
    use aurelis_app::ArtworkImageFormat;
    #[test]
    fn rejects_unrecognized_picture_bytes() {
        assert!(
            thumbnail(
                ArtworkView {
                    data: b"<svg/>".to_vec(),
                    format: ArtworkImageFormat::Png,
                    source: String::new(),
                },
                128
            )
            .is_none()
        );
    }
}
