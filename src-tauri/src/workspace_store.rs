use crate::sessions::{Agent, Session};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedSession {
    pub id: String,
    pub name: String,
    pub cwd: PathBuf,
    pub agent: Agent,
}

impl From<Session> for SavedSession {
    fn from(session: Session) -> Self {
        Self {
            id: session.id,
            name: session.name,
            cwd: session.cwd,
            agent: session.agent,
        }
    }
}

const MAX_FILE_BYTES: u64 = 512 * 1024;

pub fn load(path: &Path) -> Result<Option<Vec<SavedSession>>, String> {
    let file = match fs::metadata(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if !file.is_file() || file.len() > MAX_FILE_BYTES {
        return Err("Invalid saved workspace file".into());
    }
    let records: Vec<SavedSession> =
        serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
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
    Ok(Some(records))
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
