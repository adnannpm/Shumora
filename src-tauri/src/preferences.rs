use crate::sessions::Agent;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};
use uuid::Uuid;

pub struct Preferences(Connection);

#[derive(Debug, Deserialize, Serialize)]
pub struct LauncherProfile {
    pub name: String,
    pub executable: String,
    pub args: Vec<String>,
}

impl LauncherProfile {
    fn validate(&mut self) -> Result<(), String> {
        self.name = self.name.trim().to_owned();
        if self.name.is_empty()
            || self.name.encode_utf16().count() > 120
            || self.name.chars().any(char::is_control)
        {
            return Err("Enter a profile name of up to 120 characters.".into());
        }
        if self.executable.trim().is_empty()
            || self.executable.chars().any(char::is_control)
            || (!Path::new(&self.executable).is_absolute()
                && Path::new(&self.executable).file_name() != Some(self.executable.as_ref()))
        {
            return Err("Enter an executable name or an absolute path.".into());
        }
        if self.args.iter().any(|arg| arg.contains('\0')) {
            return Err("Arguments cannot contain NUL characters.".into());
        }
        Ok(())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub active: Agent,
    pub can_change: bool,
    pub installed: Installed,
    pub launchers: Vec<Agent>,
}

#[derive(Debug, Serialize)]
pub struct Installed {
    pub pi: bool,
    pub opencode: bool,
}

impl Preferences {
    pub fn open(path: &Path) -> Result<Self, String> {
        let directory = path.parent().ok_or("Missing preferences directory")?;
        fs::create_dir_all(directory).map_err(|e| e.to_string())?;
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS terminal_agent (id INTEGER PRIMARY KEY CHECK(id=1), agent TEXT NOT NULL)")
            .map_err(|e| e.to_string())?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS launcher_profiles (id TEXT PRIMARY KEY, profile TEXT NOT NULL)",
        )
        .map_err(|e| e.to_string())?;
        Ok(Self(conn))
    }

    pub fn launcher_profiles(&self) -> Result<Vec<(String, LauncherProfile)>, String> {
        let mut query = self
            .0
            .prepare("SELECT id, profile FROM launcher_profiles ORDER BY rowid")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map([], |row| Ok((row.get(0)?, row.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        rows.map(|row| {
            let (id, data) = row.map_err(|e| e.to_string())?;
            let profile = serde_json::from_str(&data).map_err(|e| e.to_string())?;
            Ok((id, profile))
        })
        .collect()
    }

    pub fn launcher_profile(&self, id: &str) -> Result<LauncherProfile, String> {
        let data: String = self
            .0
            .query_row(
                "SELECT profile FROM launcher_profiles WHERE id=?1",
                [id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or("Launcher profile no longer exists.")?;
        serde_json::from_str(&data).map_err(|e| e.to_string())
    }

    pub fn save_launcher_profile(
        &self,
        id: Option<String>,
        mut profile: LauncherProfile,
    ) -> Result<(String, LauncherProfile), String> {
        profile.validate()?;
        let data = serde_json::to_string(&profile).map_err(|e| e.to_string())?;
        let id = if let Some(id) = id {
            let updated = self
                .0
                .execute(
                    "UPDATE launcher_profiles SET profile=?1 WHERE id=?2",
                    (&data, &id),
                )
                .map_err(|e| e.to_string())?;
            if updated == 0 {
                return Err("Launcher profile no longer exists.".into());
            }
            id
        } else {
            let id = Uuid::new_v4().to_string();
            self.0
                .execute(
                    "INSERT INTO launcher_profiles (id, profile) VALUES (?1, ?2)",
                    (&id, &data),
                )
                .map_err(|e| e.to_string())?;
            id
        };
        Ok((id, profile))
    }

    pub fn delete_launcher_profile(&self, id: &str) -> Result<(), String> {
        self.0
            .execute("DELETE FROM launcher_profiles WHERE id=?1", [id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn status(&self, pi: bool, opencode: bool) -> Result<AgentStatus, String> {
        let saved: Option<String> = self
            .0
            .query_row("SELECT agent FROM terminal_agent WHERE id=1", [], |row| {
                row.get(0)
            })
            .optional()
            .map_err(|e| e.to_string())?;
        let active = match saved.as_deref() {
            Some("opencode") => Agent::OpenCode,
            Some(_) => Agent::Pi,
            None if !pi && opencode => Agent::OpenCode,
            None => Agent::Pi,
        };
        Ok(AgentStatus {
            active,
            can_change: true,
            installed: Installed { pi, opencode },
            launchers: Vec::new(),
        })
    }

    pub fn select(&self, agent: Agent, pi: bool, opencode: bool) -> Result<AgentStatus, String> {
        let status = self.status(pi, opencode)?;
        if agent == status.active {
            return Ok(status);
        }
        if !match agent {
            Agent::Pi => pi,
            Agent::OpenCode => opencode,
            _ => false,
        } {
            return Err("The selected agent is not installed".into());
        }
        self.0.execute("INSERT INTO terminal_agent (id, agent) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET agent=excluded.agent", [agent.executable()]).map_err(|e| e.to_string())?;
        Ok(AgentStatus {
            active: agent,
            ..status
        })
    }
}
