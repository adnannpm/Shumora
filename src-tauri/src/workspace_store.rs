use crate::{
    sessions::{ResumeReference, Session},
    workspace_layout::Spaces,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::SystemTime,
};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedSession {
    pub id: String,
    pub name: String,
    pub cwd: PathBuf,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume: Option<ResumeReference>,
}

impl From<Session> for SavedSession {
    fn from(session: Session) -> Self {
        Self {
            id: session.id,
            name: session.name,
            cwd: session.cwd,
            resume: session.resume,
        }
    }
}

const MAX_FILE_BYTES: u64 = 512 * 1024;
const PROFILE_VERSION: u32 = 1;
const SNAPSHOT_COUNT: usize = 5;
const SNAPSHOT_LIFETIME_MS: u64 = 30 * 24 * 60 * 60 * 1_000;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Workspace {
    pub tabs: Vec<SavedSession>,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub layout: Option<Spaces>,
}

impl Workspace {
    fn validate(&self) -> Result<(), String> {
        validate(&self.tabs)?;
        if let Some(layout) = &self.layout {
            layout.validate()?;
        }
        Ok(())
    }

    pub fn has_matching_layout(&self) -> bool {
        self.layout.as_ref().is_some_and(|layout| {
            layout.tab_ids().collect::<HashSet<_>>()
                == self.tabs.iter().map(|tab| tab.id.as_str()).collect()
        })
    }
}

#[derive(Deserialize, Serialize)]
struct Profile<T> {
    version: u32,
    workspace: T,
}

#[derive(Deserialize)]
struct StoredWorkspace {
    tabs: Vec<SavedSession>,
    layout: serde_json::Value,
}

pub enum LoadedProfile {
    Legacy(Vec<SavedSession>),
    Current(Workspace),
    InvalidLayout(Vec<SavedSession>),
}

#[derive(Deserialize)]
#[serde(untagged)]
enum StoredProfile {
    Legacy(Vec<SavedSession>),
    Current(Profile<StoredWorkspace>),
}

#[derive(Deserialize, Serialize)]
pub struct RecoverySnapshot {
    version: u32,
    pub saved_at: u64,
    sequence: u32,
    pub workspace: Workspace,
}

impl RecoverySnapshot {
    fn order(&self) -> (u64, u32) {
        (self.saved_at, self.sequence)
    }
}

pub fn now_ms() -> u64 {
    SystemTime::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_millis() as u64
}

fn snapshot_path(path: &Path, slot: usize) -> PathBuf {
    path.with_file_name(format!("workspace-recovery-{slot}.json"))
}

fn snapshots(
    path: &Path,
    now: u64,
) -> impl Iterator<Item = (usize, Option<RecoverySnapshot>)> + '_ {
    (0..SNAPSHOT_COUNT).map(move |slot| {
        let snapshot = read_workspace(&snapshot_path(path, slot))
            .ok()
            .flatten()
            .and_then(|bytes| serde_json::from_slice::<RecoverySnapshot>(&bytes).ok())
            .filter(|snapshot| {
                snapshot.version == PROFILE_VERSION
                    && now
                        .checked_sub(snapshot.saved_at)
                        .is_some_and(|age| age <= SNAPSHOT_LIFETIME_MS)
                    && snapshot.workspace.validate().is_ok()
                    && snapshot.workspace.has_matching_layout()
            });
        (slot, snapshot)
    })
}

pub fn newest_snapshot(path: &Path, now: u64) -> Option<RecoverySnapshot> {
    snapshots(path, now)
        .filter_map(|(_, snapshot)| snapshot)
        .max_by_key(|snapshot| snapshot.order())
}

pub fn save_snapshot(path: &Path, workspace: &Workspace, now: u64) -> Result<(), String> {
    workspace.validate()?;
    if !workspace.has_matching_layout() {
        return Err("Workspace layout does not match the saved tabs".into());
    }
    if workspace.layout.as_ref().is_some_and(Spaces::is_empty) {
        return Ok(());
    }
    let slots = snapshots(path, now).collect::<Vec<_>>();
    let latest = slots
        .iter()
        .filter_map(|(_, snapshot)| snapshot.as_ref())
        .max_by_key(|snapshot| snapshot.order());
    if latest.is_some_and(|snapshot| &snapshot.workspace == workspace) {
        return Ok(());
    }
    let (slot, _) = slots
        .iter()
        .min_by_key(|(_, snapshot)| snapshot.as_ref().map(RecoverySnapshot::order))
        .unwrap();
    let sequence = latest
        .filter(|snapshot| snapshot.saved_at == now)
        .map_or(0, |snapshot| snapshot.sequence.saturating_add(1));
    let snapshot = RecoverySnapshot {
        version: PROFILE_VERSION,
        saved_at: now,
        sequence,
        workspace: workspace.clone(),
    };
    write_json(&snapshot_path(path, *slot), &snapshot)
}

fn read_workspace(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
        return Err("Invalid saved workspace file".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err("Saved workspace is too large".into());
    }
    Ok(Some(bytes))
}

pub fn load(path: &Path) -> Result<Option<Vec<SavedSession>>, String> {
    match load_profile(path)? {
        Some(LoadedProfile::Legacy(tabs)) => Ok(Some(tabs)),
        Some(LoadedProfile::Current(workspace)) => Ok(Some(workspace.tabs)),
        Some(LoadedProfile::InvalidLayout(_)) => Err("Invalid saved workspace layout".into()),
        None => Ok(None),
    }
}

pub fn load_profile(path: &Path) -> Result<Option<LoadedProfile>, String> {
    let Some(bytes) = read_workspace(path)? else {
        return Ok(None);
    };
    let stored = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    match stored {
        StoredProfile::Legacy(tabs) => {
            validate(&tabs)?;
            Ok(Some(LoadedProfile::Legacy(tabs)))
        }
        StoredProfile::Current(profile) if profile.version == PROFILE_VERSION => {
            let StoredWorkspace { tabs, layout } = profile.workspace;
            validate(&tabs)?;
            match serde_json::from_value::<Option<Spaces>>(layout) {
                Ok(layout)
                    if layout
                        .as_ref()
                        .is_none_or(|layout| layout.validate().is_ok()) =>
                {
                    Ok(Some(LoadedProfile::Current(Workspace { tabs, layout })))
                }
                _ => Ok(Some(LoadedProfile::InvalidLayout(tabs))),
            }
        }
        StoredProfile::Current(_) => Err("Unsupported workspace format".into()),
    }
}

pub fn save_profile(path: &Path, workspace: &Workspace) -> Result<(), String> {
    workspace.validate()?;
    write_json(
        path,
        &Profile {
            version: PROFILE_VERSION,
            workspace: workspace.clone(),
        },
    )
}

fn validate(records: &[SavedSession]) -> Result<(), String> {
    let mut ids = HashSet::new();
    if records.len() > 32
        || records.iter().any(|tab| {
            tab.id.is_empty()
                || !ids.insert(&tab.id)
                || !tab.cwd.is_absolute()
                || tab.name.trim().is_empty()
                || tab.name.encode_utf16().count() > 120
                || tab.name.bytes().any(|b| b < 32 || b == 127)
        })
    {
        return Err("Invalid saved workspace terminal records".into());
    }
    Ok(())
}

pub fn import_legacy(source: &Path, destination: &Path) -> Result<usize, String> {
    let bytes = read_workspace(source)?.ok_or("Electron tab backup was not found")?;
    let records: Vec<SavedSession> = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid Electron tab backup: {error}"))?;
    validate(&records)?;
    if records.is_empty() {
        return Err("The Electron backup has no tabs".into());
    }
    let existing = load_profile(destination)?;
    let destination_tabs = match &existing {
        Some(LoadedProfile::Legacy(tabs)) => tabs.as_slice(),
        Some(LoadedProfile::Current(workspace)) => &workspace.tabs,
        Some(LoadedProfile::InvalidLayout(_)) => {
            return Err("Invalid saved workspace layout".into());
        }
        None => &[],
    };
    if !destination_tabs.is_empty() {
        return Err("Close the current Tauri tabs before importing".into());
    }
    if destination.exists()
        && source.canonicalize().map_err(|error| error.to_string())?
            == destination
                .canonicalize()
                .map_err(|error| error.to_string())?
    {
        return Err("The Electron source and Tauri destination must be different".into());
    }
    let count = records.len();
    match existing {
        Some(LoadedProfile::Current(mut workspace)) => {
            workspace.tabs = records;
            save_profile(destination, &workspace)?;
        }
        _ => save(destination, &records)?,
    }
    Ok(count)
}

pub fn save(path: &Path, tabs: &[SavedSession]) -> Result<(), String> {
    validate(tabs)?;
    write_json(path, tabs)
}

fn write_json(path: &Path, value: &(impl Serialize + ?Sized)) -> Result<(), String> {
    let parent = path.parent().ok_or("Workspace file has no parent")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err("Saved workspace is too large".into());
    }
    let temporary = parent.join(format!("workspace-{}.tmp", Uuid::new_v4()));
    let write = (|| {
        let mut options = fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&temporary)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, path)
    })();
    if write.is_err() {
        let _ = fs::remove_file(temporary);
    }
    write.map_err(|e| e.to_string())
}
