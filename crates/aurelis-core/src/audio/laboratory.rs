//! On-demand analysis of decoded source PCM. Independent of device rate,
//! volume, transport and the live output analyser.
mod peak;
use super::decoder_stream::AudioDecoder;
use ebur128::{EbuR128, Mode};
use rustfft::{Fft, FftPlanner, num_complex::Complex32};
use serde::Serialize;
use std::{
    collections::VecDeque,
    fs,
    io::Read,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::SystemTime,
};

pub const VERSION: u32 = 1;
const N: usize = 4096;
const HOP: usize = N / 2;
const MAX_COLUMNS: usize = 512;
const ROWS: usize = 96;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub version: u32,
    pub rate: u32,
    pub channels: usize,
    pub seconds: f64,
    pub lufs: Option<f64>,
    pub range: Option<f64>,
    pub peak: Option<f64>,
    pub true_peak: Option<f64>,
    pub rms: Option<f64>,
    pub crest: Option<f64>,
    pub correlation: Option<f64>,
    pub balance: Option<f64>,
    pub left: Option<f64>,
    pub right: Option<f64>,
    pub near_rail: u64,
    pub over: u64,
    pub band_power: [Option<f64>; 5],
    pub fft: usize,
    pub column_seconds: f64,
    pub edges: Vec<f64>,
    pub map: Vec<i16>,
}

fn db(power: f64) -> Option<f64> {
    (power > 0. && power.is_finite()).then(|| 10. * power.log10())
}

// Paired L+iR FFT. Folding mirror powers cancels cross terms even for
// anti-phase stereo. Each row contains at least one actual frequency bin.
struct Map {
    fft: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    buffer: Vec<Complex32>,
    scratch: Vec<Complex32>,
    input: Vec<Complex32>,
    used: usize,
    rows: Vec<(usize, usize)>,
    groups: Vec<usize>,
    distribution: [f64; 5],
    columns: Vec<[f64; ROWS]>,
    windows: usize,
    stride: usize,
    bin: f64,
}
impl Map {
    fn new(rate: u32) -> Self {
        let fft = FftPlanner::new().plan_fft_forward(N);
        let bin = rate as f64 / N as f64;
        let first = (20. / bin).ceil().max(1.);
        let mut edges: Vec<_> = (0..=ROWS)
            .map(|i| {
                (first * ((HOP + 1) as f64 / first).powf(i as f64 / ROWS as f64)).round() as usize
            })
            .collect();
        edges.dedup();
        let rows = edges.windows(2).map(|w| (w[0], w[1])).collect();
        let groups = (0..=HOP)
            .map(|i| [250., 2000., 6000., 20000.].partition_point(|v| *v <= i as f64 * bin))
            .collect();
        Self {
            window: (0..N)
                .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / N as f32).cos())
                .collect(),
            scratch: vec![Complex32::default(); fft.get_inplace_scratch_len()],
            fft,
            buffer: vec![Complex32::default(); N],
            input: vec![Complex32::default(); N],
            used: HOP,
            rows,
            groups,
            distribution: [0.; 5],
            columns: Vec::with_capacity(MAX_COLUMNS),
            windows: 0,
            stride: 1,
            bin,
        }
    }

    fn push(&mut self, left: f32, right: f32) {
        self.input[self.used] = Complex32::new(left, right);
        self.used += 1;
        if self.used == N {
            self.transform()
        }
    }

    fn transform(&mut self) {
        for ((v, x), w) in self.buffer.iter_mut().zip(&self.input).zip(&self.window) {
            *v = *x * *w;
        }
        self.fft
            .process_with_scratch(&mut self.buffer, &mut self.scratch);
        self.input.copy_within(HOP.., 0);
        self.used = HOP;
        // Compact adjacent time columns by adding linear power sums. Keep
        // their exact denominator, including the short final column.
        if self.windows == MAX_COLUMNS * self.stride {
            for i in 0..MAX_COLUMNS / 2 {
                for r in 0..self.rows.len() {
                    self.columns[i][r] = self.columns[2 * i][r] + self.columns[2 * i + 1][r];
                }
            }
            self.columns.truncate(MAX_COLUMNS / 2);
            self.stride *= 2;
        }
        if self.windows.is_multiple_of(self.stride) {
            self.columns.push([0.; ROWS]);
        }
        let col = self.columns.last_mut().unwrap();
        self.windows += 1;
        // N sum(w²), and divide by two for the mean of two channels.
        let scale = 1. / (0.75 * (N * N) as f64);
        for (row, &(lo, hi)) in self.rows.iter().enumerate() {
            for k in lo..hi {
                let mut p = self.buffer[k].norm_sqr() as f64;
                if k != HOP {
                    p += self.buffer[N - k].norm_sqr() as f64
                }
                col[row] += p * scale;
                self.distribution[self.groups[k]] += p * scale;
            }
        }
    }

    fn finish(&mut self) -> (Vec<f64>, Vec<i16>) {
        if self.used > HOP {
            self.input[self.used..].fill(Complex32::default());
            self.transform();
        }
        let mut edges: Vec<_> = self
            .rows
            .iter()
            .map(|(i, _)| (*i as f64 - 0.5) * self.bin)
            .collect();
        edges.push(HOP as f64 * self.bin);
        let mut map = Vec::with_capacity(self.rows.len() * self.columns.len());
        for (i, c) in self.columns.iter().enumerate() {
            let count = self.stride.min(self.windows - i * self.stride);
            for &sum in &c[..self.rows.len()] {
                map.push((10. * db(sum / count as f64).unwrap_or(-120.).max(-120.)).round() as i16);
            }
        }
        (edges, map)
    }
}

struct Meter {
    rate: u32,
    channels: usize,
    frames: u64,
    sums: [f64; 2],
    squares: [f64; 2],
    cross: f64,
    peak: f64,
    near_rail: u64,
    over: u64,
    ebu: EbuR128,
    fast: Option<peak::Peak>,
    map: Map,
}
impl Meter {
    fn new(rate: u32, channels: usize) -> Result<Self, &'static str> {
        if !(8000..=192000).contains(&rate) || !(1..=2).contains(&channels) {
            return Err("Full analysis supports mono and stereo sources from 8 to 192 kHz.");
        }
        let fast = peak::Peak::new(rate, channels);
        let mut mode = Mode::I | Mode::LRA | Mode::HISTOGRAM;
        if fast.is_none() {
            mode |= Mode::TRUE_PEAK;
        }
        Ok(Self {
            fast,
            rate,
            channels,
            frames: 0,
            sums: [0.; 2],
            squares: [0.; 2],
            cross: 0.,
            peak: 0.,
            near_rail: 0,
            over: 0,
            ebu: EbuR128::new(channels as u32, rate, mode)
                .map_err(|_| "Meter initialization failed.")?,
            map: Map::new(rate),
        })
    }

    fn add(&mut self, pcm: &[f32]) -> Result<(), &'static str> {
        if !pcm.len().is_multiple_of(self.channels)
            || pcm.iter().any(|s| !s.is_finite() || s.abs() > 1e6)
        {
            return Err("The decoder returned invalid audio.");
        }
        self.ebu
            .add_frames_f32(pcm)
            .map_err(|_| "The loudness meter rejected this source.")?;
        if let Some(fast) = &mut self.fast {
            fast.push(pcm);
        }
        for frame in pcm.chunks_exact(self.channels) {
            self.frames += 1;
            for (ch, &s) in frame.iter().enumerate() {
                let x = s as f64;
                self.peak = self.peak.max(x.abs());
                self.near_rail += u64::from(x.abs() >= 0.999);
                self.over += u64::from(x.abs() > 1.);
                self.sums[ch] += x;
                self.squares[ch] += x * x;
            }
            let right = frame[self.channels - 1];
            self.cross += frame[0] as f64 * right as f64;
            self.map.push(frame[0], right);
        }
        Ok(())
    }

    fn finish(mut self) -> Result<Report, &'static str> {
        if self.frames == 0 {
            return Err("No decoded frames.");
        }
        let n = self.frames as f64;
        let seconds = n / self.rate as f64;
        let lufs = self.ebu.loudness_global().ok().filter(|v| v.is_finite());
        let range = self
            .ebu
            .loudness_range()
            .ok()
            .filter(|v| v.is_finite() && seconds >= 10. && lufs.is_some());
        // Flush the interpolator only after taking the loudness readings.
        let mut tp = self.peak;
        if let Some(mut fast) = self.fast {
            fast.push(&[0.; 64]);
            tp = tp.max(fast.maximum as f64);
        } else {
            self.ebu
                .add_frames_f32(&[0.; 64])
                .map_err(|_| "Peak measurement failed.")?;

            for ch in 0..self.channels {
                tp = tp.max(
                    self.ebu
                        .true_peak(ch as u32)
                        .map_err(|_| "Peak measurement failed.")?,
                );
            }
        }
        let peak = db(self.peak * self.peak);
        let rms = db(self.squares.iter().sum::<f64>() / (n * self.channels as f64));
        let variance = |i: usize| self.squares[i] - self.sums[i].powi(2) / n;
        let correlation = (self.channels == 2
            && variance(0) > self.squares[0] * 1e-10
            && variance(1) > self.squares[1] * 1e-10)
            .then(|| {
                ((self.cross - self.sums[0] * self.sums[1] / n)
                    / (variance(0) * variance(1)).sqrt())
                .clamp(-1., 1.)
            });
        let left = db(self.squares[0] / n);
        let right = db(self.squares[1] / n);
        let (edges, map) = self.map.finish();
        let total = self.map.distribution.iter().sum::<f64>();
        let band_power = std::array::from_fn(|i| {
            (total > 0. && [20., 250., 2000., 6000., 20000.][i] < self.rate as f64 / 2.)
                .then(|| 100. * self.map.distribution[i] / total)
        });
        Ok(Report {
            version: VERSION,
            rate: self.rate,
            channels: self.channels,
            seconds,
            lufs,
            range,
            peak,
            true_peak: db(tp * tp),
            rms,
            crest: peak.zip(rms).map(|(p, r)| p - r),
            correlation,
            balance: right.zip(left).map(|(r, l)| r - l),
            left,
            right,
            near_rail: self.near_rail,
            over: self.over,
            band_power,
            fft: N,
            column_seconds: (HOP * self.map.stride) as f64 / self.rate as f64,
            edges,
            map,
        })
    }
}

type Key = (u32, blake3::Hash);
/// Session-local LRU. No file names, PCM or listening preferences on disk.
#[derive(Default)]
pub struct Cache(VecDeque<(Key, Report)>);

fn stamp(path: &Path) -> Result<(u64, SystemTime), &'static str> {
    let meta = fs::symlink_metadata(path).map_err(|_| "Source unavailable.")?;
    if !meta.is_file() {
        return Err("Expected a regular local audio file.");
    }
    Ok((
        meta.len(),
        meta.modified().map_err(|_| "No modification time.")?,
    ))
}

impl Cache {
    pub fn analyse(
        &mut self,
        path: &Path,
        expected: Option<f64>,
        cancel: &AtomicBool,
        mut progress: impl FnMut(u8),
    ) -> Result<(Report, bool), &'static str> {
        let check = || {
            if cancel.load(Ordering::Relaxed) {
                Err("Cancelled")
            } else {
                Ok(())
            }
        };
        check()?;
        let before = stamp(path)?;
        let mut reader = super::open_media(path).map_err(|_| "Could not open this file.")?;
        let mut block = vec![0; 131072];
        let mut hasher = blake3::Hasher::new();
        let mut bytes = 0;
        loop {
            check()?;
            let n = reader.read(&mut block).map_err(|_| "File read failed.")?;
            if n == 0 {
                break;
            }
            hasher.update(&block[..n]);
            bytes += n as u64;
            progress((bytes as f64 * 10. / before.0.max(1) as f64).min(10.) as u8);
        }
        let key = (VERSION, hasher.finalize());
        let unchanged = || {
            if stamp(path)? == before && bytes == before.0 {
                Ok(())
            } else {
                Err("The file changed during analysis. Run again.")
            }
        };
        unchanged()?;
        check()?;
        if let Some(index) = self.0.iter().position(|entry| entry.0 == key) {
            let hit = self.0.remove(index).unwrap();
            let report = hit.1.clone();
            self.0.push_front(hit);
            return Ok((report, true));
        }
        let mut decoder = AudioDecoder::open_with_chunk_size(path, 8192)
            .map_err(|_| "Cannot decode this source.")?;
        let spec = decoder.spec();
        let mut m = Meter::new(spec.sample_rate, spec.channels)?;
        let seconds = expected.filter(|s| s.is_finite() && *s > 0.);
        while let Some(chunk) = decoder
            .next_chunk()
            .map_err(|_| "Decoding failed. No result saved.")?
        {
            check()?;
            m.add(&chunk.samples)?;
            if let Some(duration) = seconds {
                progress(
                    10 + (89. * m.frames as f64 / (spec.sample_rate as f64 * duration)).min(89.)
                        as u8,
                );
            }
        }
        let report = m.finish()?;
        unchanged()?;
        check()?;
        if self.0.len() == 16 {
            self.0.pop_back();
        }
        self.0.push_front((key, report.clone()));
        Ok((report, false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tone(amplitude: f32, seconds: usize, ratio: f32) -> Vec<f32> {
        (0..48_000 * seconds)
            .flat_map(|i| {
                let s = amplitude * (std::f32::consts::TAU * (i % 48) as f32 / 48.).sin();
                [s, ratio * s]
            })
            .collect()
    }
    #[test]
    fn reference_sine_and_stereo() {
        let mut m = Meter::new(48000, 2).unwrap();
        m.add(&tone(0.1, 3, -1.)).unwrap();
        let r = m.finish().unwrap();
        assert!((r.lufs.unwrap() + 20.).abs() < 0.15, "{:?}", r.lufs);
        assert!((r.rms.unwrap() + 23.0103).abs() < 0.001);
        assert!((r.peak.unwrap() + 20.).abs() < 0.001);
        assert!((r.true_peak.unwrap() + 20.).abs() < 0.15);
        assert!((r.crest.unwrap() - 3.0103).abs() < 0.001);
        assert_eq!(r.balance, Some(0.));
        assert!((r.correlation.unwrap() + 1.).abs() < 1e-6);
        assert!(r.band_power[1].unwrap() > 99.);
        let peak = r
            .map
            .chunks_exact(r.edges.len() - 1)
            .nth(6)
            .unwrap()
            .iter()
            .enumerate()
            .max_by_key(|&(_, v)| v)
            .unwrap()
            .0;
        assert!(r.edges[peak] < 1000. && r.edges[peak + 1] > 1000.);
        let mut m = Meter::new(48000, 2).unwrap();
        m.add(&tone(0.5, 1, 0.5)).unwrap();
        let r = m.finish().unwrap();
        assert!((r.balance.unwrap() + 6.0206).abs() < 0.001);
        assert_eq!(r.correlation, Some(1.));
    }
    #[test]
    fn silence_short_mono_rail_and_inter_sample() {
        let mut m = Meter::new(32000, 1).unwrap();
        m.add(&[0.; 48000]).unwrap();
        let r = m.finish().unwrap();
        assert!(r.peak.is_none() && r.rms.is_none() && r.lufs.is_none() && r.range.is_none());
        assert!(r.correlation.is_none() && r.balance.is_none());
        assert!(r.map.iter().all(|v| *v == -1200));
        assert_eq!(r.edges.last(), Some(&16000.));
        let mut m = Meter::new(48000, 1).unwrap();
        m.add(&[1., -1., 1.01, 0.]).unwrap();
        let r = m.finish().unwrap();
        assert_eq!((r.near_rail, r.over), (3, 1));
        assert!(r.lufs.is_none());
        let mut m = Meter::new(48000, 1).unwrap();
        m.add(&[0.8, 0.8, -0.8, -0.8].repeat(12000)).unwrap();
        let r = m.finish().unwrap();
        assert!(r.true_peak.unwrap() > 0.5 && r.peak.unwrap() < -1.9);
    }
    #[test]
    fn loudness_steps_and_bounded_spectrogram() {
        let mut m = Meter::new(48000, 2).unwrap();
        for a in [0.1, 0.01] {
            m.add(&tone(a, 15, 1.)).unwrap();
        }
        let r = m.finish().unwrap();
        assert!((r.range.unwrap() - 20.).abs() < 0.25, "{:?}", r.range);
        assert!(r.map.len() <= ROWS * MAX_COLUMNS);
        assert!(r.column_seconds > HOP as f64 / 48000.);
    }
}
