use aurelis_core::{
    MusicLibrary,
    audio::{AudioMetadata, decoder_stream::AudioDecoder},
    library::load_lyrics_for_track,
};

// External fixtures are optional so we never put music in the repository.
#[test]
#[ignore = "requires the local mixed-format reference set in AURELIS_MIXED"]
fn mixed_format_reference_set() {
    let dir =
        std::path::PathBuf::from(std::env::var_os("AURELIS_MIXED").expect("Reference folder"));
    let mut library = MusicLibrary::new();
    let mut errors = Vec::new();
    for (ext, codec, depth, embedded) in [
        ("mp3", "MP3", None, true),
        ("m4a", "AAC", None, true),
        ("aac", "AAC", None, false),
        ("ogg", "Vorbis", None, true),
        ("wav", "PCM", Some(16), false),
        ("flac", "FLAC", Some(16), true),
        ("hi.flac", "FLAC", Some(24), false),
    ] {
        let file = dir.join(format!("tone.{ext}"));
        let meta = AudioMetadata::from_file(&file).unwrap();
        let id = library.add_track(&file, meta.clone());
        let lyrics = load_lyrics_for_track(library.get(id).unwrap()).unwrap();
        let lines = lyrics.as_ref().and_then(|l| l.synced_lines());
        let decoded = AudioDecoder::open(&file)
            .and_then(|mut d| d.next_chunk())
            .is_ok_and(|c| c.is_some());
        println!(
            "{ext} {} {:?} {:?} decoded={decoded} timed={}",
            meta.codec,
            meta.sample_rate,
            meta.bit_depth,
            lines.is_some()
        );
        if meta.codec != codec
            || meta.sample_rate != Some(if ext == "hi.flac" { 96000 } else { 44100 })
            || depth.is_some() && meta.bit_depth != depth
            || !decoded
            || embedded
                != lines.is_some_and(|l| l.len() == 2 && l[0].text().starts_with("Embedded"))
        {
            errors.push(ext);
        }
    }
    assert!(errors.is_empty(), "mismatches {errors:?}");
}

#[test]
#[ignore = "read-only discovery/first-chunk and lyric survey of AURELIS_SURVEY"]
fn local_library_survey() {
    let dir = std::path::PathBuf::from(std::env::var_os("AURELIS_SURVEY").expect("Survey folder"));
    let scan = aurelis_core::library::scan_directory(dir);
    assert!(scan.issues.is_empty());
    let mut library = MusicLibrary::new();
    let mut synced = 0;
    let mut plain = 0;
    let mut errors = 0;
    let mut playable = 0;
    for path in &scan.paths {
        let m = AudioMetadata::from_file(path).expect("metadata");
        let id = library.add_track(path, m);
        if AudioDecoder::open(path)
            .and_then(|mut d| d.next_chunk())
            .is_ok_and(|c| c.is_some())
        {
            playable += 1
        }
        match load_lyrics_for_track(library.get(id).unwrap()) {
            Ok(Some(l)) if l.synced_lines().is_some() => synced += 1,
            Ok(Some(_)) => plain += 1,
            Ok(None) => {}
            Err(_) => errors += 1,
        }
    }
    println!(
        "{} indexed, {playable} decoded, {synced} synchronized, {plain} plain, {errors} lyric errors",
        scan.paths.len()
    );
    assert_eq!(playable, scan.paths.len());
    assert_eq!(errors, 0);
}
