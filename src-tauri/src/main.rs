use portable_pty::CommandBuilder;
use serde::Serialize;
use shumora_tauri::{
    sessions::{Agent, Event, Session, Sessions, Snapshot, Status},
    workspace_store,
};
use std::{
    env,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::RecvTimeoutError,
    },
    time::Duration,
};
use tauri::{
    Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder, WindowEvent, ipc::Channel,
};

struct Desktop {
    sessions: Sessions,
    subscription: Arc<AtomicU64>,
    clipboard: Mutex<Option<arboard::Clipboard>>,
    profile: OnceLock<Result<PathBuf, String>>,
    confirming_close: AtomicBool,
}
impl Desktop {
    fn profile(&self) -> Result<&Path, String> {
        self.profile
            .get()
            .ok_or_else(|| "Workspace is not ready".to_owned())?
            .as_ref()
            .map(PathBuf::as_path)
            .map_err(Clone::clone)
    }
    fn save_tabs(&self) -> Result<(), String> {
        let tabs = self
            .sessions
            .list()
            .into_iter()
            .map(Into::into)
            .collect::<Vec<_>>();
        workspace_store::save(self.profile()?, &tabs)
    }
}

fn start_folder() -> PathBuf {
    env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| PathBuf::from("/"))
}

fn locate_agent(agent: Agent) -> Option<PathBuf> {
    let home = start_folder();
    let fallback = [
        home.join(".local/bin"),
        home.join(".bun/bin"),
        home.join(".opencode/bin"),
        home.join(".cargo/bin"),
    ];
    env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .chain(fallback)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(agent.executable()))
        .find(|file| {
            file.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}

fn launch(agent: Agent, cwd: &Path) -> Result<CommandBuilder, String> {
    let path =
        locate_agent(agent).ok_or_else(|| format!("{} not found in PATH", agent.executable()))?;
    let mut command = CommandBuilder::new(path);
    command.cwd(cwd);
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    Ok(command)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AgentStatus {
    active: Agent,
    can_change: bool,
    installed: Installed,
}
#[derive(Serialize)]
struct Installed {
    pi: bool,
    opencode: bool,
}

#[tauri::command]
fn agent_status() -> AgentStatus {
    let installed = Installed {
        pi: locate_agent(Agent::Pi).is_some(),
        opencode: locate_agent(Agent::OpenCode).is_some(),
    };
    let active = if !installed.pi && installed.opencode {
        Agent::OpenCode
    } else {
        Agent::Pi
    };
    AgentStatus {
        active,
        can_change: false,
        installed,
    }
}
#[tauri::command]
fn workspace_folder() -> PathBuf {
    start_folder()
}
#[tauri::command]
async fn choose_folder(default_path: Option<PathBuf>) -> Result<Option<PathBuf>, String> {
    let start = default_path
        .filter(|p| p.is_dir())
        .unwrap_or_else(start_folder);
    tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new().set_directory(start).pick_folder()
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
fn session_list(state: State<'_, Desktop>) -> Result<Vec<Session>, String> {
    state.profile()?;
    Ok(state.sessions.list())
}
#[tauri::command]
fn session_subscribe(state: State<'_, Desktop>, channel: Channel<Event>) {
    let revision = state.subscription.fetch_add(1, Ordering::SeqCst) + 1;
    let generation = state.subscription.clone();
    let receiver = state.sessions.subscribe();
    std::thread::spawn(move || {
        while generation.load(Ordering::SeqCst) == revision {
            match receiver.recv_timeout(Duration::from_millis(250)) {
                Ok(event) => {
                    if channel.send(event).is_err() {
                        break;
                    }
                }
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });
}
#[tauri::command]
fn session_create(
    state: State<'_, Desktop>,
    cwd: Option<PathBuf>,
    agent: Option<Agent>,
) -> Result<Session, String> {
    state.profile()?;
    let session = state.sessions.create(
        &cwd.unwrap_or_else(start_folder),
        agent.unwrap_or_else(|| agent_status().active),
    )?;
    state.save_tabs()?;
    Ok(session)
}
#[tauri::command]
fn session_snapshot(state: State<'_, Desktop>, id: String) -> Result<Snapshot, String> {
    state.sessions.snapshot(&id)
}
#[tauri::command]
fn session_input(state: State<'_, Desktop>, id: String, data: String) -> Result<(), String> {
    state.sessions.input(&id, &data)
}
#[tauri::command]
fn session_resize(
    state: State<'_, Desktop>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.sessions.resize(&id, cols, rows)
}
#[tauri::command]
fn session_stop(state: State<'_, Desktop>, id: String) -> Result<(), String> {
    state.sessions.stop(&id)
}
#[tauri::command]
fn session_close(state: State<'_, Desktop>, id: String) -> Result<bool, String> {
    state.profile()?;
    let closed = state.sessions.close(&id)?;
    state.save_tabs()?;
    Ok(closed)
}
#[tauri::command]
fn session_restart(state: State<'_, Desktop>, id: String) -> Result<Session, String> {
    state.sessions.restart(&id)
}
#[tauri::command]
fn session_rename(state: State<'_, Desktop>, id: String, name: String) -> Result<Session, String> {
    state.profile()?;
    let session = state.sessions.rename(&id, &name)?;
    state.save_tabs()?;
    Ok(session)
}

fn clipboard<T>(
    state: &Desktop,
    action: impl FnOnce(&mut arboard::Clipboard) -> Result<T, arboard::Error>,
) -> Result<T, String> {
    let mut entry = state.clipboard.lock().map_err(|e| e.to_string())?;
    if entry.is_none() {
        *entry = Some(arboard::Clipboard::new().map_err(|e| e.to_string())?);
    }
    action(entry.as_mut().unwrap()).map_err(|e| e.to_string())
}
#[tauri::command]
fn read_clipboard(state: State<'_, Desktop>) -> Result<String, String> {
    clipboard(&state, arboard::Clipboard::get_text)
}
#[tauri::command]
fn write_clipboard(state: State<'_, Desktop>, text: String) -> Result<(), String> {
    clipboard(&state, |clipboard| clipboard.set_text(text))
}
#[tauri::command]
fn window_minimize(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}
#[tauri::command]
fn window_is_maximized(window: WebviewWindow) -> Result<bool, String> {
    window.is_maximized().map_err(|e| e.to_string())
}
#[tauri::command]
fn window_toggle_maximize(window: WebviewWindow) -> Result<(), String> {
    let result = if window.is_maximized().map_err(|e| e.to_string())? {
        window.unmaximize()
    } else {
        window.maximize()
    };
    result.map_err(|e| e.to_string())
}
#[tauri::command]
fn window_drag(window: WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}
#[tauri::command]
fn window_close(window: WebviewWindow) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .manage(Desktop {
            sessions: Sessions::new(launch, 512_000),
            subscription: Arc::default(),
            clipboard: Mutex::default(),
            profile: OnceLock::new(),
            confirming_close: AtomicBool::new(false),
        })
        .setup(|app| {
            let state = app.state::<Desktop>();
            let profile = (|| {
                let path = app
                    .path()
                    .app_data_dir()
                    .map_err(|e| e.to_string())?
                    .join("workspace-terminals.json");
                if let Some(tabs) = workspace_store::load(&path).map_err(|error| {
                    format!("Could not restore Tauri workspace (file unchanged): {error}")
                })? {
                    state.sessions.restore(tabs)?;
                }
                Ok::<_, String>(path)
            })();
            let _ = state.profile.set(profile);
            let config = app
                .config()
                .app
                .windows
                .first()
                .expect("main window configuration");
            WebviewWindowBuilder::from_config(app, config)?
                .on_navigation(|url| url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Resized(_) => {
                if let Ok(maximized) = window.is_maximized() {
                    let _ = window.emit("shumora-maximized", maximized);
                }
            }
            WindowEvent::CloseRequested { api, .. } => {
                let state = window.state::<Desktop>();
                if state
                    .sessions
                    .list()
                    .iter()
                    .any(|session| session.status == Status::Running)
                {
                    api.prevent_close();
                    if state.confirming_close.swap(true, Ordering::AcqRel) {
                        return;
                    }
                    let window = window.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let result = rfd::MessageDialog::new()
                            .set_title("Close Shumora?")
                            .set_description(
                                "This will stop all running terminal sessions. Close Shumora?",
                            )
                            .set_level(rfd::MessageLevel::Warning)
                            .set_buttons(rfd::MessageButtons::YesNo)
                            .show();
                        let state = window.state::<Desktop>();
                        if result == rfd::MessageDialogResult::Yes {
                            state.sessions.shutdown();
                            let _ = window.destroy();
                        }
                        state.confirming_close.store(false, Ordering::Release);
                    });
                } else {
                    state.sessions.shutdown();
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            agent_status,
            workspace_folder,
            choose_folder,
            session_list,
            session_subscribe,
            session_create,
            session_snapshot,
            session_input,
            session_resize,
            session_stop,
            session_close,
            session_restart,
            session_rename,
            read_clipboard,
            write_clipboard,
            window_minimize,
            window_is_maximized,
            window_toggle_maximize,
            window_drag,
            window_close
        ])
        .run(tauri::generate_context!())
        .expect("run the Shumora Tauri preview");
}
