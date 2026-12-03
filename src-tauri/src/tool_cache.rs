use rustix::{
    fs::{self, AtFlags, FileType, Mode, OFlags},
    io::Errno,
};
use serde::Serialize;
use std::{os::fd::AsFd, path::PathBuf, sync::Mutex};

const TOOLS: &[(&str, &str, &[&str])] = &[
    (
        "pi",
        "Pi",
        &[
            "9router-discovery-cache.json",
            "9router-model-metadata.json",
        ],
    ),
    ("opencode", "OpenCode", &["models.json"]),
    ("9router", "9router", &[]),
    ("npm", "npm", &[]),
    ("pnpm", "pnpm", &[]),
    ("bun", "Bun", &[]),
    ("yarn", "yarn", &[]),
];
const DIR: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);

#[derive(Serialize)]
pub struct Entry {
    id: &'static str,
    name: &'static str,
    bytes: u64,
    files: u64,
    supported: bool,
    failed: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub entries: Vec<Entry>,
    pub total_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub freed_bytes: Option<u64>,
}

pub struct ToolCache {
    root: PathBuf,
    cleanup: Mutex<()>,
}
impl ToolCache {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            cleanup: Mutex::new(()),
        }
    }
    pub fn scan(&self) -> Report {
        self.collect(false)
    }
    pub fn clear(&self) -> Result<Report, String> {
        let _guard = self
            .cleanup
            .try_lock()
            .map_err(|_| "Cache cleanup is already running")?;
        let cleanup = self.collect(true);
        let mut remaining = self.collect(false);
        remaining.freed_bytes = cleanup.freed_bytes;
        for (entry, before) in remaining.entries.iter_mut().zip(cleanup.entries) {
            entry.failed |= before.failed;
        }
        Ok(remaining)
    }
    fn collect(&self, clear: bool) -> Report {
        let root = fs::open(&self.root, DIR, Mode::empty());
        let mut report = Report {
            entries: Vec::with_capacity(TOOLS.len()),
            total_bytes: 0,
            freed_bytes: clear.then_some(0),
        };
        for &(id, name, files) in TOOLS {
            let mut entry = Entry {
                id,
                name,
                bytes: 0,
                files: 0,
                supported: !files.is_empty(),
                failed: false,
            };
            if entry.supported {
                // Open fixed child directories relative to an already-open root, rather than following replaceable parents.
                let directory = root
                    .as_ref()
                    .map_err(|error| *error)
                    .and_then(|root| fs::openat(root, id, DIR, Mode::empty()));
                match directory {
                    Ok(directory) => {
                        for &filename in files {
                            match inspect(&directory, filename, clear) {
                                Ok(size) if size > 0 => {
                                    if let Some(freed) = &mut report.freed_bytes {
                                        *freed += size;
                                    } else {
                                        entry.files += 1;
                                        entry.bytes += size;
                                    }
                                }
                                Err(error) if error != Errno::NOENT => entry.failed = true,
                                _ => {}
                            }
                        }
                    }
                    // Missing entries and link/non-directory entries are never touched.
                    Err(error) if !matches!(error, Errno::NOENT | Errno::LOOP | Errno::NOTDIR) => {
                        entry.failed = true
                    }
                    _ => {}
                }
            }
            report.total_bytes += entry.bytes;
            report.entries.push(entry);
        }
        report
    }
}

fn inspect(directory: impl AsFd, file: &str, clear: bool) -> Result<u64, Errno> {
    let stat = fs::statat(&directory, file, AtFlags::SYMLINK_NOFOLLOW)?;
    if FileType::from_raw_mode(stat.st_mode) != FileType::RegularFile || stat.st_size <= 0 {
        return Ok(0);
    }
    if clear {
        // unlinkat removes this directory entry, never a symlink target, even if replaced after statat.
        fs::unlinkat(directory, file, AtFlags::empty())?;
    }
    Ok(stat.st_size as u64)
}
