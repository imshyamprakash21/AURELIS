#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
mod art;
mod collection;
mod lab;
mod player;
mod presence;
mod protocol;

use player::{Message, Player};
use protocol::{Control, Event, PageRequest};
#[cfg(windows)]
use std::io::{self, Write};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, SyncSender},
};
use tauri::{
    Manager, State, WebviewWindow, WebviewWindowBuilder, ipc::Channel, webview::NewWindowResponse,
};

struct Bridge {
    tx: SyncSender<Message>,
    choosing: AtomicBool,
}
impl Bridge {
    fn send(&self, message: Message) -> Result<(), &'static str> {
        self.tx
            .try_send(message)
            .map_err(|_| "Player unavailable or busy. Please retry.")
    }
}

#[tauri::command]
fn subscribe(events: Channel<Event>, bridge: State<'_, Bridge>) -> Result<(), &'static str> {
    bridge.send(Message::Subscribe(events))
}

#[tauri::command]
async fn choose_folder(
    window: WebviewWindow,
    bridge: State<'_, Bridge>,
) -> Result<(), &'static str> {
    if bridge.choosing.swap(true, Ordering::AcqRel) {
        return Err("Folder picker already open.");
    }
    let selected = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Choose your music folder")
        .pick_folder()
        .await;
    bridge.choosing.store(false, Ordering::Release);
    if let Some(folder) = selected {
        bridge.send(Message::Scan(folder.path().to_owned()))?;
    }
    Ok(())
}

#[tauri::command]
fn list_tracks(page: PageRequest, bridge: State<'_, Bridge>) -> Result<(), &'static str> {
    if page.query.len() > 1024 {
        return Err("Search text is too long.");
    }
    bridge.send(Message::Page(page))
}

#[tauri::command]
async fn enable_presence(
    window: WebviewWindow,
    generation: u32,
    bridge: State<'_, Bridge>,
) -> Result<(), &'static str> {
    let consent = rfd::AsyncMessageDialog::new().set_parent(&window)
            .set_title("Share listening on Discord?")
            .set_description("Discord will receive the current title (or filename), artist, album and playback times while playing this session. Your Discord profile may show this publicly.")
            .set_buttons(rfd::MessageButtons::YesNo).show().await;
    if consent == rfd::MessageDialogResult::Yes {
        bridge.send(Message::Control(
            generation,
            Control::Presence { enabled: true },
        ))?;
    }
    Ok(())
}

#[tauri::command]
fn control(
    generation: u32,
    action: Control,
    bridge: State<'_, Bridge>,
) -> Result<(), &'static str> {
    action.validate()?;
    if matches!(action, Control::Presence { enabled: true }) {
        return Err("Native consent required.");
    }
    bridge.send(Message::Control(generation, action))
}

#[cfg(windows)]
thread_local! {
    static MEDIA: std::cell::RefCell<Option<aurelis_app::windows_media::MediaSession>> = const {std::cell::RefCell::new(None)};
}

fn local_document(url: &tauri::Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("http", Some("tauri.localhost")) | ("tauri", Some("localhost"))
    ) && url.port().is_none()
        && matches!(url.path(), "/" | "/index.html")
        && url.username().is_empty()
        && url.password().is_none()
}

fn main() -> tauri::Result<()> {
    let (tx, rx) = mpsc::sync_channel(32);
    let (done, join) = mpsc::channel();
    let shutdown = tx.clone();
    let app = tauri::Builder::default()
        .manage(Bridge {
            tx: tx.clone(),
            choosing: AtomicBool::new(false),
        })
        .invoke_handler(tauri::generate_handler![
            subscribe,
            enable_presence,
            choose_folder,
            control,
            list_tracks
        ])
        .setup(move |app| {
            // A second experimental window must not create a competing playback owner.
            let directory = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            let lock = std::fs::File::options()
                .write(true)
                .create(true)
                .truncate(false)
                .open(directory.join("player.lock"))?;
            match lock.try_lock() {
                Ok(()) => {}
                Err(std::fs::TryLockError::WouldBlock) => {
                    // A duplicate launch is an ordinary exit, not a setup failure.
                    app.handle().exit(0);
                    return Ok(());
                }
                Err(std::fs::TryLockError::Error(e)) => return Err(e.into()),
            }
            app.manage(lock);
            let window =
                WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
                    .title("AURELIS Universe")
                    .inner_size(1280.0, 800.0)
                    .min_inner_size(960.0, 640.0)
                    .disable_drag_drop_handler()
                    .on_navigation(local_document)
                    .on_new_window(|_, _| NewWindowResponse::Deny)
                    .build()?;
            #[cfg(windows)]
            {
                let hwnd = windows::Win32::Foundation::HWND(window.hwnd()?.0);
                let session =
                    aurelis_app::windows_media::MediaSession::connect(hwnd, move |command| {
                        let _ = tx.try_send(Message::Media(command));
                    });
                match session {
                    Ok(session) => MEDIA.set(Some(session)),
                    Err(e) => {
                        let _ = writeln!(io::stderr(), "Windows media controls unavailable: {e}");
                    }
                }
            }
            let handle = app.handle().clone();
            let thread = std::thread::Builder::new()
                .name("aurelis-player".to_owned())
                .spawn(move || Player::new(handle).run(rx))?;
            done.send(thread)?;
            Ok(())
        })
        .build(tauri::generate_context!())?;
    app.run(move |_, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            #[cfg(windows)]
            MEDIA.set(None);
            let _ = shutdown.send(Message::Exit);
            if let Ok(worker) = join.try_recv() {
                let _ = worker.join();
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_the_bundled_document_is_navigable() {
        assert!(local_document(&"http://tauri.localhost/".parse().unwrap()));
        for url in [
            "https://example.org/",
            "file:///C:/Music",
            "http://tauri.localhost:8080/",
            "http://tauri.localhost/other",
            "http://tauri.localhost.example.org/",
        ] {
            assert!(!local_document(&url.parse().unwrap()));
        }
    }
}
