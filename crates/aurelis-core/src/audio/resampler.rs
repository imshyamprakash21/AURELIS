use std::error::Error;

use rubato::{Fft, FixedSync, Indexing, Resampler, audioadapter_buffers::direct::InterleavedSlice};

use super::types::{AudioSpec, PcmBuffer};

/// High-quality sample-rate converter for AURELIS.
///
/// The decoder preserves the source sample rate. This component converts
/// decoded PCM to the sample rate required by the output device.
///
/// Common source rates supported:
/// - 44,100 Hz
/// - 48,000 Hz
/// - 88,200 Hz
/// - 96,000 Hz
/// - 192,000 Hz
///
/// The underlying resampler is configured with `FixedSync::Input`, so
/// normal processing requires exactly `input_frames_next()` frames.
/// The final chunk of a stream is usually shorter and must therefore
/// be passed through `process_final()`.
pub struct AudioResampler {
    input_spec: AudioSpec,
    output_spec: AudioSpec,
    resampler: Fft<f32>,
}

impl AudioResampler {
    /// Create a new sample-rate converter.
    ///
    /// Channel conversion is intentionally not performed here.
    /// Input and output must have the same number of channels.
    pub fn new(input_spec: AudioSpec, output_spec: AudioSpec) -> Result<Self, Box<dyn Error>> {
        if input_spec.sample_rate == 0 || output_spec.sample_rate == 0 {
            return Err("Sample rate must be greater than zero".into());
        }

        if input_spec.channels == 0 || output_spec.channels == 0 {
            return Err("Channel count must be greater than zero".into());
        }

        if input_spec.channels != output_spec.channels {
            return Err(format!(
                "Channel conversion is not supported: {} -> {}",
                input_spec.channels, output_spec.channels
            )
            .into());
        }

        if input_spec.sample_rate == output_spec.sample_rate {
            return Err("Resampler is unnecessary when sample rates are identical".into());
        }

        let resampler = Fft::<f32>::new(
            input_spec.sample_rate as usize,
            output_spec.sample_rate as usize,
            4096,
            input_spec.channels,
            FixedSync::Input,
        )?;

        Ok(Self {
            input_spec,
            output_spec,
            resampler,
        })
    }

    /// Return the input specification.
    pub const fn input_spec(&self) -> AudioSpec {
        self.input_spec
    }

    /// Return the output specification.
    pub const fn output_spec(&self) -> AudioSpec {
        self.output_spec
    }

    /// Return the exact number of input frames required by a normal
    /// `process()` call.
    pub fn input_frames_next(&self) -> usize {
        self.resampler.input_frames_next()
    }

    /// Resample one full-size PCM buffer.
    ///
    /// The input must contain exactly `input_frames_next()` frames.
    pub fn process(&mut self, input: &PcmBuffer) -> Result<PcmBuffer, Box<dyn Error>> {
        if input.spec != self.input_spec {
            return Err("Input PCM specification does not match resampler".into());
        }

        if input.samples.is_empty() {
            return Ok(PcmBuffer::new(self.output_spec, Vec::new()));
        }

        let channels = self.input_spec.channels;

        self.validate_alignment(input, channels)?;

        let input_frames = input.frame_count();
        let expected_frames = self.input_frames_next();

        if input_frames != expected_frames {
            return Err(format!(
                "Resampler requires exactly {expected_frames} input frames, \
                 received {input_frames}. Use process_final() for the final \
                 partial chunk."
            )
            .into());
        }

        self.run(&input.samples, None)
    }

    /// Resample the final, possibly short, chunk of a stream.
    ///
    /// Rubato is configured for fixed 4096-frame input blocks. Therefore
    /// the adapter receives a zero-padded 4096-frame block while
    /// `partial_len` tells Rubato how many frames contain real audio.
    pub fn process_final(&mut self, input: &PcmBuffer) -> Result<PcmBuffer, Box<dyn Error>> {
        if input.spec != self.input_spec {
            return Err("Input PCM specification does not match resampler".into());
        }

        let channels = self.input_spec.channels;
        let expected_frames = self.input_frames_next();

        self.validate_alignment(input, channels)?;

        let input_frames = input.frame_count();

        if input_frames > expected_frames {
            return Err(format!(
                "process_final received {input_frames} frames, but the \
                 final chunk must not exceed {expected_frames} frames"
            )
            .into());
        }

        self.run(&input.samples, Some(input_frames))
    }

    /// Drain the resampler's internal filter state.
    ///
    /// This should be called once after `process_final()`.
    pub fn flush(&mut self) -> Result<PcmBuffer, Box<dyn Error>> {
        self.run(&[], Some(0))
    }

    /// Reset the internal resampler state.
    pub fn reset(&mut self) {
        self.resampler.reset();
    }

    /// Shared implementation for normal, final, and flush processing.
    fn run(
        &mut self,
        input: &[f32],
        partial_len: Option<usize>,
    ) -> Result<PcmBuffer, Box<dyn Error>> {
        let channels = self.input_spec.channels;
        let expected_frames = self.input_frames_next();

        // FixedSync::Input requires a full adapter even for the tail. Borrow
        // normal decoder blocks directly and pad only short blocks and flushes.
        let mut padded;
        let samples = if input.len() < expected_frames * channels {
            padded = Vec::with_capacity(expected_frames * channels);
            padded.extend_from_slice(input);
            padded.resize(expected_frames * channels, 0.0);
            padded.as_slice()
        } else {
            input
        };
        let input_adapter = InterleavedSlice::new(samples, channels, expected_frames)?;
        let output_frames = self.resampler.output_frames_next();
        let mut output = vec![0.0; output_frames * channels];
        let mut output_adapter = InterleavedSlice::new_mut(&mut output, channels, output_frames)?;

        let indexing = partial_len.map(|len| Indexing::new().partial_len(len));

        let (_, output_frames_produced) = self.resampler.process_into_buffer(
            &input_adapter,
            &mut output_adapter,
            indexing.as_ref(),
        )?;

        output.truncate(output_frames_produced * channels);
        Ok(PcmBuffer::new(self.output_spec, output))
    }

    fn validate_alignment(&self, input: &PcmBuffer, channels: usize) -> Result<(), Box<dyn Error>> {
        if !input.samples.len().is_multiple_of(channels) {
            return Err("PCM sample count is not aligned to channel count".into());
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::types::AudioSpec;

    fn test_buffer(spec: AudioSpec, frames: usize) -> PcmBuffer {
        let samples = vec![0.0f32; frames * spec.channels];

        PcmBuffer::new(spec, samples)
    }

    #[test]
    fn interleaved_resampling_keeps_audio_on_its_original_channel() {
        let input = AudioSpec::new(44_100, 2);
        let output = AudioSpec::new(48_000, 2);
        let mut resampler = AudioResampler::new(input, output).unwrap();
        let mut block = test_buffer(input, resampler.input_frames_next());
        for frame in block.samples.as_chunks_mut::<2>().0 {
            frame[1] = 0.5;
        }
        let mut heard_right = false;
        for pcm in [
            resampler.process(&block).unwrap(),
            resampler.flush().unwrap(),
        ] {
            let (frames, remainder) = pcm.samples.as_chunks::<2>();
            assert!(remainder.is_empty());
            for &[left, right] in frames {
                assert_eq!(left, 0.0);
                heard_right |= right.abs() > 0.1;
            }
        }
        assert!(heard_right);
    }

    #[test]
    fn resampler_accepts_44100_to_48000() {
        let input = AudioSpec::new(44_100, 2);
        let output = AudioSpec::new(48_000, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        let buffer = test_buffer(input, resampler.input_frames_next());

        let result = resampler.process(&buffer).unwrap();

        assert_eq!(result.spec, output);
        assert!(!result.samples.is_empty());
    }

    #[test]
    fn resampler_accepts_88200_to_48000() {
        let input = AudioSpec::new(88_200, 2);
        let output = AudioSpec::new(48_000, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        let buffer = test_buffer(input, resampler.input_frames_next());

        let result = resampler.process(&buffer).unwrap();

        assert_eq!(result.spec, output);
        assert!(!result.samples.is_empty());
    }

    #[test]
    fn resampler_accepts_96000_to_48000() {
        let input = AudioSpec::new(96_000, 2);
        let output = AudioSpec::new(48_000, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        let buffer = test_buffer(input, resampler.input_frames_next());

        let result = resampler.process(&buffer).unwrap();

        assert_eq!(result.spec, output);
        assert!(!result.samples.is_empty());
    }

    #[test]
    fn resampler_accepts_192000_to_48000() {
        let input = AudioSpec::new(192_000, 2);
        let output = AudioSpec::new(48_000, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        let buffer = test_buffer(input, resampler.input_frames_next());

        let result = resampler.process(&buffer).unwrap();

        assert_eq!(result.spec, output);
        assert!(!result.samples.is_empty());
    }

    #[test]
    fn resampler_rejects_channel_conversion() {
        let input = AudioSpec::new(96_000, 2);
        let output = AudioSpec::new(48_000, 1);

        assert!(AudioResampler::new(input, output).is_err());
    }

    #[test]
    fn resampler_rejects_identical_sample_rate() {
        let input = AudioSpec::new(48_000, 2);
        let output = AudioSpec::new(48_000, 2);

        assert!(AudioResampler::new(input, output).is_err());
    }

    #[test]
    fn resampler_rejects_mismatched_input_spec() {
        let input = AudioSpec::new(96_000, 2);
        let output = AudioSpec::new(48_000, 2);
        let wrong = AudioSpec::new(44_100, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        let buffer = test_buffer(wrong, resampler.input_frames_next());

        assert!(resampler.process(&buffer).is_err());
    }

    #[test]
    fn process_final_handles_short_trailing_chunk() {
        let input = AudioSpec::new(96_000, 2);
        let output = AudioSpec::new(48_000, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        let full = test_buffer(input, resampler.input_frames_next());

        for _ in 0..3 {
            resampler.process(&full).unwrap();
        }

        let tail = test_buffer(input, 47);

        let result = resampler.process_final(&tail);

        assert!(
            result.is_ok(),
            "process_final should accept a short final chunk, got {:?}",
            result.err()
        );

        let result = result.unwrap();

        assert_eq!(result.spec, output);
    }

    #[test]
    fn process_final_rejects_oversized_chunk() {
        let input = AudioSpec::new(96_000, 2);
        let output = AudioSpec::new(48_000, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        let too_big = test_buffer(input, resampler.input_frames_next() + 1);

        assert!(resampler.process_final(&too_big).is_err());
    }

    #[test]
    fn flush_drains_without_error_after_final_chunk() {
        let input = AudioSpec::new(96_000, 2);
        let output = AudioSpec::new(48_000, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        let tail = test_buffer(input, 47);

        resampler.process_final(&tail).unwrap();

        let flushed = resampler.flush();

        assert!(
            flushed.is_ok(),
            "flush should never error, got {:?}",
            flushed.err()
        );

        assert_eq!(flushed.unwrap().spec, output);
    }

    #[test]
    fn flush_is_safe_with_no_prior_processing() {
        let input = AudioSpec::new(96_000, 2);
        let output = AudioSpec::new(48_000, 2);

        let mut resampler = AudioResampler::new(input, output).unwrap();

        assert!(resampler.flush().is_ok());
    }
}
