use super::{covers, field};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Read, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

// Settings and one song should remain small, even with a long cover URL.
const MAX_JSON_BYTES: u64 = 64 * 1024;

pub(super) fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    if !fs::symlink_metadata(path).ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(MAX_JSON_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > MAX_JSON_BYTES {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

pub(super) fn save_json(path: &Path, data: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec(data)?;
    if bytes.len() as u64 > MAX_JSON_BYTES {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut options = fs::File::options();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    // A failed exclusive open must never remove another writer's file.
    let mut file = options.open(&temporary)?;
    let result = file.write_all(&bytes).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

pub(super) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

// Keep just the last shared song. Never restore an arbitrary RPC payload from disk.
#[derive(Serialize, Deserialize)]
pub(super) struct Recent {
    pub application_id: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<covers::Album>,
    pub cover_url: Option<String>,
    pub played_at: u64,
}

impl Recent {
    pub fn load(path: &Path, id: &str) -> Option<Self> {
        let mut song: Self = read_json(path)?;
        if song.application_id != id || song.played_at == 0 || song.title.trim().is_empty() {
            return None;
        }
        song.title = field(&song.title);
        if song.title.trim().is_empty() {
            return None;
        }
        song.artist = song.artist.as_deref().map(field);
        song.album = song.album.and_then(|album| album.normalized());
        song.cover_url = song.cover_url.as_deref().and_then(covers::artwork_url);
        Some(song)
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        save_json(path, self)
    }

    pub fn attach_cover(&self, activity: &mut Value) -> bool {
        let (Some(album), Some(url)) = (&self.album, &self.cover_url) else {
            return false;
        };
        activity["assets"] = json!({"large_image": url, "large_text": field(&album.title)});
        true
    }

    pub fn inactive(&self, paused: bool, now: u64) -> (Value, u64) {
        let elapsed = now.saturating_sub(self.played_at);
        let (seconds, suffix) = match elapsed {
            0..=3599 => (60, "m"),
            3600..=86399 => (3600, "h"),
            86400..=604799 => (86400, "d"),
            _ => (604800, "w"),
        };
        let age = if elapsed < 60 {
            "just now".to_owned()
        } else {
            format!("{}{suffix} ago", elapsed / seconds)
        };
        let label = if paused { "Paused" } else { "Played" };
        let mut state = format!("{label} {age}");
        if let Some(artist) = &self.artist {
            // Leave room for the age even with unusually long artist tags.
            let mut artist = field(artist);
            while artist.len() + " · ".len() + state.len() > 128 {
                artist.pop();
            }
            if !artist.is_empty() {
                state = format!("{artist} · {state}");
            }
        }
        let next = now.saturating_add(seconds - elapsed % seconds);
        (
            json!({"type": 2, "details": field(&self.title), "state": state}),
            next,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example() -> Recent {
        Recent {
            application_id: "123".into(),
            title: "I Did Something Bad".into(),
            artist: Some("Taylor Swift".into()),
            album: covers::Album::new(Some("Taylor Swift"), Some("reputation")),
            cover_url: Some("https://is1-ssl.mzstatic.com/cover.jpg".into()),
            played_at: 1_700_000_000,
        }
    }

    #[test]
    fn timestamps_follow_the_last_play_and_refresh_at_unit_boundaries() {
        let track = example();
        for (seconds, label, next) in [
            (59, "just now", 60),
            (60, "1m ago", 120),
            (3599, "59m ago", 3600),
            (3600, "1h ago", 7200),
            (86400, "1d ago", 172800),
            (21 * 86400, "3w ago", 28 * 86400),
        ] {
            let (card, deadline) = track.inactive(false, track.played_at + seconds);
            assert_eq!(card["details"], track.title);
            assert_eq!(card["state"], format!("Taylor Swift · Played {label}"));
            assert!(card.get("timestamps").is_none());
            assert_eq!(deadline, track.played_at + next);
        }
        let (paused, _) = track.inactive(true, track.played_at + 90);
        assert_eq!(paused["state"], "Taylor Swift · Paused 1m ago");
    }

    #[test]
    fn oversized_settings_are_ignored_and_save_collisions_leave_files_intact() {
        let path = std::env::temp_dir().join(format!("aurelis-limit-{}.json", std::process::id()));
        let temp = path.with_extension(format!("{}.tmp", std::process::id()));
        let data = json!({"title": "x".repeat(MAX_JSON_BYTES as usize)});
        fs::write(&path, data.to_string()).unwrap();
        assert!(read_json::<Value>(&path).is_none());
        fs::write(&temp, b"keep").unwrap();
        let error = example().save(&path).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&temp).unwrap(), b"keep");
        assert_eq!(fs::read_to_string(&path).unwrap(), data.to_string());
        fs::remove_file(temp).unwrap();
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn restores_one_track_only_for_the_same_application() {
        let path = std::env::temp_dir().join(format!("aurelis-recent-{}.json", std::process::id()));
        let mut track = example();
        track.save(&path).unwrap();
        let restored = Recent::load(&path, "123").unwrap();
        let (mut card, _) = restored.inactive(false, track.played_at + 21 * 86400);
        assert!(restored.attach_cover(&mut card));
        assert_eq!(
            card["assets"]["large_image"],
            "https://is1-ssl.mzstatic.com/cover.jpg"
        );
        assert_eq!(card["assets"]["large_text"], "reputation");
        assert_eq!(card["details"], "I Did Something Bad");
        assert_eq!(card["state"], "Taylor Swift · Played 3w ago");
        assert!(Recent::load(&path, "456").is_none());
        track.cover_url = Some("file:///music/art.jpg".into());
        track.save(&path).unwrap();
        assert!(Recent::load(&path, "123").unwrap().cover_url.is_none());
        fs::remove_file(path).unwrap();
    }
}
