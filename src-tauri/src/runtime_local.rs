//! In-process PTY lifecycle for desktop hosts without the Linux runtime owner.
//! The existing Linux reconnect path remains unchanged. No listener is opened.
pub use crate::runtime_dispatch::Request;
use crate::{
    runtime_dispatch::dispatch,
    sessions::{Agent, Event, Session, Sessions, Snapshot},
};
use portable_pty::CommandBuilder;
use serde::de::DeserializeOwned;
use std::{
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
    sync::Mutex,
    thread,
};

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

pub struct Runtime {
    sessions: Sessions,
    profile: PathBuf,
    gate: Mutex<()>,
    profile_lock: File,
}

impl Runtime {
    pub fn open(
        profile: &Path,
        launch: impl Fn(Agent, &Path) -> Result<CommandBuilder, String> + Send + Sync + 'static,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<Self, String> {
        let directory = profile.parent().ok_or("Missing workspace directory")?;
        fs::create_dir_all(directory).map_err(message)?;
        let profile_lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(directory.join("desktop-window.lock"))
            .map_err(message)?;
        profile_lock.try_lock().map_err(|error| {
            format!("Could not open the profile; another Shumora window may be using it: {error}")
        })?;
        let sessions = Sessions::new(launch, 512_000);
        let events = sessions.subscribe();
        thread::spawn(move || {
            for event in events {
                on_event(event);
            }
        });
        let runtime = Self {
            sessions,
            profile: profile.to_owned(),
            gate: Mutex::new(()),
            profile_lock: profile_lock,
        };
        runtime.call::<()>(Request::Open)?;
        Ok(runtime)
    }

    pub fn call<T: DeserializeOwned>(&self, request: Request) -> Result<T, String> {
        let _gate = self.gate.lock().map_err(message)?;
        serde_json::from_value(dispatch(&self.sessions, &self.profile, request)?).map_err(message)
    }
    pub fn profile(&self) -> &Path {
        &self.profile
    }
    pub fn list(&self) -> Result<Vec<Session>, String> {
        self.call(Request::List)
    }
    pub fn cwd(&self, id: &str) -> Result<PathBuf, String> {
        self.call(Request::Cwd(id.to_owned()))
    }
    pub fn snapshot(&self, id: String) -> Result<Snapshot, String> {
        self.call(Request::Snapshot(id))
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        self.sessions.shutdown();
        let _ = self.profile_lock.unlock();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn serializes_access_to_the_local_workspace_profile() {
        let directory =
            std::env::temp_dir().join(format!("Shumora workspace {}", uuid::Uuid::new_v4()));
        let profile = directory.join("workspace-terminals.json");
        let open = || {
            Runtime::open(
                &profile,
                |_, _| Ok(CommandBuilder::new_default_prog()),
                |_| {},
            )
        };
        let runtime = open().unwrap();
        assert_eq!(runtime.profile(), profile);
        assert!(open().is_err());
        assert!(runtime.list().unwrap().is_empty());
        drop(runtime);
        drop(open().expect("reopen after dropping the original window"));
        fs::remove_dir_all(directory).unwrap();
    }
}
