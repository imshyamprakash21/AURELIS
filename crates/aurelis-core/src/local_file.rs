//! Bounded local reads and same-directory replacement of app-managed files.
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
    sync::atomic::{AtomicU64, Ordering},
};

fn parent(path: &Path) -> io::Result<&Path> {
    match path.parent() {
        Some(dir) if dir.as_os_str().is_empty() => Ok(Path::new(".")),
        Some(dir) => Ok(dir),
        None => Err(io::ErrorKind::InvalidInput.into()),
    }
}

// Do not follow a pre-existing link in place of the cache directory or file.
// These path checks do not lock out concurrent filesystem changes.
fn check_location(path: &Path) -> io::Result<()> {
    if !fs::symlink_metadata(parent(path)?)?.is_dir() {
        return Err(io::Error::other("expected a regular storage directory"));
    }
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => Ok(()),
        Ok(_) => Err(io::Error::other("expected a regular file")),
        Err(error) => Err(error),
    }
}

pub(crate) fn read_limited(path: &Path, limit: u64, message: &str) -> io::Result<Vec<u8>> {
    check_location(path)?;
    let file = File::open(path)?;
    let too_large = || io::Error::new(io::ErrorKind::InvalidData, message.to_owned());
    let size = file.metadata()?.len();
    if size > limit {
        return Err(too_large());
    }
    let mut bytes = Vec::with_capacity(size.min(1024 * 1024) as usize);
    file.take(limit.saturating_add(1)).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(too_large());
    }
    Ok(bytes)
}

pub(crate) fn save_atomically(path: &Path, contents: &[u8]) -> io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let directory = parent(path)?;
    fs::create_dir_all(directory)?;
    match check_location(path) {
        Ok(()) => (),
        Err(error) if error.kind() == io::ErrorKind::NotFound => (),
        Err(error) => return Err(error),
    }
    for _ in 0..64 {
        let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
        let temp = directory.join(format!(".aurelis-{}-{sequence}.tmp", std::process::id()));
        let mut options = File::options();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = match options.open(&temp) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        };
        let result = file.write_all(contents).and_then(|()| file.sync_all());
        drop(file);
        let result = result.and_then(|()| fs::rename(&temp, path));
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        return result;
    }
    Err(io::ErrorKind::AlreadyExists.into())
}
