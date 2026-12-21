//! Explicit, session-only sharing. Reuse egui's bounded local IPC client.
// No remote artwork service, credentials, or addresses from the WebView.
#[path = "../../aurelis-desktop/src/discord/ipc.rs"]
mod ipc;
use aurelis_app::{DesktopApplication, DesktopPlaybackState, PlaybackView, TrackId};
use serde_json::{Value, json};
use std::{
    sync::{Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const DEFAULT_APPLICATION_ID: &str = "1582983288866209885";
#[derive(Default)]
struct Desired {
    stop: bool,
    song: Option<Value>,
}
pub struct Presence {
    desired: Arc<Mutex<Desired>>,
    last: Option<(TrackId, u32)>,
}
impl Presence {
    pub fn new() -> std::io::Result<Self> {
        let desired = Arc::new(Mutex::new(Desired::default()));
        let shared = desired.clone();
        thread::Builder::new()
            .name("aurelis-presence".into())
            .spawn(move || {
                let mut client: Option<ipc::Client> = None;
                let mut sent = None;
                let mut retry = 0;
                loop {
                    thread::sleep(Duration::from_millis(150));
                    let Ok(d) = shared.lock() else { break };
                    if d.stop || d.song.is_none() {
                        if let Some(mut c) = client.take() {
                            c.clear()
                        }
                        sent = None;
                        if d.stop {
                            break;
                        }
                        continue;
                    }
                    if retry > 0 {
                        retry -= 1;
                        continue;
                    }
                    let song = d.song.clone();
                    drop(d);
                    if client.is_none() {
                        client = ipc::Client::connect(DEFAULT_APPLICATION_ID).ok();
                    }
                    let Some(c) = client.as_mut() else {
                        retry = 40;
                        continue;
                    };
                    if c.poll().is_ok() {
                        if !c.idle() || song == sent {
                            continue;
                        }
                        let Ok(d) = shared.lock() else { break };
                        if d.stop || d.song != song {
                            continue;
                        }
                        if let Some(v) = &song
                            && c.set(v).is_ok()
                        {
                            sent = song;
                            continue;
                        }
                    }
                    {
                        client = None;
                        sent = None;
                        retry = 40
                    }
                }
            })?;
        Ok(Self {
            desired,
            last: None,
        })
    }
    pub fn update(&mut self, app: &DesktopApplication, view: &PlaybackView, revision: u32) {
        let next = view
            .current_track_id
            .filter(|_| view.state == DesktopPlaybackState::Playing)
            .map(|id| (id, revision));
        if next == self.last {
            return;
        }
        self.last = next;
        let song = next.and_then(|(id, _)| {
            let t = app.track(id)?;
            let start = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .ok()?
                .as_secs()
                .saturating_sub(view.position.as_secs());
            let field = |s: &str| {
                let s = crate::protocol::clean(s);
                s[..s.floor_char_boundary(128)].to_owned()
            };
            let mut body = json!({"type":2,"details":field(&t.title),"timestamps":{"start":start}});
            if let Some(meta) = app.track_metadata(id) {
                let tags = [meta.artist.as_deref(), meta.album.as_deref()]
                    .into_iter()
                    .flatten()
                    .map(field)
                    .collect::<Vec<_>>()
                    .join(" · ");
                if !tags.is_empty() {
                    body["state"] = json!(field(&tags));
                }
            }
            if let Some(d) = view.duration {
                body["timestamps"]["end"] = json!(start.saturating_add(d.as_secs()))
            }
            Some(body)
        });
        if let Ok(mut d) = self.desired.lock() {
            d.song = song;
        }
    }
}
impl Drop for Presence {
    fn drop(&mut self) {
        if let Ok(mut d) = self.desired.lock() {
            d.stop = true;
            d.song = None;
        }
    }
}
