use std::{cmp::Reverse, time::Duration};

use super::Track;

/// Field used to order matching tracks.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum SortKey {
    /// Track title, using [`Track::display_title`] fallbacks.
    #[default]
    Title,
    /// Artist, using [`Track::display_artist`] fallbacks.
    Artist,
    /// Album, using [`Track::display_album`] fallbacks.
    Album,
    /// The metadata year/date string.
    Year,
    /// The metadata track number.
    TrackNumber,
    /// Disc number, then track number within each disc.
    DiscNumber,
    /// Track duration.
    Duration,
    /// Stored path, compared lexicographically by the platform's `Path` order.
    Path,
}

/// Direction used when sorting query results.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum SortOrder {
    /// Lowest or alphabetically first value first.
    #[default]
    Ascending,
    /// Highest or alphabetically last value first.
    Descending,
}

/// In-memory search, filter, and sort criteria for a [`MusicLibrary`](super::MusicLibrary).
///
/// All supplied criteria are combined with AND semantics. String filters use
/// exact Unicode lowercase matching; text search is case-insensitive and
/// punctuation-tolerant, requiring each query term to match a word in title,
/// artist, album, album artist, or genre metadata. Search also checks the
/// existing title, artist, and album display fallbacks. No fuzzy matching or
/// ranking is performed. Text sort keys are
/// compared by lowercase value. For optional year, track number, disc number,
/// and duration, `None` sorts before `Some` in ascending order and after
/// `Some` in descending order. Duration bounds are inclusive and exclude
/// tracks with unknown duration. Equal sort values use ascending `TrackId`.
#[derive(Clone, Debug, Default)]
pub struct TrackQuery {
    search: Option<String>,
    artist: Option<String>,
    album_artist: Option<String>,
    album: Option<String>,
    genre: Option<String>,
    year: Option<String>,
    min_duration: Option<Duration>,
    max_duration: Option<Duration>,
    sort_key: SortKey,
    sort_order: SortOrder,
}

impl TrackQuery {
    /// Create a query with no filters, title ascending sort.
    pub fn new() -> Self {
        Self::default()
    }

    /// Match every case-insensitive search term in searchable metadata.
    pub fn search(mut self, text: impl AsRef<str>) -> Self {
        self.search = Some(normalize_search(text.as_ref()));
        self
    }

    /// Require an exact, case-insensitive artist match.
    ///
    /// Uses the track's display artist, including its existing album-artist
    /// and path fallbacks when the corresponding tags are missing.
    pub fn artist(mut self, artist: impl AsRef<str>) -> Self {
        self.artist = Some(normalize(artist.as_ref()));
        self
    }

    /// Require an exact, case-insensitive effective album-artist match.
    ///
    /// Uses the album-artist tag first, then the track artist and path
    /// fallbacks used by [`Track::display_album_artist`].
    pub fn album_artist(mut self, artist: impl AsRef<str>) -> Self {
        self.album_artist = Some(normalize(artist.as_ref()));
        self
    }

    /// Require an exact, case-insensitive album match.
    ///
    /// Uses the track's display album, including its existing path fallback
    /// when the album tag is missing.
    pub fn album(mut self, album: impl AsRef<str>) -> Self {
        self.album = Some(normalize(album.as_ref()));
        self
    }

    /// Require an exact, case-insensitive genre metadata match.
    pub fn genre(mut self, genre: impl AsRef<str>) -> Self {
        self.genre = Some(normalize(genre.as_ref()));
        self
    }

    /// Require an exact, case-insensitive year/date metadata match.
    ///
    /// Numeric years and strings are both accepted; matching is against the
    /// stored metadata string, so a date such as `2024-02-01` does not match
    /// the year filter `2024`.
    pub fn year(mut self, year: impl ToString) -> Self {
        self.year = Some(normalize(&year.to_string()));
        self
    }

    /// Require a known duration at least this long.
    pub fn min_duration(mut self, duration: Duration) -> Self {
        self.min_duration = Some(duration);
        self
    }

    /// Require a known duration no longer than this value.
    pub fn max_duration(mut self, duration: Duration) -> Self {
        self.max_duration = Some(duration);
        self
    }

    /// Select the field used to sort matching tracks.
    pub fn sort_by(mut self, sort_key: SortKey) -> Self {
        self.sort_key = sort_key;
        self
    }

    /// Select ascending or descending result order.
    pub fn order(mut self, sort_order: SortOrder) -> Self {
        self.sort_order = sort_order;
        self
    }
}

pub(super) fn execute<'a>(tracks: &'a [Track], query: &TrackQuery) -> Vec<&'a Track> {
    let terms = query
        .search
        .as_deref()
        .map(|text| text.split_whitespace().collect::<Vec<_>>());
    if terms.as_ref().is_some_and(Vec::is_empty) {
        return Vec::new();
    }
    let mut searchable = String::new();
    let mut matching: Vec<_> = tracks
        .iter()
        .filter(|track| matches_filters(track, query))
        .filter(|track| {
            terms
                .as_deref()
                .is_none_or(|terms| matches_search(track, terms, &mut searchable))
        })
        .collect();

    let order = query.sort_order;
    match query.sort_key {
        SortKey::Title => sort_text(&mut matching, order, |t| {
            Some(normalize(&t.display_title()))
        }),
        SortKey::Artist => sort_text(&mut matching, order, |t| {
            Some(normalize(&t.display_artist()))
        }),
        SortKey::Album => sort_text(&mut matching, order, |t| {
            Some(normalize(&t.display_album()))
        }),
        SortKey::Year => sort_text(&mut matching, order, |t| {
            t.metadata().year.as_deref().map(normalize)
        }),
        SortKey::TrackNumber => sort_values(&mut matching, order, |t| t.metadata().track),
        SortKey::DiscNumber => sort_values(&mut matching, order, |t| {
            (t.metadata().disc, t.metadata().track)
        }),
        SortKey::Duration => sort_values(&mut matching, order, |t| t.metadata().duration),
        SortKey::Path => sort_values(&mut matching, order, Track::path),
    }
    matching
}

// Fold text only once per match. Track IDs always break ties in ascending order.
fn sort_text(tracks: &mut [&Track], order: SortOrder, key: impl Fn(&Track) -> Option<String>) {
    match order {
        SortOrder::Ascending => tracks.sort_by_cached_key(|t| (key(t), t.id())),
        SortOrder::Descending => tracks.sort_by_cached_key(|t| (Reverse(key(t)), t.id())),
    }
}

fn sort_values<'a, K: Ord>(
    tracks: &mut [&'a Track],
    order: SortOrder,
    key: impl Fn(&'a Track) -> K,
) {
    match order {
        SortOrder::Ascending => tracks.sort_unstable_by_key(|t| (key(t), t.id())),
        SortOrder::Descending => tracks.sort_unstable_by_key(|t| (Reverse(key(t)), t.id())),
    }
}

fn matches_filters(track: &Track, query: &TrackQuery) -> bool {
    let metadata = track.metadata();

    query
        .artist
        .as_deref()
        .is_none_or(|artist| normalize(&track.display_artist()) == artist)
        && query
            .album_artist
            .as_deref()
            .is_none_or(|artist| normalize(&track.display_album_artist()) == artist)
        && query
            .album
            .as_deref()
            .is_none_or(|album| normalize(&track.display_album()) == album)
        && query.genre.as_deref().is_none_or(|genre| {
            metadata
                .genre
                .as_deref()
                .is_some_and(|value| normalize(value) == genre)
        })
        && query.year.as_deref().is_none_or(|year| {
            metadata
                .year
                .as_deref()
                .is_some_and(|value| normalize(value) == year)
        })
        && query.min_duration.is_none_or(|minimum| {
            metadata
                .duration
                .is_some_and(|duration| duration >= minimum)
        })
        && query.max_duration.is_none_or(|maximum| {
            metadata
                .duration
                .is_some_and(|duration| duration <= maximum)
        })
}

fn matches_search(track: &Track, terms: &[&str], searchable: &mut String) -> bool {
    searchable.clear();
    let metadata = track.metadata();
    // Display values already include the tags when present, plus the fallbacks.
    append_search_field(searchable, &track.display_title());
    append_search_field(searchable, &track.display_artist());
    append_search_field(searchable, &track.display_album());
    if let Some(artist) = &metadata.album_artist {
        append_search_field(searchable, artist);
    }
    if let Some(genre) = &metadata.genre {
        append_search_field(searchable, genre);
    }
    // Terms contain no spaces, so a match cannot cross a word boundary.
    terms.iter().all(|term| searchable.contains(term))
}

fn normalize(value: &str) -> String {
    value.trim().to_lowercase()
}

fn normalize_search(value: &str) -> String {
    let mut normalized = String::with_capacity(value.len());
    append_search_field(&mut normalized, value);
    normalized.trim().to_owned()
}

fn append_search_field(normalized: &mut String, value: &str) {
    for character in value.chars() {
        if character.is_alphanumeric() {
            normalized.extend(character.to_lowercase());
        } else if !normalized.is_empty() && !normalized.ends_with(' ') {
            normalized.push(' ');
        }
    }
    if !normalized.is_empty() && !normalized.ends_with(' ') {
        normalized.push(' ');
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        audio::AudioMetadata,
        library::{MusicLibrary, TrackId},
    };
    use std::{path::Path, time::Duration};

    fn add_track(library: &mut MusicLibrary, path: &str, metadata: AudioMetadata) -> TrackId {
        library.add_track(path, metadata)
    }

    fn metadata(
        title: Option<&str>,
        artist: Option<&str>,
        album: Option<&str>,
        album_artist: Option<&str>,
        genre: Option<&str>,
        year: Option<&str>,
        track: Option<u32>,
        duration_secs: Option<u64>,
    ) -> AudioMetadata {
        AudioMetadata {
            title: title.map(str::to_owned),
            artist: artist.map(str::to_owned),
            album: album.map(str::to_owned),
            album_artist: album_artist.map(str::to_owned),
            genre: genre.map(str::to_owned),
            year: year.map(str::to_owned),
            track,
            duration: duration_secs.map(Duration::from_secs),
            ..AudioMetadata::default()
        }
    }

    fn query_titles(library: &MusicLibrary, query: &TrackQuery) -> Vec<String> {
        library
            .query(query)
            .iter()
            .map(|track| track.display_title().into_owned())
            .collect()
    }

    #[test]
    fn search_matches_fallbacks_and_keeps_terms_within_one_track() {
        let mut library = MusicLibrary::new();
        let id = library.add_track("Björk/Debut/Big-Time.wav", AudioMetadata::default());
        library.add_track("Other/Album/Later.wav", AudioMetadata::default());

        let matches = library.query(&TrackQuery::new().search("TIME björk deb"));
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].id(), id);
        assert!(
            library
                .query(&TrackQuery::new().search("big later"))
                .is_empty()
        );
        assert!(
            library
                .query(&TrackQuery::new().search("bigtime"))
                .is_empty()
        );
    }

    fn sorting_library() -> MusicLibrary {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "z.wav",
            metadata(
                Some("Beta"),
                Some("Zed"),
                Some("Gamma"),
                None,
                Some("Pop"),
                Some("2002"),
                Some(2),
                Some(20),
            ),
        );
        add_track(
            &mut library,
            "m.wav",
            metadata(
                Some("Alpha"),
                Some("Able"),
                Some("Beta"),
                None,
                Some("Rock"),
                Some("2001"),
                Some(1),
                Some(10),
            ),
        );
        add_track(
            &mut library,
            "a.wav",
            metadata(
                Some("Charlie"),
                Some("Middle"),
                Some("Alpha"),
                None,
                Some("Jazz"),
                Some("2003"),
                Some(3),
                Some(30),
            ),
        );
        library
    }

    #[test]
    fn empty_query_returns_every_track() {
        let library = sorting_library();

        assert_eq!(
            query_titles(&library, &TrackQuery::new()),
            ["Alpha", "Beta", "Charlie"]
        );
    }

    #[test]
    fn search_matches_title_artist_album_album_artist_and_genre() {
        let cases = [
            ("Song love", None, None, None, None),
            ("Title", Some("Lovely Artist"), None, None, None),
            ("Title", None, Some("Love Album"), None, None),
            ("Title", None, None, Some("Love Group"), None),
            ("Title", None, None, None, Some("Love Pop")),
        ];

        for (index, (title, artist, album, album_artist, genre)) in cases.into_iter().enumerate() {
            let mut library = MusicLibrary::new();
            add_track(
                &mut library,
                &format!("{index}.wav"),
                metadata(
                    Some(title),
                    artist,
                    album,
                    album_artist,
                    genre,
                    None,
                    None,
                    None,
                ),
            );

            assert_eq!(
                library.query(&TrackQuery::new().search("love")).len(),
                1,
                "search should match case {index}"
            );
        }
    }

    #[test]
    fn search_is_case_insensitive_and_substring_based() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "song.wav",
            metadata(
                Some("A Wonderful Day"),
                None,
                None,
                None,
                None,
                None,
                None,
                None,
            ),
        );

        assert_eq!(library.query(&TrackQuery::new().search("WONDER")).len(), 1);
        assert_eq!(library.query(&TrackQuery::new().search("absent")).len(), 0);
    }

    #[test]
    fn search_matches_all_punctuation_separated_terms_and_rejects_empty_terms() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "bye.flac",
            metadata(
                Some("bye [Altare Remix]"),
                Some("Ariana Grande"),
                Some("bye [Altare Remix]"),
                None,
                Some("Electronic / Pop"),
                None,
                None,
                None,
            ),
        );

        assert_eq!(
            library
                .query(&TrackQuery::new().search("bye altare remix"))
                .len(),
            1
        );
        assert_eq!(
            library
                .query(&TrackQuery::new().search("ARIANA remix"))
                .len(),
            1
        );
        assert_eq!(
            library
                .query(&TrackQuery::new().search("bye missing"))
                .len(),
            0
        );
        assert_eq!(library.query(&TrackQuery::new().search("!!!")).len(), 0);
    }

    #[test]
    fn search_uses_unicode_aware_lowercase_matching() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "song.wav",
            metadata(Some("CAFÉ"), None, None, None, None, None, None, None),
        );

        assert_eq!(library.query(&TrackQuery::new().search("café")).len(), 1);
    }

    #[test]
    fn search_and_filters_ignore_boundary_whitespace_and_imported_nul_padding() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "song.wav",
            metadata(
                Some("  Café\0\0 "),
                Some(" Beyoncé  Knowles\0"),
                Some(" Album "),
                None,
                Some(" Jazz\t"),
                Some(" 2024 "),
                None,
                None,
            ),
        );

        let query = TrackQuery::new()
            .search(" CAFÉ ")
            .artist(" Beyoncé  Knowles ")
            .album(" Album ")
            .genre(" jazz ")
            .year(" 2024 ");

        assert_eq!(query_titles(&library, &query), ["Café"]);
        assert!(
            library
                .query(&TrackQuery::new().artist("Beyoncé Knowles"))
                .is_empty()
        );
    }

    #[test]
    fn artist_filter_is_exact_and_case_insensitive() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "one.wav",
            metadata(
                Some("One"),
                Some("Justin Bieber"),
                None,
                None,
                None,
                None,
                None,
                None,
            ),
        );
        add_track(
            &mut library,
            "two.wav",
            metadata(
                Some("Two"),
                Some("Justin Bieber Jr"),
                None,
                None,
                None,
                None,
                None,
                None,
            ),
        );

        assert_eq!(
            query_titles(&library, &TrackQuery::new().artist("jUsTiN bIeBeR")),
            ["One"]
        );
    }

    #[test]
    fn album_filter_is_exact_and_case_insensitive() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "one.wav",
            metadata(
                Some("One"),
                None,
                Some("Believe"),
                None,
                None,
                None,
                None,
                None,
            ),
        );
        add_track(
            &mut library,
            "two.wav",
            metadata(
                Some("Two"),
                None,
                Some("Believe Deluxe"),
                None,
                None,
                None,
                None,
                None,
            ),
        );

        assert_eq!(
            query_titles(&library, &TrackQuery::new().album("BELIEVE")),
            ["One"]
        );
    }

    #[test]
    fn genre_filter_is_exact_and_case_insensitive() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "one.wav",
            metadata(Some("One"), None, None, None, Some("Pop"), None, None, None),
        );
        add_track(
            &mut library,
            "two.wav",
            metadata(
                Some("Two"),
                None,
                None,
                None,
                Some("Pop Rock"),
                None,
                None,
                None,
            ),
        );

        assert_eq!(
            query_titles(&library, &TrackQuery::new().genre("pOp")),
            ["One"]
        );
    }

    #[test]
    fn year_filter_matches_the_stored_date_string_exactly() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "one.wav",
            metadata(
                Some("One"),
                None,
                None,
                None,
                None,
                Some("2020"),
                None,
                None,
            ),
        );
        add_track(
            &mut library,
            "two.wav",
            metadata(
                Some("Two"),
                None,
                None,
                None,
                None,
                Some("2020-05-01"),
                None,
                None,
            ),
        );

        assert_eq!(
            query_titles(&library, &TrackQuery::new().year(2020)),
            ["One"]
        );
    }

    #[test]
    fn album_artist_and_inclusive_duration_bounds_combine() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "minimum.wav",
            metadata(
                Some("At minimum"),
                Some("Guest A"),
                Some("Compilation"),
                Some("Various Artists"),
                None,
                None,
                None,
                Some(60),
            ),
        );
        add_track(
            &mut library,
            "maximum.wav",
            metadata(
                Some("At maximum"),
                Some("Guest B"),
                Some("Compilation"),
                Some("Various Artists"),
                None,
                None,
                None,
                Some(180),
            ),
        );
        add_track(
            &mut library,
            "wrong-artist.wav",
            metadata(
                Some("Other album artist"),
                Some("Guest C"),
                Some("Compilation"),
                Some("Another Artist"),
                None,
                None,
                None,
                Some(90),
            ),
        );
        add_track(
            &mut library,
            "unknown-duration.wav",
            metadata(
                Some("Unknown duration"),
                Some("Guest D"),
                Some("Compilation"),
                Some("Various Artists"),
                None,
                None,
                None,
                None,
            ),
        );

        let query = TrackQuery::new()
            .album_artist("various artists")
            .min_duration(Duration::from_secs(60))
            .max_duration(Duration::from_secs(180))
            .sort_by(SortKey::Duration);

        assert_eq!(query_titles(&library, &query), ["At minimum", "At maximum"]);
        assert!(
            library
                .query(&TrackQuery::new().album_artist("Guest A"))
                .is_empty()
        );
    }

    #[test]
    fn filters_combine_with_and_semantics() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "one.wav",
            metadata(
                Some("One"),
                Some("Justin Bieber"),
                Some("Believe"),
                None,
                Some("Pop"),
                Some("2012"),
                None,
                None,
            ),
        );
        add_track(
            &mut library,
            "two.wav",
            metadata(
                Some("Two"),
                Some("Justin Bieber"),
                Some("Believe"),
                None,
                Some("R&B"),
                Some("2012"),
                None,
                None,
            ),
        );

        assert_eq!(
            query_titles(
                &library,
                &TrackQuery::new()
                    .artist("Justin Bieber")
                    .album("Believe")
                    .genre("Pop")
                    .year("2012")
            ),
            ["One"]
        );
    }

    #[test]
    fn search_and_filters_combine_with_and_semantics() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "one.wav",
            metadata(
                Some("Love Yourself"),
                Some("Justin Bieber"),
                None,
                None,
                None,
                None,
                None,
                None,
            ),
        );
        add_track(
            &mut library,
            "two.wav",
            metadata(
                Some("Love Yourself"),
                Some("Another Artist"),
                None,
                None,
                None,
                None,
                None,
                None,
            ),
        );
        add_track(
            &mut library,
            "three.wav",
            metadata(
                Some("Purpose"),
                Some("Justin Bieber"),
                None,
                None,
                None,
                None,
                None,
                None,
            ),
        );

        assert_eq!(
            library
                .query(&TrackQuery::new().search("love").artist("Justin Bieber"))
                .len(),
            1
        );
    }

    #[test]
    fn title_sort_supports_ascending_and_descending_order() {
        let library = sorting_library();

        assert_eq!(
            query_titles(&library, &TrackQuery::new().sort_by(SortKey::Title)),
            ["Alpha", "Beta", "Charlie"]
        );
        assert_eq!(
            query_titles(
                &library,
                &TrackQuery::new()
                    .sort_by(SortKey::Title)
                    .order(SortOrder::Descending)
            ),
            ["Charlie", "Beta", "Alpha"]
        );
    }

    #[test]
    fn all_other_sort_keys_order_tracks_by_the_selected_field() {
        let library = sorting_library();
        let cases = [
            (SortKey::Artist, ["Alpha", "Charlie", "Beta"]),
            (SortKey::Album, ["Charlie", "Alpha", "Beta"]),
            (SortKey::Year, ["Alpha", "Beta", "Charlie"]),
            (SortKey::TrackNumber, ["Alpha", "Beta", "Charlie"]),
            (SortKey::Duration, ["Alpha", "Beta", "Charlie"]),
            (SortKey::Path, ["Charlie", "Alpha", "Beta"]),
        ];

        for (sort_key, expected) in cases {
            assert_eq!(
                query_titles(&library, &TrackQuery::new().sort_by(sort_key)),
                expected,
                "unexpected order for {sort_key:?}"
            );
        }
    }

    #[test]
    fn disc_sort_orders_by_disc_then_track_and_places_missing_values_first() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "disc-two.wav",
            AudioMetadata {
                title: Some("Disc Two".to_owned()),
                disc: Some(2),
                track: Some(1),
                ..AudioMetadata::default()
            },
        );
        add_track(
            &mut library,
            "disc-one-track-two.wav",
            AudioMetadata {
                title: Some("Disc One Track Two".to_owned()),
                disc: Some(1),
                track: Some(2),
                ..AudioMetadata::default()
            },
        );
        add_track(
            &mut library,
            "disc-one-track-one.wav",
            AudioMetadata {
                title: Some("Disc One Track One".to_owned()),
                disc: Some(1),
                track: Some(1),
                ..AudioMetadata::default()
            },
        );
        add_track(
            &mut library,
            "unknown-disc.wav",
            AudioMetadata {
                title: Some("Unknown Disc".to_owned()),
                track: Some(1),
                ..AudioMetadata::default()
            },
        );

        assert_eq!(
            query_titles(&library, &TrackQuery::new().sort_by(SortKey::DiscNumber)),
            [
                "Unknown Disc",
                "Disc One Track One",
                "Disc One Track Two",
                "Disc Two"
            ]
        );
    }

    #[test]
    fn missing_sort_metadata_has_deterministic_option_order() {
        let mut library = MusicLibrary::new();
        add_track(
            &mut library,
            "missing.wav",
            metadata(Some("Missing"), None, None, None, None, None, None, None),
        );
        add_track(
            &mut library,
            "present-later.wav",
            metadata(
                Some("Later"),
                None,
                None,
                None,
                None,
                Some("2022"),
                Some(2),
                Some(20),
            ),
        );
        add_track(
            &mut library,
            "present-first.wav",
            metadata(
                Some("First"),
                None,
                None,
                None,
                None,
                Some("2020"),
                Some(1),
                Some(10),
            ),
        );

        for sort_key in [SortKey::Year, SortKey::TrackNumber, SortKey::Duration] {
            assert_eq!(
                query_titles(&library, &TrackQuery::new().sort_by(sort_key)),
                ["Missing", "First", "Later"],
                "None should sort first in ascending {sort_key:?} order"
            );
            assert_eq!(
                query_titles(
                    &library,
                    &TrackQuery::new()
                        .sort_by(sort_key)
                        .order(SortOrder::Descending)
                ),
                ["Later", "First", "Missing"],
                "None should sort last in descending {sort_key:?} order"
            );
        }
    }

    #[test]
    fn equal_sort_values_use_track_id_as_fixed_ascending_tie_breaker() {
        let mut library = MusicLibrary::new();
        let first_id = add_track(
            &mut library,
            "z.wav",
            metadata(Some("Same"), None, None, None, None, None, None, None),
        );
        let second_id = add_track(
            &mut library,
            "a.wav",
            metadata(Some("Same"), None, None, None, None, None, None, None),
        );

        for order in [SortOrder::Ascending, SortOrder::Descending] {
            let results = library.query(&TrackQuery::new().sort_by(SortKey::Title).order(order));
            assert_eq!(results[0].id(), first_id);
            assert_eq!(results[1].id(), second_id);
        }
    }

    #[test]
    fn query_returns_read_only_library_references_without_mutating_tracks() {
        let mut library = MusicLibrary::new();
        let id = add_track(
            &mut library,
            "song.wav",
            metadata(Some("Original"), None, None, None, None, None, None, None),
        );
        let original_len = library.len();
        let original_title = library.get(id).unwrap().metadata().title.clone();

        let results = library.query(&TrackQuery::new());

        assert!(std::ptr::eq(results[0], library.get(id).unwrap()));
        assert_eq!(library.len(), original_len);
        assert_eq!(library.get(id).unwrap().metadata().title, original_title);
        assert_eq!(Path::new("song.wav"), library.get(id).unwrap().path());
    }
}
