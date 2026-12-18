use std::{
    collections::HashMap,
    sync::mpsc::{self, Receiver, TryRecvError},
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;
use url::Url;

#[derive(Clone, Debug, Eq, Hash, PartialEq, serde::Serialize, serde::Deserialize)]
pub(super) struct Album {
    artist: String,
    pub(super) title: String,
}

impl Album {
    pub(super) fn new(artist: Option<&str>, title: Option<&str>) -> Option<Self> {
        let artist = super::field(artist?);
        let mut title = super::field(title?);
        for depth in ["16", "24", "32"] {
            for rate in ["44.1", "48", "88.2", "96", "176.4", "192", "352.8", "384"] {
                if let Some(base) = title.strip_suffix(&format!("({depth}/{rate})")) {
                    title = base.trim_end().to_owned();
                }
            }
        }
        (!words(&artist).is_empty() && !words(&title).is_empty()).then_some(Self { artist, title })
    }

    pub(super) fn normalized(&self) -> Option<Self> {
        Self::new(Some(&self.artist), Some(&self.title))
    }

    fn search(&self) -> Option<String> {
        let term = format!("{} {}", words(&self.artist), words(&self.title));
        let url = Url::parse_with_params(
            "https://itunes.apple.com/search",
            &[
                ("term", term.as_str()),
                ("entity", "album"),
                ("limit", "15"),
            ],
        )
        .ok()?;
        let bytes = ureq::get(url.as_str())
            .config()
            .timeout_global(Some(Duration::from_secs(8)))
            .build()
            .call()
            .ok()?
            .body_mut()
            .with_config()
            .limit(512 * 1024)
            .read_to_vec()
            .ok()?;
        self.select(&serde_json::from_slice(&bytes).ok()?)
    }

    fn select(&self, response: &Value) -> Option<String> {
        let artist = words(&self.artist).replace(' ', "");
        let title = words(&self.title).replace(' ', "");
        response["results"].as_array()?.iter().find_map(|item| {
            if words(item["artistName"].as_str()?).replace(' ', "") != artist
                || words(item["collectionName"].as_str()?).replace(' ', "") != title
            {
                return None;
            }
            artwork_url(item["artworkUrl100"].as_str()?)
        })
    }
}

pub(super) fn artwork_url(value: &str) -> Option<String> {
    if value.len() > 2048 {
        return None;
    }
    let url = Url::parse(value).ok()?;
    (url.scheme() == "https"
        && url.host_str()?.ends_with(".mzstatic.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none())
    .then(|| url.as_str().replace("100x100bb.jpg", "600x600bb.jpg"))
}

fn words(input: &str) -> String {
    input
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

#[derive(Default)]
pub(super) struct Lookup {
    cache: HashMap<Album, (Instant, Option<String>)>,
    pending: Option<(Album, Receiver<Option<String>>)>,
    next: Option<Instant>,
}

impl Lookup {
    // Only the currently requested key can supply artwork, even after a skip.
    pub(super) fn get(&mut self, key: &Album) -> Option<&str> {
        if let Some((album, rx)) = &self.pending {
            match rx.try_recv() {
                Err(TryRecvError::Empty) => (),
                result => {
                    if self.cache.len() >= 256 {
                        self.cache.clear();
                    }
                    self.cache
                        .insert(album.clone(), (Instant::now(), result.ok().flatten()));
                    self.pending = None;
                }
            }
        }
        if let Some((when, url)) = self.cache.get(key)
            && (url.is_some() || when.elapsed() < Duration::from_secs(120))
        {
            return url.as_deref();
        }
        if self.pending.is_none() && self.next.is_none_or(|t| Instant::now() >= t) {
            self.next = Some(Instant::now() + Duration::from_secs(4));
            let (tx, rx) = mpsc::channel();
            let album = key.clone();
            thread::Builder::new()
                .name("aurelis-covers".into())
                .spawn(move || {
                    let _ = tx.send(album.search());
                })
                .ok()?;
            self.pending = Some((key.clone(), rx));
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn example() -> Album {
        Album::new(
            Some("Jennifer Lopez"),
            Some("Dance Again - The Hits (24/96)"),
        )
        .unwrap()
    }

    #[test]
    fn matches_tag_variations_and_rejects_wrong_artist_or_host() {
        let album = example();
        assert_eq!(album.title, "Dance Again - The Hits");
        let mut data = json!({"results":[{"artistName":"Jennifer Lopez","collectionName":"Dance Again...The Hits","artworkUrl100":"https://is1-ssl.mzstatic.com/100x100bb.jpg"}]});
        assert_eq!(
            album.select(&data).unwrap(),
            "https://is1-ssl.mzstatic.com/600x600bb.jpg"
        );
        data["results"][0]["artistName"] = json!("Other");
        assert!(album.select(&data).is_none());
        data["results"][0]["artistName"] = json!("Jennifer Lopez");
        data["results"][0]["artworkUrl100"] = json!("https://mzstatic.com.example.org/art.jpg");
        assert!(album.select(&data).is_none());
    }

    #[test]
    fn stale_result_never_attaches_to_next_album() {
        let (tx, rx) = mpsc::channel();
        tx.send(Some("previous".into())).unwrap();
        let mut lookup = Lookup {
            pending: Some((example(), rx)),
            next: Some(Instant::now() + Duration::from_secs(4)),
            ..Default::default()
        };
        assert_eq!(
            lookup.get(&Album::new(Some("Other"), Some("Album")).unwrap()),
            None
        );
        assert_eq!(lookup.get(&example()), Some("previous"));
    }

    #[test]
    #[ignore = "requires access to the public iTunes catalog"]
    fn live_cover() {
        let url = example().search().expect("matching album");
        let bytes = ureq::get(&url)
            .config()
            .timeout_global(Some(Duration::from_secs(10)))
            .build()
            .call()
            .unwrap()
            .body_mut()
            .read_to_vec()
            .unwrap();
        assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 600);
    }
}
