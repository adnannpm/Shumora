//! Shared local terminal commands used by both desktop lifecycle implementations.
use crate::{
    sessions::{Agent, Sessions},
    workspace_store::{self, LoadedProfile, SavedSession, Workspace},
};
use portable_pty::CommandBuilder;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[derive(Serialize, Deserialize)]
pub enum Request {
    Open,
    Restore(Vec<SavedSession>),
    List,
    Cwd(String),
    CreationFolder(String),
    Snapshot(String),
    Create(PathBuf, Agent),
    CreateCustom(PathBuf, String, PathBuf, Vec<String>),
    Input(String, String),
    Resize(String, u16, u16),
    Rename(String, String),
    Stop(String),
    Restart(String),
    ResumeClaude(String),
    OpenRegularShell(String),
    Close(String),
    Quit,
}

pub(crate) fn dispatch(
    sessions: &Sessions,
    profile: &Path,
    request: Request,
) -> Result<Value, String> {
    let save = || {
        let tabs = sessions
            .list()
            .into_iter()
            .map(Into::into)
            .collect::<Vec<_>>();
        match workspace_store::load_profile(profile) {
            Ok(Some(LoadedProfile::Current(workspace))) => workspace_store::save_profile(
                profile,
                &Workspace {
                    tabs,
                    layout: workspace.layout,
                },
            ),
            _ => workspace_store::save(profile, &tabs),
        }
    };
    match request {
        Request::Open => {
            if sessions.list().is_empty() {
                if let Ok(Some(tabs)) = workspace_store::load(profile) {
                    sessions.restore(tabs)?;
                }
            }
            Ok(Value::Null)
        }
        Request::Restore(tabs) => {
            if sessions.list().is_empty() {
                sessions.restore(tabs)?;
            }
            Ok(Value::Null)
        }
        Request::List => serde_json::to_value(sessions.list()).map_err(message),
        Request::Cwd(id) => serde_json::to_value(sessions.cwd(&id)?).map_err(message),
        Request::CreationFolder(id) => {
            serde_json::to_value(sessions.creation_folder(&id)?).map_err(message)
        }
        Request::Snapshot(id) => serde_json::to_value(sessions.snapshot(&id)?).map_err(message),
        Request::Create(cwd, agent) => {
            let session = sessions.create(&cwd, agent)?;
            save()?;
            serde_json::to_value(session).map_err(message)
        }
        Request::CreateCustom(cwd, name, executable, args) => {
            let mut command = CommandBuilder::new(executable);
            command.args(&args);
            command.env("TERM", "xterm-256color");
            command.env("COLORTERM", "truecolor");
            #[cfg(target_os = "macos")]
            command.env("PATH", crate::platform_path::macos_path());
            #[cfg(unix)]
            if let Ok(exe) = std::env::current_exe() {
                let bin_dir = crate::themes::cli_bin_dir();
                if crate::themes::ensure_cli_shim(&bin_dir, &exe).is_ok() {
                    let path = crate::themes::prepend_path(command.get_env("PATH"), &bin_dir);
                    command.env("PATH", path);
                }
            }
            let session = sessions.create_custom(&cwd, name, command)?;
            if let Err(error) = save() {
                sessions.close(&session.id).map_err(|close_error| {
                    format!("Could not save the new tab ({error}) or close it ({close_error}).")
                })?;
                return Err(error);
            }
            serde_json::to_value(session).map_err(message)
        }
        Request::Input(id, data) => {
            sessions.input(&id, &data)?;
            Ok(Value::Null)
        }
        Request::Resize(id, cols, rows) => {
            sessions.resize(&id, cols, rows)?;
            Ok(Value::Null)
        }
        Request::Rename(id, name) => {
            let session = sessions.rename(&id, &name)?;
            save()?;
            serde_json::to_value(session).map_err(message)
        }
        Request::Stop(id) => {
            sessions.stop(&id)?;
            Ok(Value::Null)
        }
        Request::Restart(id) => serde_json::to_value(sessions.restart(&id)?).map_err(message),
        Request::ResumeClaude(id) => {
            let session = sessions.resume_claude(&id)?;
            save()?;
            serde_json::to_value(session).map_err(message)
        }
        Request::OpenRegularShell(id) => {
            let session = sessions.open_regular_shell(&id)?;
            save()?;
            serde_json::to_value(session).map_err(message)
        }
        Request::Close(id) => {
            let closed = sessions.close(&id)?;
            save()?;
            Ok(Value::Bool(closed))
        }
        Request::Quit => {
            for session in sessions.list() {
                sessions.stop(&session.id)?;
            }
            Ok(Value::Null)
        }
    }
}
