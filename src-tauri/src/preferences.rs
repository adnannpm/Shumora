use crate::sessions::Agent;
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use std::{fs, path::Path};

pub struct Preferences(Connection);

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
        Ok(Self(conn))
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
