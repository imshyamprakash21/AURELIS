//! Offline mono/stereo true peak. Match ebur128 0.1.11 precision-true-peak's
//! Hann-windowed sinc and rounding order. Evaluate adjacent interleaved
//! samples together so portable Windows builds can use hardware fused MACs.
//! Keep ebur128 itself as the fallback and reference for differential tests.
use std::f64::consts::PI;

pub(super) struct Peak {
    channels: usize,
    weights: Vec<Vec<f32>>,
    buffer: Vec<f32>,
    pub(super) maximum: f32,
}

impl Peak {
    pub(super) fn new(rate: u32, channels: usize) -> Option<Self> {
        #[cfg(target_arch = "x86_64")]
        let accelerated = std::is_x86_feature_detected!("fma");
        #[cfg(not(target_arch = "x86_64"))]
        let accelerated = false;
        if !accelerated || rate >= 192000 {
            return None;
        }
        let phases = if rate < 96000 { 4 } else { 2 };
        let weights = (0..phases)
            .map(|p| {
                (p..48)
                    .step_by(phases)
                    .map(|i| {
                        let angle = (i as f64 - 24.) * PI / phases as f64;
                        let hann = (1. - (2. * PI * i as f64 / 48.).cos()) * 0.5;
                        if i == 24 {
                            1.
                        } else {
                            (hann * angle.sin() / angle) as f32
                        }
                    })
                    .collect()
            })
            .collect();
        Some(Self {
            channels,
            weights,
            maximum: 0.,
            buffer: vec![0.; (48 / phases - 1) * channels],
        })
    }

    pub(super) fn push(&mut self, pcm: &[f32]) {
        const WIDTH: usize = 16;
        let history = self.buffer.len();
        self.buffer.extend_from_slice(pcm);
        let end = self.buffer.len();
        self.buffer.resize(end + WIDTH - 1, 0.);
        #[cfg_attr(target_arch = "x86_64", target_feature(enable = "fma"))]
        fn scan(meter: &Peak, start: usize, end: usize) -> f32 {
            let mut maximum = [0f32; WIDTH];
            for base in (start..end).step_by(WIDTH) {
                for phase in &meter.weights {
                    let mut sums = [0f32; WIDTH];
                    for (lag, &weight) in phase.iter().enumerate() {
                        let offset = base - lag * meter.channels;
                        let block = &meter.buffer[offset..offset + WIDTH];
                        for j in 0..WIDTH {
                            sums[j] = block[j].mul_add(weight, sums[j]);
                        }
                    }
                    for j in 0..WIDTH.min(end - base) {
                        maximum[j] = maximum[j].max(sums[j].abs());
                    }
                }
            }
            maximum.into_iter().fold(0., f32::max)
        }
        // SAFETY: only new() constructs Peak, after runtime FMA detection.
        #[cfg(target_arch = "x86_64")]
        let peak = unsafe { scan(self, history, end) };
        #[cfg(not(target_arch = "x86_64"))]
        let peak = scan(self, history, end);
        self.maximum = self.maximum.max(peak);
        self.buffer.copy_within(pcm.len()..end, 0);
        self.buffer.truncate(history);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ebur128::{EbuR128, Mode};

    #[test]
    fn matches_reference_across_boundaries_and_filter_tail() {
        for rate in [8000, 44100, 48000, 88200, 96000, 176400, 192000] {
            for channels in [1, 2] {
                let Some(mut fast) = Peak::new(rate, channels) else {
                    continue;
                };
                let mut reference = EbuR128::new(channels as u32, rate, Mode::TRUE_PEAK).unwrap();
                let mut sample = 0f32;
                for n in [1, 13, 24, 7, 1029, 4096, 27, 32] {
                    let pcm: Vec<_> = (0..n * channels)
                        .map(|i| {
                            if n == 1 || n == 32 {
                                0.
                            } else {
                                ((i as f32 + 0.33) * 1.32).sin() * (n as f32).sqrt()
                            }
                        })
                        .collect();
                    reference.add_frames_f32(&pcm).unwrap();
                    fast.push(&pcm);
                    let expected = (0..channels)
                        .map(|i| reference.true_peak(i as u32).unwrap())
                        .fold(0., f64::max);
                    // Both the reference and Meter::finish include the direct
                    // sample peak, even before the FIR delay has elapsed.
                    sample = pcm.iter().map(|x| x.abs()).fold(sample, f32::max);
                    assert_eq!(
                        fast.maximum.max(sample) as f64,
                        expected,
                        "{rate}/{channels} at {n}"
                    );
                }
            }
        }
    }
}
