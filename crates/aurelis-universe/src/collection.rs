//! Library-relative, paged commands. No IPC argument is a filesystem path.
use crate::protocol::clean;
use aurelis_app::DesktopApplication;
use serde::{Deserialize, Serialize};

const PAGE: usize = 32;
const MAX_ADDED_QUEUE: usize = 100_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum View {
    Queue,
    Playlists,
    Tracks,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Edit {
    Create { name: String },
    Rename { name: String },
    Delete { confirmed: bool },
    Add { index: usize },
    Enqueue { index: usize },
    Start,
    Append,
    Jump { at: usize },
    Clear,
    Remove { at: usize },
    Move { at: usize, to: usize },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    view: View,
    list: Option<usize>,
    offset: usize,
    revision: Option<u32>,
    edit: Option<Edit>,
}
#[derive(Serialize)]
pub struct Row {
    name: String,
    detail: String,
    index: Option<usize>,
}
#[derive(Serialize)]
pub struct Page {
    pub revision: u32,
    view: &'static str,
    list: Option<usize>,
    name: Option<String>,
    offset: usize,
    total: usize,
    rows: Vec<Row>,
    editable: bool,
}

impl Request {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.edit.is_some() && self.revision.is_none() {
            return Err("Missing collection revision.");
        }
        match &self.edit {
            Some(Edit::Create { name } | Edit::Rename { name })
                if name.trim().is_empty()
                    || name.len() > 256
                    || name.chars().any(char::is_control) =>
            {
                Err("Use a short playlist name without control characters.")
            }
            Some(Edit::Delete { confirmed: false }) => Err("Confirmation required."),
            _ => Ok(()),
        }
    }
    pub fn apply(
        &mut self,
        app: &mut DesktopApplication,
        revision: &mut u32,
    ) -> Result<bool, String> {
        self.validate()?;
        let Some(edit) = self.edit.take() else {
            return Ok(false);
        };
        if self.revision != Some(*revision) {
            return Err("Collection changed".into());
        }
        let id = self
            .list
            .and_then(|i| app.playlist_at(i))
            .map(|p| p.id)
            .ok_or("Playlist unavailable");
        let track = |i: usize| app.tracks().get(i).map(|t| t.id).ok_or("Track unavailable");
        let room = |n: usize| {
            app.playback().queue_track_ids.len().saturating_add(n)
                <= app.tracks().len().saturating_add(MAX_ADDED_QUEUE)
        };
        match (&self.view, edit) {
            (View::Playlists, Edit::Create { name }) => {
                app.create_playlist(&name)?;
                self.list = Some(app.playlist_count() - 1);
                self.view = View::Tracks;
                self.offset = 0;
            }
            (View::Tracks, Edit::Rename { name }) => app.rename_playlist(id?, &name)?,
            (View::Tracks, Edit::Delete { confirmed: true }) => {
                app.delete_playlist(id?)?;
                self.view = View::Playlists;
                self.list = None;
                self.offset = 0;
            }
            (View::Tracks, Edit::Add { index }) => {
                let id = id?;
                app.add_track_to_playlist(id, track(index)?)?;
                self.offset = app
                    .playlist_entries(id)
                    .map_or(0, |e| e.len().saturating_sub(1) / PAGE * PAGE);
            }
            (View::Queue, Edit::Enqueue { index }) if room(1) => {
                app.enqueue_track(track(index)?)?
            }
            (View::Tracks, Edit::Start) => app.play_playlist(id?)?,
            (View::Tracks, Edit::Append) => {
                let id = id?;
                if !room(app.playlist_entries(id).ok_or("Missing playlist")?.len()) {
                    return Err("Queue full".into());
                }
                app.queue_playlist(id)?
            }
            (View::Queue, Edit::Jump { at }) => {
                app.play_queue_entry(at)?;
            }
            (View::Queue, Edit::Clear) => {
                app.clear_upcoming_queue();
            }
            (View::Queue, Edit::Remove { at }) => {
                app.remove_upcoming_track(at)?;
            }
            (View::Queue, Edit::Move { at, to }) => app.move_upcoming_track(at, to)?,
            (View::Tracks, Edit::Remove { at }) => app.remove_playlist_track(id?, at)?,
            (View::Tracks, Edit::Move { at, to }) => app.move_playlist_track(id?, at, to)?,
            _ => return Err("Invalid action".into()),
        }
        *revision = revision.wrapping_add(1);
        Ok(true)
    }

    pub fn page(&self, app: &DesktopApplication, revision: u32) -> Page {
        let list = self.list.and_then(|i| app.playlist_at(i));
        let entries = list
            .as_ref()
            .and_then(|p| app.playlist_entries(p.id))
            .unwrap_or_default();
        let queue = app.playback().queue_track_ids;
        let (view, total) = match self.view {
            View::Queue => ("queue", queue.len()),
            View::Playlists => ("playlists", app.playlist_count()),
            View::Tracks => ("tracks", entries.len()),
        };
        let offset = self.offset.min(total.saturating_sub(1)) / PAGE * PAGE;
        let rows = (offset..total.min(offset.saturating_add(PAGE)))
            .map(|i| {
                let item = match self.view {
                    View::Playlists => {
                        let p = app.playlist_at(i).expect("bounded by playlist count");
                        return Row {
                            name: clean(&p.name),
                            detail: format!("{} tracks", p.track_count),
                            index: Some(i),
                        };
                    }
                    View::Queue => app.track(queue[i]),
                    View::Tracks => app.track_by_path(entries[i].path()),
                };
                match item {
                    Some(t) => Row {
                        name: clean(&t.title),
                        detail: clean(&t.artist),
                        index: app.track_index(t.id),
                    },
                    None => Row {
                        name: "Unavailable file".into(),
                        detail: String::new(),
                        index: None,
                    },
                }
            })
            .collect();
        Page {
            view,
            total,
            offset,
            rows,
            revision,
            list: self.list,
            name: list.map(|p| clean(&p.name)),
            editable: app.can_edit_playlists(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_unconfirmed_or_stale_mutations_and_bounds_pages() {
        let mut app = DesktopApplication::new();
        let mut r = Request {
            view: View::Queue,
            list: None,
            offset: usize::MAX,
            revision: Some(2),
            edit: Some(Edit::Clear),
        };
        assert!(r.apply(&mut app, &mut 3).is_err());
        assert!(r.page(&app, 3).rows.is_empty());
        r.edit = Some(Edit::Delete { confirmed: false });
        assert!(r.validate().is_err());
        r.edit = Some(Edit::Create {
            name: "x".repeat(257),
        });
        assert!(r.validate().is_err());
    }
}
