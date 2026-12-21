//! Windowed, power-calibrated stereo analysis of consumed, post-gain output.
//! The callback only copies complete pairs into a bounded SPSC ring.
use super::{ring_buffer::AudioRingBuffer, types::AudioSpec};
use rustfft::{Fft, FftPlanner, num_complex::Complex};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    thread,
    time::Duration,
};

// Keep the existing egui meter and its extended scale as a second projection.
pub const SPECTRUM_BAND_COUNT: usize = 40;
const LOG_BANDS: usize = 120;
const UPPER: [f64; 4] = [20_000., 21_000., 22_000., 23_000.];
pub const PRECISION_BANDS: usize = LOG_BANDS + UPPER.len() - 1;
const TOTAL: usize = PRECISION_BANDS + SPECTRUM_BAND_COUNT;
const SIZE: usize = 1024;
const TAPS: usize = 31;
const MAX_STAGES: usize = 11;
const MIN_BINS: f64 = 2.5;
const UNAVAILABLE: i16 = i16::MIN;
const FLOOR_DB: f32 = -72.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutputConfiguration {
    pub spec: AudioSpec,
    pub device: Option<String>,
}

/// Amplitudes relative to full scale. The three region values are RMS.
/// Transient is positive RMS change relative to a decaying recent envelope.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct AudioFeatures {
    pub bass: f32,
    pub mid: f32,
    pub high: f32,
    pub rms: f32,
    pub transient: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpectrumSnapshot {
    bands: [f32; SPECTRUM_BAND_COUNT],
    /// Tenths of dBFS, full-scale sine reference, floor -1200. i16::MIN
    /// means incomplete window or unavailable at this output sample rate.
    pub levels: [i16; TOTAL],
    pub peaks: [i16; TOTAL],
    pub features: AudioFeatures,
    pub rate: u32,
    pub sequence: u64,
    pub dropped_blocks: u64,
}

impl SpectrumSnapshot {
    /// Restrict both wire projections to complete bands supported by the
    /// original recording. Resampling to a faster output cannot restore data.
    pub fn limit_to_source(&mut self, source: Option<u32>) {
        let ceiling = source.unwrap_or_default().min(self.rate) as f64 / 2.;
        for range in [0..PRECISION_BANDS, PRECISION_BANDS..TOTAL] {
            for i in range.rev() {
                if bounds(i, self.rate).1 <= ceiling {
                    break;
                }
                self.levels[i] = UNAVAILABLE;
                self.peaks[i] = UNAVAILABLE;
                if i >= PRECISION_BANDS {
                    self.bands[i - PRECISION_BANDS] = 0.;
                }
            }
        }
    }
    /// Existing egui display levels (normalized over -72..0 dBFS).
    pub const fn bands(&self) -> &[f32; SPECTRUM_BAND_COUNT] {
        &self.bands
    }
    pub fn precision(&self) -> &[i16] {
        &self.levels[..PRECISION_BANDS]
    }
}
impl Default for SpectrumSnapshot {
    fn default() -> Self {
        Self {
            bands: [0.; SPECTRUM_BAND_COUNT],
            levels: [UNAVAILABLE; TOTAL],
            peaks: [UNAVAILABLE; TOTAL],
            features: AudioFeatures::default(),
            rate: 0,
            sequence: 0,
            dropped_blocks: 0,
        }
    }
}

// Only the analysis worker and control threads touch these short, coherent
// snapshots. No mutex, allocation, FFT or IPC is permitted on the callback.
pub(crate) struct SpectrumShared {
    latest: Mutex<SpectrumSnapshot>,
    pub output: Mutex<Option<OutputConfiguration>>,
    revision: AtomicU64,
}
impl SpectrumShared {
    pub(crate) fn new() -> Self {
        Self {
            latest: Mutex::new(SpectrumSnapshot::default()),
            output: Mutex::new(None),
            revision: AtomicU64::new(0),
        }
    }
    pub(crate) fn snapshot(&self) -> SpectrumSnapshot {
        *self.latest.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn publish(&self, rev: u64, value: SpectrumSnapshot) {
        let mut slot = self.latest.lock().unwrap_or_else(|e| e.into_inner());
        if rev == self.revision.load(Ordering::Acquire) {
            *slot = value;
        }
    }
    pub(crate) fn clear(&self) {
        self.revision.fetch_add(1, Ordering::Release);
        *self.latest.lock().unwrap_or_else(|e| e.into_inner()) = SpectrumSnapshot::default();
    }
}

pub(crate) struct SpectrumTap {
    pub ring: AudioRingBuffer,
    dropped: AtomicU64,
}
impl SpectrumTap {
    pub fn new() -> Self {
        Self {
            ring: AudioRingBuffer::new(32769),
            dropped: AtomicU64::new(0),
        }
    }
    pub fn capture(&self, pcm: &[f32], channels: usize) {
        if channels == 0 || pcm.is_empty() {
            return;
        }
        let frames = pcm.len() / channels;
        if frames > self.ring.available_space() / 2 {
            self.dropped.fetch_add(1, Ordering::Release);
            return;
        }
        self.ring.push_stereo(pcm, channels);
    }
}

pub(crate) struct SpectrumProcessor {
    shared: Arc<SpectrumShared>,
    stop: Arc<AtomicBool>,
    handle: Option<thread::JoinHandle<()>>,
}
impl SpectrumProcessor {
    pub(crate) fn start(
        rate: u32,
        shared: Arc<SpectrumShared>,
    ) -> std::io::Result<(Self, Arc<SpectrumTap>)> {
        let input = Arc::new(SpectrumTap::new());
        let tap = input.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let done = stop.clone();
        let state = shared.clone();
        let mut revision = state.revision.load(Ordering::Acquire);
        let handle = thread::Builder::new()
            .name("aurelis-spectrum".into())
            .spawn(move || {
                let mut analyzer = Analyzer::new(rate);
                let mut samples = [0.; 2048];
                let mut drops = 0;
                while !done.load(Ordering::Relaxed) {
                    let rev = state.revision.load(Ordering::Acquire);
                    let missed = tap.dropped.load(Ordering::Acquire);
                    if revision != rev || missed != drops {
                        // Consumer discards old analysis PCM on a seek or discontinuity.
                        tap.ring.clear();
                        analyzer.reset();
                        drops = missed;
                        revision = rev;
                        state.publish(rev, SpectrumSnapshot::default());
                    }
                    let read = tap.ring.pop(&mut samples);
                    if read == 0 {
                        thread::sleep(Duration::from_millis(3));
                    } else if analyzer.push(&samples[..read]) {
                        analyzer.frame.dropped_blocks = drops;
                        state.publish(rev, analyzer.frame);
                    }
                }
            })?;
        Ok((
            Self {
                shared,
                stop,
                handle: Some(handle),
            },
            input,
        ))
    }
    pub fn reset(&self) {
        self.shared.clear()
    }
}
impl Drop for SpectrumProcessor {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

type Pair = Complex<f32>;
#[derive(Clone, Copy)]
struct Range {
    index: usize,
    low: f32,
    high: f32,
}
struct Stage {
    pcm: Vec<Pair>,
    cursor: usize,
    filled: usize,
    ranges: Vec<Range>,
    rate: f64,
}

impl Stage {
    fn new(rate: f64) -> Self {
        Self {
            pcm: vec![Pair::default(); SIZE],
            cursor: 0,
            filled: 0,
            ranges: Vec::new(),
            rate,
        }
    }
    fn push(&mut self, pair: Pair, coefficients: &[f32; 8]) -> Option<Pair> {
        self.pcm[self.cursor] = pair;
        self.cursor = (self.cursor + 1) & (SIZE - 1);
        self.filled = (self.filled + 1).min(SIZE);
        if self.cursor & 1 != 0 || self.filled < TAPS {
            return None;
        }
        // Symmetric Blackman-windowed half-band FIR. Every other tap
        // except the midpoint is zero. Filter before each 2:1 reduction.
        let at = |lag: usize| self.pcm[(self.cursor + SIZE - 1 - lag) & (SIZE - 1)];
        let mut sum = at(15) * 0.5;
        for (i, &c) in coefficients.iter().enumerate() {
            sum += (at(2 * i) + at(30 - 2 * i)) * c;
        }
        Some(sum)
    }
}

fn halfband() -> [f32; 8] {
    let mut h = std::array::from_fn(|i| {
        let n = (2 * i) as f64 - 15.;
        let x = std::f64::consts::PI * n;
        ((x * 0.5).sin() / x * (0.42 + 0.5 * (x / 15.).cos() + 0.08 * (2. * x / 15.).cos())) as f32
    });
    let scale = 0.25 / h.iter().sum::<f32>();
    for c in &mut h {
        *c *= scale;
    }
    h
}

fn bounds(i: usize, rate: u32) -> (f64, f64) {
    if i < LOG_BANDS {
        let edge = |j| 20. * 1000_f64.powf(j as f64 / LOG_BANDS as f64);
        return (edge(i), edge(i + 1));
    }
    if i < PRECISION_BANDS {
        let j = i - LOG_BANDS;
        return (UPPER[j], UPPER[j + 1]);
    }
    let top = (rate as f64 / 2.).min(25_000.);
    let high = [(18_000., 20_000.), (21_500., 23_000.), (24_000., 25_000.)];
    let count = SPECTRUM_BAND_COUNT - high.partition_point(|&(_, label)| label <= top);
    let edge = |j: usize| {
        if j == SPECTRUM_BAND_COUNT {
            top
        } else if j >= count {
            high[j - count].0
        } else {
            let end = if count < SPECTRUM_BAND_COUNT {
                18_000.
            } else {
                top
            };
            30. * (end / 30.).powf(j as f64 / count as f64)
        }
    };
    let j = i - PRECISION_BANDS;
    (edge(j), edge(j + 1))
}

// Fractional coverage at bin edges apportions measured power only. An
// unresolved band is never reconstructed from other bars.
fn power(bins: &[f32], low: f32, high: f32) -> f32 {
    let first = (low + 0.5).floor() as usize;
    let end = ((high + 0.5).ceil() as usize).min(bins.len());
    let mut p = 0.;
    for (k, bin) in bins.iter().enumerate().take(end).skip(first) {
        let center = k as f32;
        p += bin * (high.min(center + 0.5) - low.max(center - 0.5));
    }
    p
}

struct Analyzer {
    stages: Vec<Stage>,
    coefficients: [f32; 8],
    fft: Arc<dyn Fft<f32>>,
    scratch: Vec<Pair>,
    buffer: Vec<Pair>,
    window: Vec<f32>,
    norm: f32,
    power: Vec<f32>,
    hop: usize,
    pending: usize,
    sum: f64,
    envelope: f32,
    peak_until: [u64; TOTAL],
    frame: SpectrumSnapshot,
}
impl Analyzer {
    fn new(rate: u32) -> Self {
        let rate = rate.max(1);
        let mut stages = vec![Stage::new(rate as f64)];
        for index in 0..TOTAL {
            let (low, high) = bounds(index, rate);
            if high > rate as f64 * 0.5 || low >= high {
                continue;
            }
            for depth in 0..MAX_STAGES {
                let fs = rate as f64 / (1 << depth) as f64;
                let bins = SIZE as f64 / fs;
                if (high - low) * bins < MIN_BINS {
                    continue;
                }
                if high > fs / 2. {
                    break;
                }
                while stages.len() <= depth {
                    stages.push(Stage::new(rate as f64 / (1 << stages.len()) as f64));
                }
                stages[depth].ranges.push(Range {
                    index,
                    low: (low * bins) as f32,
                    high: (high * bins) as f32,
                });
                break;
            }
        }
        let fft = FftPlanner::new().plan_fft_forward(SIZE);
        let window: Vec<_> = (0..SIZE)
            .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / SIZE as f32).cos())
            .collect();
        let norm = 1. / (SIZE as f32 * window.iter().map(|w| w * w).sum::<f32>());
        Self {
            stages,
            coefficients: halfband(),
            scratch: vec![Pair::default(); fft.get_inplace_scratch_len()],
            buffer: vec![Pair::default(); SIZE],
            power: vec![0.; SIZE / 2 + 1],
            fft,
            window,
            norm,
            peak_until: [0; TOTAL],
            hop: (rate as usize / 40).clamp(1, SIZE / 2),
            pending: 0,
            sum: 0.,
            envelope: 0.,
            frame: SpectrumSnapshot {
                rate,
                ..Default::default()
            },
        }
    }
    fn reset(&mut self) {
        for s in &mut self.stages {
            s.filled = 0;
            s.cursor = 0;
        }
        self.sum = 0.;
        self.pending = 0;
        self.envelope = 0.;
        self.peak_until.fill(0);
        self.frame = SpectrumSnapshot {
            rate: self.frame.rate,
            sequence: self.frame.sequence,
            ..Default::default()
        };
    }
    fn push(&mut self, stereo: &[f32]) -> bool {
        let mut updated = false;
        for pair in stereo.as_chunks::<2>().0 {
            let sample = |v: f32| if v.is_finite() { v } else { 0. };
            let mut value = Pair::new(sample(pair[0]), sample(pair[1]));
            self.sum += 0.5 * value.norm_sqr() as f64;
            for stage in &mut self.stages {
                let Some(down) = stage.push(value, &self.coefficients) else {
                    break;
                };
                value = down;
            }
            self.pending += 1;
            if self.pending == self.hop {
                self.measure();
                self.pending = 0;
                self.sum = 0.;
                updated = true;
            }
        }
        updated
    }
    fn measure(&mut self) {
        let frame = &mut self.frame;
        frame.sequence += 1;
        let f = &mut frame.features;
        f.rms = (self.sum / self.pending as f64).sqrt() as f32;
        let dt = self.hop as f32 / frame.rate as f32;
        let rise = (f.rms - self.envelope).max(0.);
        f.transient = (rise / (self.envelope + 0.04))
            .min(1.)
            .max(f.transient * (-dt / 0.08).exp());
        self.envelope = f.rms.max(self.envelope * (-dt / 0.2).exp());
        for stage in &self.stages {
            if stage.filled < SIZE {
                continue;
            }
            for (i, dst) in self.buffer.iter_mut().enumerate() {
                *dst = stage.pcm[(stage.cursor + i) & (SIZE - 1)] * self.window[i];
            }
            self.fft
                .process_with_scratch(&mut self.buffer, &mut self.scratch);
            // L + iR in one FFT. Summing mirrored powers cancels the
            // cross terms without cancelling opposite-phase audio.
            for (k, p) in self.power.iter_mut().enumerate() {
                let mirror = (SIZE - k) & (SIZE - 1);
                let mut total = self.buffer[k].norm_sqr();
                if mirror != k {
                    total += self.buffer[mirror].norm_sqr();
                }
                *p = total * self.norm;
            }
            for r in &stage.ranges {
                // Relative to a full-scale sine, whose mean-square is 1/2.
                let p = power(&self.power, r.low, r.high);
                let db = 10. * p.max(1e-12_f32).log10();
                let value = (db * 10.).round() as i16;
                frame.levels[r.index] = value;
                // Retain short excursions between the host's 50 ms polls.
                if value >= frame.peaks[r.index] || frame.sequence >= self.peak_until[r.index] {
                    frame.peaks[r.index] = value;
                    self.peak_until[r.index] = frame.sequence + (0.1 / dt).ceil() as u64;
                }
                if r.index >= PRECISION_BANDS {
                    frame.bands[r.index - PRECISION_BANDS] =
                        ((db - FLOOR_DB) / -FLOOR_DB).clamp(0., 1.);
                }
            }
            // Shorter windows for visual response than for narrow bass meters.
            let rms = |lo: f32, hi: f32| {
                let scale = SIZE as f32 / stage.rate as f32;
                (0.5 * power(&self.power, lo * scale, hi * scale)).sqrt()
            };
            let region = |threshold: f64| {
                stage.rate <= threshold
                    && (stage.rate * 2. > threshold || stage.rate == frame.rate as f64)
            };
            if region(16_000.) {
                f.bass = rms(20., 250.);
            }
            if region(64_000.) {
                f.mid = rms(250., 4000.);
            }
            if stage.rate == frame.rate as f64 {
                f.high = rms(4000., 20_000.);
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;
    fn tone(rate: u32, hz: f64, seconds: f64, amplitude: f32) -> Vec<f32> {
        (0..(rate as f64 * seconds) as usize)
            .flat_map(|i| {
                let v =
                    (std::f64::consts::TAU * i as f64 * hz / rate as f64).sin() as f32 * amplitude;
                [v, -v]
            })
            .collect()
    }
    fn strongest(f: &SpectrumSnapshot) -> usize {
        f.precision()
            .iter()
            .enumerate()
            .max_by_key(|(_, v)| **v)
            .unwrap()
            .0
    }
    #[test]
    fn upsampling_never_expands_the_measurable_range() {
        assert_eq!(bounds(119, 96000).1, 20000.);
        assert_eq!(bounds(122, 96000), (22000., 23000.));
        let mut a = Analyzer::new(96000);
        a.push(&tone(96000, 22500., 0.2, 0.5));
        assert_ne!(a.frame.levels[122], UNAVAILABLE);
        a.frame.limit_to_source(Some(44100));
        assert_ne!(a.frame.levels[121], UNAVAILABLE);
        assert_eq!(a.frame.levels[122], UNAVAILABLE);
        assert_eq!(a.frame.peaks[122], UNAVAILABLE);
        a.frame.limit_to_source(None);
        assert!(a.frame.levels.iter().all(|&v| v == UNAVAILABLE));
    }

    #[test]
    fn centers_are_calibrated_and_localized_even_in_opposite_phase() {
        for rate in [44100, 48000, 88200, 96000, 192000] {
            let mut a = Analyzer::new(rate);
            let mut worst_error: f32 = 0.;
            for i in 0..PRECISION_BANDS {
                if cfg!(debug_assertions)
                    && ![0, 1, 15, 30, 44, 60, 70, 85, 105, 115, 119, 120, 121, 122].contains(&i)
                {
                    continue;
                }
                a.reset();
                let (lo, hi) = bounds(i, rate);
                if hi > rate as f64 / 2. {
                    assert_eq!(a.frame.levels[i], UNAVAILABLE);
                    continue;
                }
                let hz = (lo * hi).sqrt();
                let window = a
                    .stages
                    .iter()
                    .find(|s| s.ranges.iter().any(|r| r.index == i))
                    .unwrap();
                let duration = (1.15 * SIZE as f64 / window.rate + 0.05).max(0.12);
                a.push(&tone(rate, hz, duration, 0.5));
                assert_eq!(strongest(&a.frame), i, "{rate} Hz, tone {hz}");
                let db = a.frame.levels[i] as f32 / 10.;
                worst_error = worst_error.max((db + 6.0206).abs());
                assert!(worst_error < 0.42, "{rate} {hz} {db}");
            }
            println!("{rate} Hz, largest center error {worst_error:.3} dB");
        }
    }
    #[test]
    fn single_channel_power_and_short_peaks() {
        let mut a = Analyzer::new(48000);
        let (lo, hi) = bounds(100, 48000);
        let mut pcm = tone(48000, (lo * hi).sqrt(), 0.06, 1.);
        for s in pcm.iter_mut().skip(1).step_by(2) {
            *s = 0.;
        }
        a.push(&pcm);
        assert!((a.frame.levels[100] + 30).abs() < 3);
        a.push(&[0.; 4096]);
        assert_eq!(a.frame.levels[100], -1200);
        assert!((a.frame.peaks[100] + 30).abs() < 3);
        a.push(&[0.; 12288]);
        assert_eq!(a.frame.peaks[100], -1200);
    }
    #[test]
    fn independent_neighboring_bass_tones_and_edge_signals() {
        let mut a = Analyzer::new(48000);
        let center = |i| {
            let (lo, hi) = bounds(i, 48000);
            (lo * hi).sqrt()
        };
        let mut pair = tone(48000, center(0), 3.1, 0.25);
        for (s, t) in pair.iter_mut().zip(tone(48000, center(1), 3.1, 0.5)) {
            *s += t;
        }
        a.push(&pair);
        assert!((a.frame.levels[0] + 120).abs() < 7);
        assert!((a.frame.levels[1] + 60).abs() < 7);
        for (hz, index) in [(20., 0), (23000., 122)] {
            a.reset();
            a.push(&tone(48000, hz, 3.1, 0.5));
            assert_eq!(strongest(&a.frame), index);
            assert!((a.frame.levels[index] + 90).abs() < 11);
        }
        // 20 kHz is now an internal boundary. The adjacent power must sum
        // to the half-amplitude tone even if leakage favors the upper bin.
        a.reset();
        a.push(&tone(48000, 20000., 0.25, 0.5));
        assert!(matches!(strongest(&a.frame), 119 | 120));
        let pair: f32 = a.frame.levels[119..=120]
            .iter()
            .map(|&v| 10_f32.powf(v as f32 / 100.))
            .sum();
        assert!((10. * pair.log10() + 6.0206).abs() < 0.3);
    }
    #[test]
    fn silence_warmup_nyquist_and_seek_do_not_invent_measurements() {
        let mut a = Analyzer::new(32000);
        a.push(&tone(32000, 1000., 0.1, 0.25));
        assert_eq!(a.frame.levels[0], UNAVAILABLE);
        assert!(a.frame.features.mid > 0.12);
        a.reset();
        assert!(a.frame.levels.iter().all(|&v| v == UNAVAILABLE));
        a.push(&vec![0.; 32000 * 10]);
        assert_eq!(a.frame.features, AudioFeatures::default());
        for (i, &v) in a.frame.precision().iter().enumerate() {
            assert_eq!(
                v,
                if bounds(i, 32000).1 > 16000. {
                    UNAVAILABLE
                } else {
                    -1200
                }
            );
        }
    }
    #[test]
    fn high_frequency_tones_light_separate_extended_bars() {
        for (rate, hz, expected) in [
            (96000, 20000., 37),
            (96000, 23000., 38),
            (96000, 25000., 39),
            (48000, 20000., 38),
            (48000, 23000., 39),
            (44100, 20000., 39),
        ] {
            let mut a = Analyzer::new(rate);
            a.push(&tone(rate, hz, 0.2, 0.5));
            assert!(a.frame.bands()[expected] > 0.8);
            assert!(
                a.frame
                    .bands()
                    .iter()
                    .enumerate()
                    .all(|(i, &v)| i == expected || v < 0.3)
            );
        }
    }
    #[test]
    fn power_reference_features_and_zero_input() {
        let mut a = Analyzer::new(48000);
        for (i, hz) in [100., 1000., 10000.].into_iter().enumerate() {
            a.reset();
            a.push(&tone(48000, hz, 0.1, 0.5));
            let f = a.frame.features;
            assert!((f.rms - 0.35355).abs() < 0.015);
            assert!(([f.bass, f.mid, f.high][i] - 0.35355).abs() < 0.002);
            assert!(f.transient > 0.1);
            a.push(&vec![0.; 48000 * 8]);
            assert_eq!(a.frame.features.rms, 0.);
            assert!(a.frame.precision().iter().all(|&v| v == -1200));
        }
    }
    #[test]
    fn worker_honors_resets_and_never_splices_overflow() {
        let state = Arc::new(SpectrumShared::new());
        let (worker, tap) = SpectrumProcessor::start(48000, state.clone()).unwrap();
        tap.capture(&tone(48000, 1000., 0.095, 0.5), 2);
        for _ in 0..200 {
            if state.snapshot().sequence >= 3 {
                break;
            }
            thread::sleep(Duration::from_millis(5));
        }
        assert!(state.snapshot().bands().iter().any(|b| *b > 0.7));
        worker.reset();
        assert_eq!(state.snapshot().sequence, 0);
        tap.capture(&vec![0.; 40000], 2);
        assert_eq!(tap.dropped.load(Ordering::Acquire), 1);
    }
    #[test]
    fn analysis_cost_and_window_lengths() {
        for rate in [44100, 48000, 88200, 96000, 192000] {
            let pcm = tone(rate, 987., 0.10, 0.2);
            let mut a = Analyzer::new(rate);
            let started = Instant::now();
            let seconds = if cfg!(debug_assertions) { 1 } else { 15 };
            for _ in 0..seconds * 10 {
                a.push(std::hint::black_box(&pcm));
            }
            let elapsed = started.elapsed().as_secs_f64();
            let windows = [0, 28, 68, 119].map(|i| {
                let s = a
                    .stages
                    .iter()
                    .find(|s| s.ranges.iter().any(|r| r.index == i))
                    .unwrap();
                (SIZE as f64 / s.rate * 1000., s.rate / SIZE as f64)
            });
            println!(
                "{rate} Hz {seconds} s in {elapsed:.4} s ({:.2}% of real time), (ms, Hz/bin) {windows:.3?}",
                elapsed / seconds as f64 * 100.
            );
            assert!(a.frame.sequence >= 20);
        }
    }
}
