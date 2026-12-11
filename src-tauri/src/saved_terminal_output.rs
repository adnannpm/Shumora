//! Local, bounded terminal text. Saved output is never fed to a PTY or VT parser.
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    collections::{BTreeMap, VecDeque},
    fs::{self, DirBuilder, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};
use uuid::Uuid;

const DEFAULT_LIMIT_KIB: u32 = 64;
const MAX_SESSIONS: usize = 32;
const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
const VERSION: u8 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OutputSettings {
    pub enabled: bool,
    pub limit_kib: u32,
}
impl Default for OutputSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            limit_kib: DEFAULT_LIMIT_KIB,
        }
    }
}
impl OutputSettings {
    fn valid(self) -> bool {
        matches!(self.limit_kib, 32 | 64 | 128)
    }
    pub(crate) fn bytes(self) -> usize {
        if self.enabled {
            self.limit_kib as usize * 1024
        } else {
            0
        }
    }
}

#[derive(Default)]
enum Sequence {
    #[default]
    Plain,
    Esc,
    Intermediate,
    Csi,
    Osc,
    String,
    StringEsc,
}

#[derive(Default)]
pub(crate) struct PlainOutput {
    text: VecDeque<char>,
    bytes: usize,
    sequence: Sequence,
}

impl PlainOutput {
    pub(crate) fn record(&mut self, data: &str, limit: usize) {
        use Sequence::*;
        for c in data.chars() {
            self.sequence = match (&self.sequence, c) {
                (Osc, '\x07') | (StringEsc, '\\') | (_, '\x18' | '\x1a' | '\u{009c}') => Plain,
                (Osc | String, '\x1b') => StringEsc,
                (Osc, _) => Osc,
                (String | StringEsc, _) => String,
                (_, '\x1b') => Esc,
                (_, '\u{0090}' | '\u{0098}' | '\u{009e}' | '\u{009f}')
                | (Esc, 'P' | 'X' | '^' | '_') => String,
                (_, '\u{009d}') | (Esc, ']') => Osc,
                (_, '\u{009b}') | (Esc, '[') => Csi,
                (Esc | Intermediate, ' '..='/') => Intermediate,
                (Esc | Intermediate, '0'..='~') | (Csi, '@'..='~') => Plain,
                (Plain, _) => {
                    if limit > 0 && (!c.is_control() || matches!(c, '\n' | '\t')) {
                        self.text.push_back(c);
                        self.bytes += c.len_utf8();
                    }
                    Plain
                }
                (Esc, _) => Esc,
                (Intermediate, _) => Intermediate,
                (Csi, _) => Csi,
            };
        }
        self.resize(limit);
    }
    pub(crate) fn resize(&mut self, limit: usize) {
        while self.bytes > limit {
            self.bytes -= self
                .text
                .pop_front()
                .expect("buffer size is nonzero")
                .len_utf8();
        }
    }
    pub(crate) fn text(&self) -> String {
        self.text.iter().collect()
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Archive {
    version: u8,
    output: BTreeMap<String, String>,
}

pub(crate) struct OutputArchive {
    directory: PathBuf,
    settings: OutputSettings,
    /// A fixed view of the preceding runtime, never modified by fresh PTY reads.
    previous: BTreeMap<String, String>,
    last_written: BTreeMap<String, String>,
}

impl OutputArchive {
    pub(crate) fn open(profile: &Path) -> Self {
        let directory = profile.with_file_name("saved-terminal-output");
        let settings = read_private(&directory, "settings.json", 4096)
            .filter(|settings: &OutputSettings| settings.valid())
            .unwrap_or_default();
        let previous = if settings.enabled {
            read_private(&directory, "output.json", MAX_FILE_BYTES)
                .filter(|archive: &Archive| {
                    archive.version == VERSION && archive.output.len() <= MAX_SESSIONS
                })
                .map(|archive| {
                    archive
                        .output
                        .into_iter()
                        .filter(|(id, data)| {
                            !id.is_empty()
                                && id.len() <= 128
                                && !data.is_empty()
                                && data.len() <= settings.bytes()
                                && data
                                    .chars()
                                    .all(|c| !c.is_control() || matches!(c, '\n' | '\t'))
                        })
                        .collect()
                })
                .unwrap_or_default()
        } else {
            BTreeMap::new()
        };
        Self {
            directory,
            settings,
            last_written: previous.clone(),
            previous,
        }
    }
    pub(crate) fn settings(&self) -> OutputSettings {
        self.settings
    }
    pub(crate) fn configure(&mut self, settings: OutputSettings) -> Result<(), String> {
        if !settings.valid() {
            return Err("Invalid terminal history size limit".into());
        }
        write_private(&self.directory, "settings.json", &settings).map_err(|e| e.to_string())?;
        self.settings = settings;
        if !settings.enabled {
            self.clear()?;
        } else {
            for text in self.previous.values_mut() {
                truncate(text, settings.bytes());
            }
        }
        Ok(())
    }
    pub(crate) fn clear(&mut self) -> Result<(), String> {
        self.previous.clear();
        self.last_written.clear();
        remove_private(&self.directory, "output.json").map_err(|e| e.to_string())
    }
    pub(crate) fn forget(&mut self, id: &str) {
        self.previous.remove(id);
    }
    pub(crate) fn previous(&self, id: &str) -> Option<&str> {
        self.settings
            .enabled
            .then(|| self.previous.get(id))
            .flatten()
            .map(String::as_str)
    }
    pub(crate) fn checkpoint(&mut self, sessions: BTreeMap<String, String>) -> Result<(), String> {
        if !self.settings.enabled {
            return Ok(());
        }
        let mut output = BTreeMap::new();
        for (id, mut text) in sessions {
            if id.is_empty() || id.len() > 128 {
                continue;
            }
            if text.is_empty() {
                if let Some(previous) = self.previous.get(&id) {
                    text.clone_from(previous);
                }
            }
            truncate(&mut text, self.settings.bytes());
            if !text.is_empty() {
                output.insert(id, text);
            }
        }
        if output.is_empty() {
            if !self.last_written.is_empty() {
                remove_private(&self.directory, "output.json").map_err(|e| e.to_string())?;
            }
        } else if output != self.last_written {
            let archive = Archive {
                version: VERSION,
                output: output.clone(),
            };
            write_private(&self.directory, "output.json", &archive).map_err(|e| e.to_string())?;
        }
        self.last_written = output;
        Ok(())
    }
}

fn truncate(text: &mut String, max: usize) {
    let mut start = text.len().saturating_sub(max);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    text.drain(..start);
}

fn private_directory(path: &Path, create: bool) -> io::Result<()> {
    if create {
        match DirBuilder::new().mode(0o700).create(path) {
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
            _ => {}
        }
    }
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir()
        || meta.uid() != rustix::process::geteuid().as_raw()
        || meta.mode() & 0o077 != 0
    {
        return Err(io::Error::other(
            "Terminal history directory is not private",
        ));
    }
    Ok(())
}

fn read_private<T: DeserializeOwned>(directory: &Path, name: &str, limit: u64) -> Option<T> {
    private_directory(directory, false).ok()?;
    let file = OpenOptions::new()
        .read(true)
        .custom_flags((rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32)
        .open(directory.join(name))
        .ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file()
        || meta.uid() != rustix::process::geteuid().as_raw()
        || meta.mode() & 0o077 != 0
        || meta.len() > limit
    {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= limit)
        .then(|| serde_json::from_slice(&bytes).ok())
        .flatten()
}

fn write_private(directory: &Path, name: &str, value: &impl Serialize) -> io::Result<()> {
    private_directory(directory, true)?;
    let temp = directory.join(format!(".{}.tmp", Uuid::new_v4()));
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&temp)?;
        serde_json::to_writer(&mut file, value)?;
        file.write_all(b"\n")?;
        file.sync_all()?;
        fs::rename(&temp, directory.join(name))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn remove_private(directory: &Path, name: &str) -> io::Result<()> {
    let result =
        private_directory(directory, false).and_then(|()| fs::remove_file(directory.join(name)));
    match result {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("saved-output-test-{}", Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }
        fn profile(&self) -> PathBuf {
            self.0.join("workspace-terminals.json")
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn disabled_mode_never_creates_storage_and_never_loads_old_data() {
        let fixture = Fixture::new();
        let mut archive = OutputArchive::open(&fixture.profile());
        assert!(!archive.settings().enabled);
        archive
            .checkpoint(BTreeMap::from([("one".into(), "private".into())]))
            .unwrap();
        assert!(!archive.directory.exists());
        archive
            .configure(OutputSettings {
                enabled: true,
                limit_kib: 32,
            })
            .unwrap();
        archive
            .checkpoint(BTreeMap::from([("one".into(), "private".into())]))
            .unwrap();
        archive.configure(OutputSettings::default()).unwrap();
        assert!(!archive.directory.join("output.json").exists());
        assert_eq!(
            OutputArchive::open(&fixture.profile()).previous("one"),
            None
        );
    }

    #[test]
    fn stores_only_bounded_output_per_pane_and_clear_survives_restart() {
        let fixture = Fixture::new();
        let mut archive = OutputArchive::open(&fixture.profile());
        archive
            .configure(OutputSettings {
                enabled: true,
                limit_kib: 32,
            })
            .unwrap();
        archive
            .checkpoint(BTreeMap::from([
                ("one".into(), "⚡".repeat(64 * 1024) + " tail"),
                ("two".into(), "second pane".into()),
            ]))
            .unwrap();
        let meta = fs::metadata(archive.directory.join("output.json")).unwrap();
        assert_eq!(meta.permissions().mode() & 0o777, 0o600);
        assert_eq!(
            fs::metadata(&archive.directory)
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
        assert_eq!(
            archive.previous("one"),
            None,
            "new output is not from a previous run"
        );
        let mut reopened = OutputArchive::open(&fixture.profile());
        let prior = reopened.previous("one").unwrap();
        assert!(prior.len() <= 32 * 1024 && prior.ends_with(" tail"));
        assert_eq!(reopened.previous("two"), Some("second pane"));
        assert_eq!(reopened.previous("three"), None);
        reopened.clear().unwrap();
        assert_eq!(reopened.previous("two"), None);
        assert!(!reopened.directory.join("output.json").exists());
        assert!(OutputArchive::open(&fixture.profile()).settings().enabled);
        assert_eq!(
            OutputArchive::open(&fixture.profile()).previous("two"),
            None
        );
    }

    #[test]
    fn corrupt_or_unsafe_archives_do_not_block_restart() {
        let fixture = Fixture::new();
        let mut archive = OutputArchive::open(&fixture.profile());
        archive
            .configure(OutputSettings {
                enabled: true,
                limit_kib: 64,
            })
            .unwrap();
        let path = archive.directory.join("output.json");
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
            .unwrap()
            .write_all(b"{bad file")
            .unwrap();
        let reopened = OutputArchive::open(&fixture.profile());
        assert!(reopened.settings().enabled);
        assert_eq!(reopened.previous("one"), None);
        fs::remove_file(&path).unwrap();
        let untrusted = fixture.0.join("untrusted.json");
        fs::write(&untrusted, r#"{"version":1,"output":{"one":"not ours"}}"#).unwrap();
        symlink(&untrusted, &path).unwrap();
        assert_eq!(
            OutputArchive::open(&fixture.profile()).previous("one"),
            None
        );
        archive.clear().unwrap();
        assert!(untrusted.exists());
    }

    #[test]
    fn recorder_strips_split_control_sequences_and_never_retains_disabled_output() {
        let mut output = PlainOutput::default();
        output.record("pre-enable\x1b]52;c;", 0);
        output.record(
            "clipboard-payload\x07visible\x1b[31m red\x1b[0m\r\n\x1b_G",
            64,
        );
        output.record("image-data\x1b", 64);
        output.record("\\after\0\x07", 64);
        assert_eq!(output.text(), "visible red\nafter");
        output.resize(5);
        assert_eq!(output.text(), "after");
        output.resize(0);
        assert!(output.text().is_empty());
    }
}
