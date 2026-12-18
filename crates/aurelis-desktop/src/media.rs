//! egui adapter for the shared Windows media session.
use aurelis_app::{DesktopApplication, PlaybackView, windows_media};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use std::sync::mpsc;
use windows::Win32::Foundation::HWND;
pub(crate) use windows_media::Command;

pub(crate) struct MediaSession {
    session: windows_media::MediaSession,
    pub(crate) commands: mpsc::Receiver<Command>,
}

impl MediaSession {
    pub(crate) fn new(context: &eframe::CreationContext<'_>) -> Option<Self> {
        let RawWindowHandle::Win32(handle) = context.window_handle().ok()?.as_raw() else {
            return None;
        };
        let (tx, commands) = mpsc::channel();
        let wake = context.egui_ctx.clone();
        let session =
            windows_media::MediaSession::connect(HWND(handle.hwnd.get() as *mut _), move |cmd| {
                if tx.send(cmd).is_ok() {
                    wake.request_repaint();
                }
            })
            .map_err(|error| eprintln!("Windows media controls unavailable: {error}"))
            .ok()?;
        Some(Self { session, commands })
    }

    pub(crate) fn sync(
        &mut self,
        app: &DesktopApplication,
        playback: &PlaybackView,
    ) -> windows::core::Result<()> {
        self.session.sync(
            playback.current_track_id.and_then(|id| app.track(id)),
            playback,
        )
    }
}
