use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};

/// Lock-free single-producer/single-consumer ring buffer.
///
/// This is designed for AURELIS's audio thread:
///
/// Decoder Thread  -> push()
/// Audio Callback  -> pop()
///
/// No mutexes are used.
pub struct AudioRingBuffer {
    // Relaxed sample accesses preserve the bits of each f32. The index
    // acquire/release pairs publish a complete batch to the other thread.
    buffer: Box<[AtomicU32]>,
    capacity: usize,
    write: AtomicUsize,
    read: AtomicUsize,
}

impl AudioRingBuffer {
    /// Create a new ring buffer.
    pub fn new(capacity: usize) -> Self {
        assert!(capacity > 1, "capacity must be greater than 1");

        Self {
            buffer: (0..capacity)
                .map(|_| AtomicU32::new(0))
                .collect::<Vec<_>>()
                .into_boxed_slice(),
            capacity,
            write: AtomicUsize::new(0),
            read: AtomicUsize::new(0),
        }
    }

    /// Maximum number of samples.
    pub fn capacity(&self) -> usize {
        self.capacity
    }

    /// Number of samples currently stored.
    pub fn len(&self) -> usize {
        let w = self.write.load(Ordering::Acquire);
        let r = self.read.load(Ordering::Acquire);

        if w >= r { w - r } else { self.capacity - r + w }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn is_full(&self) -> bool {
        self.len() == self.capacity - 1
    }

    /// Push samples into the buffer.
    ///
    /// Returns the number of samples successfully written.
    pub fn push(&self, input: &[f32]) -> usize {
        self.push_samples(input.iter().copied())
    }

    /// Copy complete left/right pairs for the metering worker. Duplicate
    /// mono. Additional output channels remain untouched in the audio path.
    pub(crate) fn push_stereo(&self, input: &[f32], channels: usize) -> usize {
        if channels == 0 {
            return 0;
        }
        let frames = (input.len() / channels).min(self.available_space() / 2);
        if channels == 2 {
            return self.push(&input[..frames * 2]) / 2;
        }
        self.push_samples(
            (0..frames * 2).map(|i| input[i / 2 * channels + (i % 2).min(channels - 1)]),
        ) / 2
    }

    // A batch spans at most two contiguous slices, even across a wrap.
    fn slots(&self, start: usize, count: usize) -> impl Iterator<Item = &AtomicU32> {
        let first = count.min(self.capacity - start);
        self.buffer[start..start + first]
            .iter()
            .chain(&self.buffer[..count - first])
    }

    fn push_samples(&self, samples: impl ExactSizeIterator<Item = f32>) -> usize {
        let write = self.write.load(Ordering::Relaxed);
        let read = self.read.load(Ordering::Acquire);
        let available = if write >= read {
            self.capacity - write + read - 1
        } else {
            read - write - 1
        };
        let count = samples.len().min(available);
        if count == 0 {
            return 0;
        }

        for (slot, sample) in self.slots(write, count).zip(samples) {
            slot.store(sample.to_bits(), Ordering::Relaxed);
        }
        self.write
            .store((write + count) % self.capacity, Ordering::Release);
        count
    }

    /// Pop samples from the buffer.
    ///
    /// Returns the number of samples read.
    pub fn pop(&self, output: &mut [f32]) -> usize {
        let read = self.read.load(Ordering::Relaxed);
        let write = self.write.load(Ordering::Acquire);
        let available = if write >= read {
            write - read
        } else {
            self.capacity - read + write
        };
        let count = output.len().min(available);
        if count == 0 {
            return 0;
        }

        for (slot, sample) in self.slots(read, count).zip(output) {
            *sample = f32::from_bits(slot.load(Ordering::Relaxed));
        }
        self.read
            .store((read + count) % self.capacity, Ordering::Release);
        count
    }

    /// Remove everything. Only call while the consumer is stopped.
    pub fn clear(&self) {
        let w = self.write.load(Ordering::Acquire);
        self.read.store(w, Ordering::Release);
    }

    /// Remaining free space.
    pub fn available_space(&self) -> usize {
        self.capacity - 1 - self.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_buffer_is_empty() {
        let rb = AudioRingBuffer::new(8);

        assert!(rb.is_empty());
        assert_eq!(rb.len(), 0);
        assert_eq!(rb.available_space(), 7);
    }

    #[test]
    fn push_and_pop_preserves_order() {
        let rb = AudioRingBuffer::new(8);

        let input = [1.0, 2.0, 3.0, 4.0];

        assert_eq!(rb.push(&input), 4);

        let mut out = [0.0; 4];

        assert_eq!(rb.pop(&mut out), 4);

        assert_eq!(input, out);
    }

    #[test]
    fn stereo_tap_preserves_pairs_across_channel_formats() {
        let rb = AudioRingBuffer::new(7);
        assert_eq!(rb.push_stereo(&[0.1, 0.2], 1), 2);
        assert_eq!(rb.push_stereo(&[0.3, 0.4, 0.5], 3), 1);
        let mut out = [0.; 6];
        assert_eq!(rb.pop(&mut out), 6);
        assert_eq!(out, [0.1, 0.1, 0.2, 0.2, 0.3, 0.4]);
    }

    #[test]
    fn analysis_overflow_does_not_split_pairs() {
        let rb = AudioRingBuffer::new(4);
        assert_eq!(rb.push_stereo(&[1.; 6], 2), 1);
        assert_eq!(rb.len(), 2);
    }

    #[test]
    fn wraparound_works() {
        let rb = AudioRingBuffer::new(8);

        let first = [1.0, 2.0, 3.0, 4.0];
        rb.push(&first);

        let mut temp = [0.0; 2];
        rb.pop(&mut temp);

        let second = [5.0, 6.0, 7.0];
        rb.push(&second);

        let mut out = [0.0; 5];
        rb.pop(&mut out);

        assert_eq!(out, [3.0, 4.0, 5.0, 6.0, 7.0]);
    }

    #[test]
    fn partial_batches_wrap_and_leave_unread_output_untouched() {
        let rb = AudioRingBuffer::new(5);
        assert_eq!(rb.push(&[1.0, 2.0, 3.0, 4.0, 5.0]), 4);
        assert_eq!(rb.pop(&mut [0.0; 3]), 3);
        assert_eq!(rb.push(&[5.0, 6.0, 7.0, 8.0]), 3);
        let mut out = [-1.0; 5];
        assert_eq!(rb.pop(&mut out), 4);
        assert_eq!(out, [4.0, 5.0, 6.0, 7.0, -1.0]);
        assert_eq!(rb.push(&[]), 0);
        assert_eq!(rb.pop(&mut out), 0);
        assert!(rb.is_empty());
    }

    #[test]
    fn clear_empties_buffer() {
        let rb = AudioRingBuffer::new(8);

        rb.push(&[1.0, 2.0, 3.0]);

        rb.clear();

        assert!(rb.is_empty());
        assert_eq!(rb.len(), 0);
    }

    #[test]
    fn full_buffer_rejects_extra_samples() {
        let rb = AudioRingBuffer::new(4);

        assert_eq!(rb.push(&[1.0, 2.0, 3.0]), 3);
        assert!(rb.is_full());

        assert_eq!(rb.push(&[4.0]), 0);
    }

    #[test]
    fn order_is_preserved_when_producer_and_consumer_run_concurrently() {
        use std::sync::Arc;

        const TOTAL: usize = 200_000;

        let rb = Arc::new(AudioRingBuffer::new(64));

        let producer_rb = Arc::clone(&rb);
        let producer = std::thread::spawn(move || {
            let mut next = 0usize;
            let mut chunk = [0.0f32; 37];

            while next < TOTAL {
                let n = chunk.len().min(TOTAL - next);

                for (i, slot) in chunk[..n].iter_mut().enumerate() {
                    *slot = (next + i) as f32;
                }

                let mut offset = 0;
                while offset < n {
                    let written = producer_rb.push(&chunk[offset..n]);

                    if written == 0 {
                        std::thread::yield_now();
                    }

                    offset += written;
                }

                next += n;
            }
        });

        let consumer_rb = Arc::clone(&rb);
        let consumer = std::thread::spawn(move || {
            let mut expected = 0usize;
            let mut out = [0.0f32; 53];

            while expected < TOTAL {
                let read = consumer_rb.pop(&mut out);

                if read == 0 {
                    std::thread::yield_now();
                    continue;
                }

                for &value in &out[..read] {
                    assert_eq!(value, expected as f32, "sample out of order");
                    expected += 1;
                }
            }
        });

        producer.join().unwrap();
        consumer.join().unwrap();
    }
}
