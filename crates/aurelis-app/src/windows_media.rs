//! Windows routes configured touchpad gestures, headset buttons and media keys
//! to the active media session. Hosts route commands to their single player owner.
use std::time::Duration;

use crate::{DesktopPlaybackState, PlaybackView, TrackId, TrackSummary};
use windows::{
    Foundation::TypedEventHandler,
    Media::{
        MediaPlaybackStatus, MediaPlaybackType, PlaybackPositionChangeRequestedEventArgs,
        SystemMediaTransportControls as Controls, SystemMediaTransportControlsButton as Button,
        SystemMediaTransportControlsButtonPressedEventArgs as ButtonArgs,
        SystemMediaTransportControlsTimelineProperties as Timeline,
    },
    Win32::{
        Foundation::{HWND, RPC_E_CHANGED_MODE},
        System::WinRT::{
            ISystemMediaTransportControlsInterop, RO_INIT_SINGLETHREADED, RoInitialize,
            RoUninitialize,
        },
    },
    core::{HSTRING, Result, factory},
};

#[derive(Debug, PartialEq)]
pub enum Command {
    Play,
    Pause,
    Next,
    Previous,
    Stop,
    Skip(i64),
    Seek(Duration),
}

// The host creates and drops the session on the window thread. Balance only a
// successful initialization, after releasing the session and its callbacks.
struct Runtime;

impl Drop for Runtime {
    fn drop(&mut self) {
        // SAFETY: paired with RoInitialize on this thread.
        unsafe { RoUninitialize() };
    }
}

#[derive(PartialEq)]
struct State {
    track: TrackId,
    playback: DesktopPlaybackState,
    previous: bool,
    next: bool,
    duration: Option<Duration>,
}

pub struct MediaSession {
    controls: Controls,
    buttons: i64,
    position: Option<i64>,
    _thread: std::marker::PhantomData<std::rc::Rc<()>>,
    last: Option<State>,
    seconds: Option<u64>,
    _runtime: Option<Runtime>,
}

impl MediaSession {
    /// Create and drop on the thread that owns the supplied window.
    pub fn connect(
        hwnd: HWND,
        dispatch: impl Fn(Command) + Send + Sync + Clone + 'static,
    ) -> Result<Self> {
        // SAFETY: the window thread may already have a COM apartment.
        let runtime = match unsafe { RoInitialize(RO_INIT_SINGLETHREADED) } {
            Ok(()) => Some(Runtime),
            Err(error) if error.code() == RPC_E_CHANGED_MODE => None,
            Err(error) => return Err(error),
        };
        let interop = factory::<Controls, ISystemMediaTransportControlsInterop>()?;
        // SAFETY: the HWND belongs to the live host window on this thread.
        let controls: Controls = unsafe { interop.GetForWindow(hwnd)? };
        controls.SetIsEnabled(false)?;
        controls.SetIsPlayEnabled(true)?;
        controls.SetIsPauseEnabled(true)?;
        controls.SetIsStopEnabled(true)?;
        let button = dispatch.clone();
        let buttons = controls.ButtonPressed(&TypedEventHandler::<Controls, ButtonArgs>::new(
            move |_, args| {
                let command = match args.ok()?.Button()? {
                    Button::Play => Command::Play,
                    Button::Pause => Command::Pause,
                    Button::Next => Command::Next,
                    Button::Previous => Command::Previous,
                    Button::Stop => Command::Stop,
                    Button::FastForward => Command::Skip(5),
                    Button::Rewind => Command::Skip(-5),
                    _ => return Ok(()),
                };
                button(command);
                Ok(())
            },
        ))?;
        let position = controls
            .PlaybackPositionChangeRequested(&TypedEventHandler::<
                Controls,
                PlaybackPositionChangeRequestedEventArgs,
            >::new(move |_, args| {
                let ticks = args.ok()?.RequestedPlaybackPosition()?.Duration.max(0) as u64;
                dispatch(Command::Seek(Duration::from_micros(ticks / 10)));
                Ok(())
            }))
            .ok();
        Ok(Self {
            controls,
            buttons,
            position,
            _thread: std::marker::PhantomData,
            last: None,
            seconds: None,
            _runtime: runtime,
        })
    }

    pub fn sync(&mut self, track: Option<&TrackSummary>, playback: &PlaybackView) -> Result<()> {
        let Some(id) = playback.current_track_id else {
            if self.last.is_some() {
                self.controls.SetIsEnabled(false)?;
                self.last = None;
            }
            return Ok(());
        };
        let state = State {
            track: id,
            playback: playback.state,
            previous: playback.current_queue_index.is_some_and(|i| i > 0),
            next: playback
                .current_queue_index
                .is_some_and(|i| i + 1 < playback.queue_track_ids.len()),
            duration: playback.duration,
        };
        if self.last.as_ref() != Some(&state) {
            if self.last.as_ref().is_none_or(|last| last.track != id)
                && let Some(track) = track.filter(|t| t.id == id)
            {
                let display = self.controls.DisplayUpdater()?;
                display.ClearAll()?;
                display.SetType(MediaPlaybackType::Music)?;
                let music = display.MusicProperties()?;
                music.SetTitle(&HSTRING::from(&track.title))?;
                music.SetArtist(&HSTRING::from(&track.artist))?;
                music.SetAlbumTitle(&HSTRING::from(&track.album))?;
                display.Update()?;
            }
            let status = match state.playback {
                DesktopPlaybackState::Playing => MediaPlaybackStatus::Playing,
                DesktopPlaybackState::Paused => MediaPlaybackStatus::Paused,
                _ => MediaPlaybackStatus::Stopped,
            };
            let active = status != MediaPlaybackStatus::Stopped;
            self.controls.SetIsNextEnabled(state.next)?;
            self.controls.SetIsPreviousEnabled(state.previous)?;
            self.controls.SetIsFastForwardEnabled(active)?;
            self.controls.SetIsRewindEnabled(active)?;
            self.controls.SetIsEnabled(true)?;
            self.controls.SetPlaybackStatus(status)?;
            self.last = Some(state);
            self.seconds = None;
        }
        if self.position.is_some() && self.seconds != Some(playback.position.as_secs()) {
            self.seconds = Some(playback.position.as_secs());
            let end = playback.duration.unwrap_or_default();
            let timeline = Timeline::new()?;
            timeline.SetStartTime(Duration::ZERO.into())?;
            timeline.SetEndTime(end.into())?;
            timeline.SetMinSeekTime(Duration::ZERO.into())?;
            timeline.SetMaxSeekTime(end.into())?;
            timeline.SetPosition(playback.position.min(end).into())?;
            self.controls.UpdateTimelineProperties(&timeline)?;
        }
        Ok(())
    }
}

impl Drop for MediaSession {
    fn drop(&mut self) {
        let _ = self.controls.RemoveButtonPressed(self.buttons);
        if let Some(token) = self.position {
            let _ = self.controls.RemovePlaybackPositionChangeRequested(token);
        }
        let _ = self.controls.SetIsEnabled(false);
    }
}

#[cfg(test)]
#[test]
#[ignore = "requires an interactive Windows desktop and creates a temporary local media session"]
fn windows_dispatches_pause_and_seek_to_our_session() -> Result<()> {
    use std::{thread, time::Instant};
    use windows::{
        Media::Control::{
            GlobalSystemMediaTransportControlsSessionManager as Manager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        },
        Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, DispatchMessageW, MSG, PM_REMOVE, PeekMessageW,
            WS_OVERLAPPED,
        },
        core::w,
    };
    // SAFETY: create a hidden, thread-owned window of the built-in STATIC class.
    let hwnd = unsafe {
        CreateWindowExW(
            Default::default(),
            w!("STATIC"),
            w!("AURELIS test"),
            WS_OVERLAPPED,
            0,
            0,
            1,
            1,
            None,
            None,
            None,
            None,
        )?
    };
    let (tx, commands) = std::sync::mpsc::channel();
    let session = MediaSession::connect(hwnd, move |cmd| {
        let _ = tx.send(cmd);
    })?;
    let title = format!("AURELIS media test {}", std::process::id());
    let display = session.controls.DisplayUpdater()?;
    display.SetType(MediaPlaybackType::Music)?;
    display
        .MusicProperties()?
        .SetTitle(&HSTRING::from(&title))?;
    display.Update()?;
    session.controls.SetIsFastForwardEnabled(true)?;
    session.controls.SetIsRewindEnabled(true)?;
    session.controls.SetIsEnabled(true)?;
    session
        .controls
        .SetPlaybackStatus(MediaPlaybackStatus::Playing)?;
    let timeline = Timeline::new()?;
    timeline.SetEndTime(Duration::from_secs(60).into())?;
    timeline.SetMaxSeekTime(Duration::from_secs(60).into())?;
    session.controls.UpdateTimelineProperties(&timeline)?;
    let sender = thread::spawn(move || -> Result<()> {
        let manager = Manager::RequestAsync()?.join()?;
        for _ in 0..40 {
            for candidate in manager.GetSessions()? {
                if candidate.TryGetMediaPropertiesAsync()?.join()?.Title()? == title.as_str() {
                    assert!(candidate.TryTogglePlayPauseAsync()?.join()?);
                    // Dispatching a button is asynchronous. Wait for Windows to see
                    // the paused state before toggling back to playing.
                    for _ in 0..100 {
                        if candidate.GetPlaybackInfo()?.PlaybackStatus()? == Status::Paused {
                            break;
                        }
                        thread::sleep(Duration::from_millis(20));
                    }
                    assert_eq!(
                        candidate.GetPlaybackInfo()?.PlaybackStatus()?,
                        Status::Paused
                    );
                    assert!(candidate.TryTogglePlayPauseAsync()?.join()?);
                    assert!(candidate.TryFastForwardAsync()?.join()?);
                    assert!(candidate.TryRewindAsync()?.join()?);
                    assert!(
                        candidate
                            .TryChangePlaybackPositionAsync(100_000_000)?
                            .join()?
                    );
                    return Ok(());
                }
            }
            thread::sleep(Duration::from_millis(100));
        }
        panic!("Test session did not appear in the Windows media manager");
    });
    let start = Instant::now();
    let mut received = Vec::new();
    let expected = [
        Command::Pause,
        Command::Play,
        Command::Skip(5),
        Command::Skip(-5),
        Command::Seek(Duration::from_secs(10)),
    ];
    while start.elapsed() < Duration::from_secs(8) && received.len() < expected.len() {
        let mut msg = MSG::default();
        // SAFETY: dispatch only messages from this test thread's queue.
        unsafe {
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&msg);
            }
        }
        for command in commands.try_iter() {
            if command == Command::Pause {
                session
                    .controls
                    .SetPlaybackStatus(MediaPlaybackStatus::Paused)?;
            } else if command == Command::Play {
                session
                    .controls
                    .SetPlaybackStatus(MediaPlaybackStatus::Playing)?;
            }
            received.push(command);
        }
        thread::sleep(Duration::from_millis(10));
    }
    drop(display);
    drop(timeline);
    drop(session);
    // SAFETY: destroy the test window on the thread that created it.
    unsafe { DestroyWindow(hwnd)? };
    sender.join().unwrap()?;
    for command in expected {
        assert!(
            received.contains(&command),
            "missing {command:?} in {received:?}"
        );
    }
    Ok(())
}
