use crate::sessions::Session;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedSession {
    pub id: String,
    pub name: String,
    pub cwd: PathBuf,
}

impl From<Session> for SavedSession {
    fn from(session: Session) -> Self {
        Self {
            id: session.id,
            name: session.name,
            cwd: session.cwd,
        }
    }
}

const MAX_FILE_BYTES: u64 = 512 * 1024;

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
    let Some(bytes) = read_workspace(path)? else {
        return Ok(None);
    };
    let records: Vec<SavedSession> =
        serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    validate(&records)?;
    Ok(Some(records))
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
    if load(destination)?.is_some_and(|tabs| !tabs.is_empty()) {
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
    save(destination, &records)?;
    Ok(records.len())
}

pub fn save(path: &Path, tabs: &[SavedSession]) -> Result<(), String> {
    let parent = path.parent().ok_or("Workspace file has no parent")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec(tabs).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err("Saved workspace is too large".into());
    }
    let temporary = parent.join(format!("workspace-{}.tmp", Uuid::new_v4()));
    let write = (|| {
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        fs::rename(&temporary, path)
    })();
    if write.is_err() {
        let _ = fs::remove_file(temporary);
    }
    write.map_err(|e| e.to_string())
}
