use crate::protocol::Event;
use aurelis_app::{
    TrackSummary,
    laboratory::{Cache, Report},
};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU8, Ordering},
        mpsc::{self, Receiver, TryRecvError},
    },
    time::Instant,
};

type ResultRow = Result<(Report, bool), &'static str>;
struct Job {
    generation: u32,
    index: usize,
    stop: Arc<AtomicBool>,
    progress: Arc<AtomicU8>,
    result: Receiver<(Cache, ResultRow)>,
    last: u8,
    started: Instant,
}

#[derive(Default)]
pub struct Lab {
    cache: Cache,
    job: Option<Job>,
}
impl Lab {
    pub fn busy(&self) -> bool {
        self.job.is_some()
    }
    pub fn cancel(&self) {
        if let Some(j) = &self.job {
            j.stop.store(true, Ordering::Relaxed)
        }
    }
    pub fn start(
        &mut self,
        generation: u32,
        index: usize,
        track: &TrackSummary,
    ) -> Result<(), String> {
        if self.busy() {
            return Err("An analysis is already running.".into());
        }
        let mut cache = std::mem::take(&mut self.cache);
        let path = track.path.clone();
        let expected = track.duration.map(|d| d.as_secs_f64());
        let stop = Arc::new(AtomicBool::new(false));
        let progress = Arc::new(AtomicU8::new(0));
        let cancelled = stop.clone();
        let percent = progress.clone();
        let (tx, result) = mpsc::sync_channel(1);
        std::thread::Builder::new()
            .name("aurelis-lab".into())
            .spawn(move || {
                let answer = cache.analyse(&path, expected, &cancelled, |n| {
                    percent.store(n, Ordering::Relaxed)
                });
                let _ = tx.send((cache, answer));
            })
            .map_err(|_| "Could not start analysis.")?;
        self.job = Some(Job {
            generation,
            index,
            stop,
            progress,
            result,
            last: 255,
            started: Instant::now(),
        });
        Ok(())
    }

    pub fn poll(&mut self, generation: u32, current: Option<usize>) -> Option<Event> {
        let job = self.job.as_mut()?;
        let stale = job.generation != generation || current != Some(job.index);
        if stale {
            job.stop.store(true, Ordering::Relaxed);
        }
        let index = job.index;
        let progress = job.progress.load(Ordering::Relaxed);
        let elapsed = job.started.elapsed().as_millis() as u64;
        let answer = match job.result.try_recv() {
            Ok((cache, result)) => {
                self.cache = cache;
                result
            }
            Err(TryRecvError::Empty) => {
                if stale || job.last == progress {
                    return None;
                }
                job.last = progress;
                return Some(Event::Lab {
                    generation,
                    index,
                    progress,
                    elapsed,
                    cached: false,
                    report: None,
                    error: None,
                });
            }
            Err(TryRecvError::Disconnected) => Err("Analysis worker stopped."),
        };
        let cancelled = job.stop.load(Ordering::Relaxed);
        self.job = None;
        if stale {
            return None;
        }
        let (report, cached, error) = match answer {
            _ if cancelled => (None, false, Some("Cancelled")),
            Ok((report, cached)) => (Some(Box::new(report)), cached, None),
            Err(e) => (None, false, Some(e)),
        };
        Some(Event::Lab {
            generation,
            index,
            progress: 100,
            elapsed,
            cached,
            report,
            error,
        })
    }
}

impl Drop for Lab {
    fn drop(&mut self) {
        self.cancel()
    }
}
