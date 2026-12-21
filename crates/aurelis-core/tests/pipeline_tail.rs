//! End-to-end checks of the decode -> resample path.
//!
//! The loop below mirrors `decode_next_output_chunk` and the end-of-stream
//! flush in `playback.rs`, so a regression there shows up here.
//!
//! The default suite drives AudioDecoder + AudioResampler with the
//! same process()/process_final()/flush() sequence that PlaybackEngine uses,
//! on synthetic WAV files whose length is chosen to stress the final chunk.
//!
//! It verifies that no real audio is lost at the end of a track, for every
//! source rate AURELIS cares about. The opt-in Windows check uses a real device.

use std::f64::consts::PI;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use aurelis_core::audio::AudioSpec;
use aurelis_core::audio::decoder_stream::AudioDecoder;
use aurelis_core::audio::resampler::AudioResampler;

const OUT_RATE: u32 = 48_000;
const AMPLITUDE: f64 = 0.8;
const TOLERANCE_FRAMES: i64 = 16;

struct TestWav(PathBuf);

impl Drop for TestWav {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Write a stereo 16-bit PCM WAV containing a sine wave.
fn write_wav(name: &str, rate: u32, frames: usize, freq: f64) -> TestWav {
    let channels = 2u16;
    let data_len = (frames * channels as usize * 2) as u32;
    let path = std::env::temp_dir().join(format!("aurelis_{}_{name}.wav", std::process::id()));
    let file = std::fs::File::create_new(&path).unwrap();
    let wav = TestWav(path);
    let mut f = BufWriter::new(file);

    f.write_all(b"RIFF").unwrap();
    f.write_all(&(36 + data_len).to_le_bytes()).unwrap();
    f.write_all(b"WAVEfmt ").unwrap();
    f.write_all(&16u32.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap(); // PCM
    f.write_all(&channels.to_le_bytes()).unwrap();
    f.write_all(&rate.to_le_bytes()).unwrap();
    f.write_all(&(rate * channels as u32 * 2).to_le_bytes())
        .unwrap();
    f.write_all(&(channels * 2).to_le_bytes()).unwrap();
    f.write_all(&16u16.to_le_bytes()).unwrap();
    f.write_all(b"data").unwrap();
    f.write_all(&data_len.to_le_bytes()).unwrap();

    for n in 0..frames {
        let v = AMPLITUDE * (2.0 * PI * freq * n as f64 / rate as f64).sin();
        let s = (v * 32767.0) as i16;
        for _ in 0..channels {
            f.write_all(&s.to_le_bytes()).unwrap();
        }
    }
    f.flush().unwrap();
    wav
}

#[test]
fn laboratory_cancellation_cache_and_same_size_replacement() {
    use aurelis_core::audio::laboratory::Cache;
    use std::sync::atomic::{AtomicBool, Ordering};
    let file = write_wav("lab", 48000, 96000, 1000.);
    let replacement = write_wav("replacement", 48000, 96000, 100.);
    let cancel = AtomicBool::new(false);
    let mut cache = Cache::default();
    assert!(
        cache
            .analyse(&file.0, Some(2.), &cancel, |p| if p > 20 {
                cancel.store(true, Ordering::Relaxed)
            })
            .is_err()
    );
    cancel.store(false, Ordering::Relaxed);
    let mut run = || cache.analyse(&file.0, Some(2.), &cancel, |_| {}).unwrap();
    let (first, hit) = run();
    assert!(!hit && first.band_power[1].unwrap() > 99.);
    assert!(run().1);
    std::fs::copy(&replacement.0, &file.0).unwrap();
    let (next, hit) = run();
    assert!(!hit && next.band_power[0].unwrap() > 99.);
}

/// Same loop as playback_worker. Returns the left channel.
fn run_pipeline(path: &Path, do_flush: bool) -> Vec<f32> {
    let mut decoder = AudioDecoder::open(path).unwrap();
    let source = decoder.spec();
    let target = AudioSpec::new(OUT_RATE, source.channels);
    let mut resampler = AudioResampler::new(source, target).unwrap();

    let mut left = Vec::new();
    let mut take_left = |samples: &[f32]| {
        let (frames, remainder) = samples.as_chunks::<2>();
        assert!(remainder.is_empty());
        left.extend(frames.iter().map(|frame| frame[0]));
    };

    while let Some(chunk) = decoder.next_chunk().unwrap() {
        let out = if chunk.frame_count() == resampler.input_frames_next() {
            resampler.process(&chunk).unwrap()
        } else {
            resampler.process_final(&chunk).unwrap()
        };
        take_left(&out.samples);
    }

    if do_flush {
        take_left(&resampler.flush().unwrap().samples);
    }

    left
}

fn onset(buf: &[f32]) -> usize {
    buf.iter()
        .position(|x| x.abs() > 0.1)
        .expect("no audio found")
}

fn last_audible(buf: &[f32]) -> usize {
    buf.iter()
        .rposition(|x| x.abs() > 0.1)
        .expect("no audio found")
}

#[cfg(windows)]
#[test]
#[ignore = "plays a quiet tone on the default Windows output device"]
fn windows_audio_output() -> Result<(), Box<dyn std::error::Error>> {
    use aurelis_core::audio::{PlaybackEndReason, PlaybackEngine};
    use std::time::{Duration, Instant};

    let wav = write_wav("output", 44_100, 44_100 * 3, 440.0);
    let mut player = PlaybackEngine::open(wav.0.to_str().unwrap())?;
    player.set_volume(0.025);
    println!("Output device format: {:?}", player.output_spec());
    player.play()?;
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut signal = false;
    let mut controls_checked = false;
    let result = loop {
        if let Some(end) = player.poll_end() {
            break end;
        }
        if Instant::now() >= deadline {
            break Err("Windows playback timed out".into());
        }
        signal |= player
            .spectrum_snapshot()
            .bands()
            .iter()
            .any(|&level| level > 0.0);
        if !controls_checked && player.position() >= Duration::from_millis(400) {
            player.pause();
            std::thread::sleep(Duration::from_millis(150));
            let paused = player.position();
            std::thread::sleep(Duration::from_millis(150));
            assert_eq!(player.position(), paused);
            player.seek_by_seconds(1)?;
            assert!(player.position() >= paused + Duration::from_millis(990));
            let target = Duration::from_millis(1_625);
            player.seek_to(target)?;
            std::thread::sleep(Duration::from_millis(100));
            assert!(player.position().abs_diff(target) <= Duration::from_millis(1));
            player.resume();
            controls_checked = true;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    assert_eq!(result?, PlaybackEndReason::Completed);
    assert!(controls_checked);
    assert!(signal);
    assert!(player.position() >= Duration::from_millis(2900));
    player.play()?;
    player.stop();
    player.play()?;
    player.stop();
    assert_eq!(player.wait_end()?, PlaybackEndReason::Stopped);
    Ok(())
}

#[cfg(windows)]
#[test]
#[ignore = "measures pause and resume on the default Windows output device at zero volume"]
fn windows_pause_resume_latency() -> Result<(), Box<dyn std::error::Error>> {
    use aurelis_core::audio::{PlaybackEndReason, PlaybackEngine};
    use std::time::{Duration, Instant};

    // Keep the producer under backpressure for every toggle, well before EOF.
    let wav = write_wav("latency", 44_100, 44_100 * 10, 440.0);
    let mut player = PlaybackEngine::open(wav.0.to_str().unwrap())?;
    player.set_volume(0.0);
    player.play()?;
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut worst_pause = Duration::ZERO;
    let mut worst_resume = Duration::ZERO;
    let mut next = Duration::from_millis(200);
    for interval in [30, 60, 15, 45, 75, 20, 55, 10] {
        while player.position() < next {
            assert!(Instant::now() < deadline, "output stopped advancing");
            std::thread::sleep(Duration::from_millis(1));
        }
        let before = player.position();
        player.pause();
        std::thread::sleep(Duration::from_millis(150));
        let paused = player.position();
        worst_pause = worst_pause.max(paused.saturating_sub(before));
        std::thread::sleep(Duration::from_millis(30));
        assert_eq!(player.position(), paused);
        let start = Instant::now();
        player.resume();
        while player.position() == paused {
            assert!(Instant::now() < deadline, "resume timed out");
            std::thread::sleep(Duration::from_millis(1));
        }
        worst_resume = worst_resume.max(start.elapsed());
        next = player.position() + Duration::from_millis(interval);
    }
    println!(
        "Max position advance after pause {worst_pause:?}, max time to next frame after resume {worst_resume:?}"
    );
    assert!(worst_pause < Duration::from_millis(50));
    assert!(worst_resume < Duration::from_millis(100));

    // Rapid toggles must leave a paused seek silent and resume from the new tail.
    for _ in 0..5 {
        player.pause();
        player.resume();
    }
    player.pause();
    let target = Duration::from_millis(9_750);
    player.seek_to(target)?;
    std::thread::sleep(Duration::from_millis(150));
    assert!(player.position().abs_diff(target) <= Duration::from_millis(1));
    player.resume();
    loop {
        if let Some(reason) = player.poll_end() {
            assert_eq!(reason?, PlaybackEndReason::Completed);
            break;
        }
        assert!(
            Instant::now() < deadline,
            "track failed to finish after resume"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(player.position() >= Duration::from_millis(9_999));
    Ok(())
}

/// Number of real-audio frames, measured as (last audible - first audible).
fn audible_span(buf: &[f32]) -> i64 {
    last_audible(buf) as i64 - onset(buf) as i64
}

#[test]
fn final_chunk_and_flush_preserve_the_whole_tail() {
    // (source rate, input frames, description)
    let cases: [(u32, usize, &str); 9] = [
        (96_000, 48 * 4096 + 722, "96k, short final chunk"),
        (96_000, 48 * 4096 + 4090, "96k, nearly-full final chunk"),
        (96_000, 48 * 4096, "96k, exact multiple of 4096"),
        (96_000, 47 * 4096 + 1, "96k, 1-frame final chunk"),
        (44_100, 48 * 4096 + 722, "44.1k, short final chunk"),
        (44_100, 48 * 4096 + 4090, "44.1k, nearly-full final chunk"),
        (44_100, 48 * 4096, "44.1k, exact multiple of 4096"),
        (192_000, 48 * 4096 + 4000, "192k, final chunk"),
        (88_200, 48 * 4096 + 3000, "88.2k, final chunk"),
    ];

    for (rate, frames, label) in cases {
        let wav = write_wav("tail", rate, frames, 1000.0);

        let ideal = (frames as f64 * OUT_RATE as f64 / rate as f64).round() as i64;
        let out = run_pipeline(&wav.0, true);

        let span = audible_span(&out);
        assert!(
            (span - ideal).abs() <= TOLERANCE_FRAMES,
            "{label}: audible span {span} vs ideal {ideal} (off by {})",
            span - ideal
        );

        // Resampler start-up delay should stay tiny (well under 5 ms).
        assert!(
            onset(&out) < 240,
            "{label}: audio starts late at {}",
            onset(&out)
        );
    }
}

#[test]
fn flush_is_required_when_the_last_chunk_is_full() {
    // Documents *why* flush() exists: when the final decoder chunk is full-size
    // (or nearly), the resampler's delay line still holds real audio, and
    // skipping flush() drops it.
    let frames = 48 * 4096; // exact multiple
    let wav = write_wav("flush_required", 44_100, frames, 1000.0);

    let with_flush = run_pipeline(&wav.0, true);
    let without_flush = run_pipeline(&wav.0, false);

    assert!(
        audible_span(&with_flush) > audible_span(&without_flush),
        "flush() should recover audio that is otherwise lost at the end"
    );
}

/// Opt-in playback of local recordings. Requires tracks longer than four seconds. No scan, history or network services.
#[cfg(windows)]
#[test]
#[ignore = "plays AURELIS_TEST_FLACS (semicolon-separated) quietly on Windows"]
fn windows_flac_analysis() -> Result<(), Box<dyn std::error::Error>> {
    use aurelis_core::audio::PlaybackEngine;
    use aurelis_core::library::Lyrics;
    use std::time::{Duration, Instant};

    let paths = std::env::var_os("AURELIS_TEST_FLACS").ok_or("set AURELIS_TEST_FLACS")?;
    let lyrics = Lyrics::parse_lrc(
        "[offset:+50]\n[00:00.05]First\n[00:01.05]<00:01.05>新<00:01.55>歌<00:02.05>\n[00:02.05]\n[00:03.05]Again",
    );
    let lines = lyrics.synced_lines().unwrap();
    let index = |t: Duration| lines.partition_point(|l| l.timestamp() <= t) - 1;
    for path in std::env::split_paths(&paths) {
        let mut player = PlaybackEngine::open(path.to_str().unwrap())?;
        let rate = player.source_spec().sample_rate;
        player.set_volume(0.005);
        assert_eq!(player.spectrum_snapshot().sequence, 0);
        let start = Instant::now();
        player.play()?;
        let mut complete = None;
        let mut first = None;
        let mut signal = false;
        let mut visited = [false; 4];
        let mut last = Duration::ZERO;
        let mut advanced = start;
        let mut longest = Duration::ZERO;
        while last < Duration::from_millis(3450) {
            assert!(start.elapsed().as_secs() < 8 && player.poll_end().is_none());
            let now = player.position();
            if now > last {
                if !last.is_zero() {
                    longest = longest.max(advanced.elapsed());
                }
                advanced = Instant::now();
            }
            assert!(now >= last);
            visited[index(now)] = true;
            last = now;
            let snap = player.spectrum_snapshot();
            assert_eq!(snap.dropped_blocks, 0);
            signal |= snap.features.rms > 0.;
            if snap.precision().iter().any(|&v| v != i16::MIN) {
                first.get_or_insert(start.elapsed());
            }
            let supported = if rate == 44100 { 122 } else { 123 };
            if snap.precision()[..supported].iter().all(|&v| v != i16::MIN) {
                complete.get_or_insert(start.elapsed());
            }
            std::thread::sleep(Duration::from_millis(3));
        }
        let output = player.output_configuration().unwrap();
        println!(
            "{rate} Hz -> {:?}, first {:?}, full {:?}, max progress interval {:?}, drops 0",
            output.spec, first, complete, longest
        );
        assert_eq!(player.spectrum_snapshot().rate, output.spec.sample_rate);
        assert!(signal && visited.into_iter().all(|x| x));
        assert!(complete.is_some() || output.spec.sample_rate < 40000);
        player.pause();
        std::thread::sleep(Duration::from_millis(50));
        let paused = player.position();
        let listened = player.consumed_duration();
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(player.position(), paused);
        player.seek_to(Duration::from_millis(1250))?;
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(index(player.position()), 1);
        assert_eq!(player.consumed_duration(), listened);
        assert_eq!(player.spectrum_snapshot().sequence, 0);
        let line = &lines[1];
        let words = |t| {
            line.segments()
                .partition_point(|w| line.segment_time(w) <= t)
        };
        assert_eq!(words(player.position()), 1);
        player.resume();
        while player.position() < Duration::from_millis(1550) {
            assert!(start.elapsed().as_secs() < 10);
            std::thread::sleep(Duration::from_millis(3));
        }
        assert_eq!(words(player.position()), 2);
        assert_eq!(player.spectrum_snapshot().precision()[0], i16::MIN);
        player.stop();
    }
    Ok(())
}

#[cfg(windows)]
#[test]
#[ignore = "real Windows playback soak, set AURELIS_TEST_FLACS and optionally AURELIS_SOAK_SECONDS"]
fn windows_playback_soak() -> Result<(), Box<dyn std::error::Error>> {
    use aurelis_core::audio::{PlaybackEndReason, PlaybackEngine};
    use std::time::{Duration, Instant};
    let paths = std::env::var_os("AURELIS_TEST_FLACS").ok_or("set AURELIS_TEST_FLACS")?;
    let target = Duration::from_secs(
        std::env::var("AURELIS_SOAK_SECONDS")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(600),
    );
    let mut played = Duration::ZERO;
    let mut worst = Duration::ZERO;
    let mut drops = 0;
    let start = Instant::now();
    let sources: Vec<_> = std::env::split_paths(&paths).collect();
    for path in sources.iter().cycle() {
        let mut engine = PlaybackEngine::open(path.to_str().ok_or("Invalid path")?)?;
        engine.set_volume(0.001);
        engine.play()?;
        let mut advanced = Instant::now();
        let mut last = Duration::ZERO;
        loop {
            std::thread::sleep(Duration::from_millis(20));
            let now = engine.position();
            assert!(now >= last);
            if now > last {
                if !last.is_zero() {
                    worst = worst.max(advanced.elapsed());
                }
                played += now - last;
                last = now;
                advanced = Instant::now();
            }
            if let Some(end) = engine.poll_end() {
                assert!(matches!(end, Ok(PlaybackEndReason::Completed)));
                break;
            }
            assert!(
                advanced.elapsed() < Duration::from_secs(4),
                "playback stalled"
            );
            if played >= target {
                engine.stop();
                break;
            }
        }
        drops += engine.spectrum_snapshot().dropped_blocks;
        println!(
            "{} Hz, played {played:?}, wall {:?}, longest observed interval {worst:?}, FFT drops {drops}",
            engine.source_spec().sample_rate,
            start.elapsed()
        );
        if played >= target {
            break;
        }
    }
    assert!(played >= target && drops == 0);
    Ok(())
}

#[test]
#[ignore = "creates 10000 short local WAV fixtures to benchmark cold and cached discovery"]
fn large_library_index() -> Result<(), Box<dyn std::error::Error>> {
    use aurelis_core::library::MusicLibrary;
    use std::{fs, time::Instant};
    let source = write_wav("index", 44100, 32, 1000.);
    let root = std::env::temp_dir().join(format!("aurelis-index-{}", std::process::id()));
    fs::create_dir(&root)?;
    let mut files = Vec::with_capacity(10_000);
    for i in 0..10_000 {
        let path = root.join(format!("track-{i:05}.wav"));
        fs::copy(&source.0, &path)?;
        files.push(TestWav(path));
    }
    let mut library = MusicLibrary::new();
    for run in ["cold", "cached"] {
        let now = Instant::now();
        let report = library.scan_directory_cached(&root);
        println!(
            "{run} index {} WAVs in {:?}, added {}, failed {}",
            library.len(),
            now.elapsed(),
            report.added,
            report.failed
        );
        assert_eq!(library.len(), files.len());
        assert_eq!(report.failed, 0);
        if run == "cached" {
            assert_eq!(report.added, 0);
        }
    }
    drop(files);
    let cache = root.join(".aurelis_cache");
    fs::remove_file(cache.join("library-index.json"))?;
    fs::remove_dir(cache)?;
    fs::remove_dir(root)?;
    Ok(())
}
