use portable_pty::CommandBuilder;
use shumora_tauri::{
    askpass::{self, Bridge, Broker, Reply},
    commit_message::checked_messages,
    diagnostics, git_review,
    packages::{self, remote as package_remote},
    preferences::{AgentStatus, Preferences},
    router::Router,
    sessions::{Agent, Event, Session, Sessions, Snapshot, Status},
    terminal_appearance::{self, TerminalAppearance},
    tool_cache::{Report as CacheReport, ToolCache},
    workspace_layout::Spaces,
    workspace_store::{self, LoadedProfile, Workspace},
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
    preferences: OnceLock<Result<Mutex<Preferences>, String>>,
    confirming_close: AtomicBool,
    cache: ToolCache,
    git_writes: Mutex<()>,
    askpass: Arc<Broker>,
    workspace: Mutex<WorkspaceState>,
    router: Router,
    gallery_client: reqwest::Client,
}
#[derive(Default)]
enum WorkspaceState {
    #[default]
    Pending,
    Open {
        layout: Option<Spaces>,
        use_legacy: bool,
    },
    Imported,
}

impl Desktop {
    fn workspace_state(&self) -> Result<std::sync::MutexGuard<'_, WorkspaceState>, String> {
        self.workspace
            .lock()
            .map_err(|_| "Could not lock workspace".into())
    }
    fn editable_tabs(&self) -> Result<std::sync::MutexGuard<'_, WorkspaceState>, String> {
        let guard = self.workspace_state()?;
        match &*guard {
            WorkspaceState::Open { .. } => Ok(guard),
            WorkspaceState::Pending => {
                Err("Finish workspace recovery before making changes".into())
            }
            WorkspaceState::Imported => {
                Err("Reopen Shumora to load the imported tabs before making changes".into())
            }
        }
    }
    fn profile(&self) -> Result<&Path, String> {
        self.profile
            .get()
            .ok_or_else(|| "Workspace is not ready".to_owned())?
            .as_ref()
            .map(PathBuf::as_path)
            .map_err(Clone::clone)
    }
    fn preferences(&self) -> Result<std::sync::MutexGuard<'_, Preferences>, String> {
        self.preferences
            .get()
            .ok_or("Preferences are not ready")?
            .as_ref()
            .map_err(Clone::clone)?
            .lock()
            .map_err(|error| error.to_string())
    }
    fn agent_status(&self) -> Result<AgentStatus, String> {
        let launchers: Vec<_> = Agent::HARNESSES
            .into_iter()
            .filter(|&agent| locate_agent(agent).is_some())
            .collect();
        let mut status = self.preferences()?.status(
            launchers.contains(&Agent::Pi),
            launchers.contains(&Agent::OpenCode),
        )?;
        status.launchers = launchers;
        Ok(status)
    }
    fn saved_tabs(&self) -> Vec<workspace_store::SavedSession> {
        self.sessions.list().into_iter().map(Into::into).collect()
    }
    fn save_tabs(&self, current: &WorkspaceState) -> Result<(), String> {
        let WorkspaceState::Open { layout, use_legacy } = current else {
            return Err("Workspace is not open".into());
        };
        let path = self.profile()?;
        let tabs = self.saved_tabs();
        if *use_legacy {
            return workspace_store::save(path, &tabs);
        }
        // The renderer sends the new layout after it applies a tab change. Keep durable tab
        // metadata in the meantime; startup reconciles the layout with the current tab IDs.
        workspace_store::save_profile(
            path,
            &Workspace {
                tabs,
                layout: layout.clone(),
            },
        )
    }
}

fn start_folder() -> PathBuf {
    env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| PathBuf::from("/"))
}

fn locate_agent(agent: Agent) -> Option<PathBuf> {
    locate_executable(agent.executable())
}
fn locate_executable(name: &str) -> Option<PathBuf> {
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
        .map(|dir| dir.join(name))
        .find(|file| {
            file.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}

fn launch(agent: Agent, cwd: &Path) -> Result<CommandBuilder, String> {
    let mut command = if agent == Agent::Shell {
        CommandBuilder::new_default_prog()
    } else {
        let path = locate_agent(agent)
            .ok_or_else(|| format!("{} not found in PATH", agent.executable()))?;
        CommandBuilder::new(path)
    };
    command.cwd(cwd);
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    Ok(command)
}

#[tauri::command]
fn agent_status(state: State<'_, Desktop>) -> Result<AgentStatus, String> {
    state.agent_status()
}
#[tauri::command]
fn agent_select(state: State<'_, Desktop>, agent: Agent) -> Result<AgentStatus, String> {
    state.preferences()?.select(
        agent,
        locate_agent(Agent::Pi).is_some(),
        locate_agent(Agent::OpenCode).is_some(),
    )
}
#[tauri::command]
async fn workspace_diagnostics() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        diagnostics::report(
            locate_agent(Agent::Pi),
            locate_executable("node"),
            env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect(),
        )
    })
    .await
    .map_err(|error| error.to_string())
}
#[tauri::command]
async fn scan_tool_cache(app: tauri::AppHandle) -> Result<CacheReport, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Desktop>().cache.scan())
        .await
        .map_err(|error| error.to_string())
}
#[tauri::command]
fn clear_tool_cache(state: State<'_, Desktop>) -> Result<CacheReport, String> {
    if state
        .sessions
        .list()
        .iter()
        .any(|session| session.status == Status::Running)
    {
        return Err("Stop running terminals before cleaning cache.".into());
    }
    state.cache.clear()
}
#[tauri::command]
async fn git_status(app: tauri::AppHandle, id: String) -> Result<serde_json::Value, String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || git_review::status(&cwd))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn git_diff(
    app: tauri::AppHandle,
    id: String,
    path: String,
    area: git_review::Area,
) -> Result<serde_json::Value, String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || git_review::diff(&cwd, &path, area))
        .await
        .map_err(|error| error.to_string())?
}
#[derive(serde::Deserialize)]
#[serde(untagged)]
enum GitPaths {
    One(String),
    Many(Vec<String>),
}
impl GitPaths {
    fn into_vec(self) -> Vec<String> {
        match self {
            Self::One(file) => vec![file],
            Self::Many(files) => files,
        }
    }
}
async fn git_index(
    app: tauri::AppHandle,
    id: String,
    paths: Option<GitPaths>,
    stage: bool,
) -> Result<(), String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let _gate = state
            .git_writes
            .lock()
            .map_err(|_| "Could not lock Git operation")?;
        match (stage, paths) {
            (true, Some(paths)) => git_review::stage(&cwd, &paths.into_vec()),
            (false, Some(paths)) => git_review::unstage(&cwd, &paths.into_vec()),
            (true, None) => git_review::stage_all(&cwd),
            (false, None) => git_review::unstage_all(&cwd),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn git_stage(app: tauri::AppHandle, id: String, path: GitPaths) -> Result<(), String> {
    git_index(app, id, Some(path), true).await
}
#[tauri::command]
async fn git_unstage(app: tauri::AppHandle, id: String, path: GitPaths) -> Result<(), String> {
    git_index(app, id, Some(path), false).await
}
#[tauri::command]
async fn git_stage_all(app: tauri::AppHandle, id: String) -> Result<(), String> {
    git_index(app, id, None, true).await
}
#[tauri::command]
async fn git_unstage_all(app: tauri::AppHandle, id: String) -> Result<(), String> {
    git_index(app, id, None, false).await
}
#[tauri::command]
async fn git_commit(
    app: tauri::AppHandle,
    id: String,
    message: String,
) -> Result<serde_json::Value, String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let _gate = state
            .git_writes
            .lock()
            .map_err(|_| "Could not lock Git operation")?;
        git_review::commit(&cwd, &message)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn router_login(app: tauri::AppHandle, password: String) -> Result<(), String> {
    app.state::<Desktop>().router.login(password).await
}
#[tauri::command]
fn router_logout(state: State<'_, Desktop>) {
    state.router.logout();
}
#[tauri::command]
async fn router_auth_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    app.state::<Desktop>().router.auth_status().await
}
fn pi_agent_dir() -> PathBuf {
    env::var_os("PI_CODING_AGENT_DIR")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| start_folder().join(".pi/agent"))
}
#[tauri::command]
async fn package_catalog(
    app: tauri::AppHandle,
    query: packages::Query,
) -> Result<packages::Page, String> {
    package_remote::catalog(
        &app.state::<Desktop>().gallery_client,
        query,
        &pi_agent_dir(),
    )
    .await
}
#[tauri::command]
async fn package_detail(app: tauri::AppHandle, name: String) -> Result<packages::Package, String> {
    package_remote::detail(&app.state::<Desktop>().gallery_client, &name).await
}
#[tauri::command]
fn package_status(name: String) -> Result<packages::Installation, String> {
    packages::package_status(&pi_agent_dir(), &name)
}
#[tauri::command]
async fn git_commit_models(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    app.state::<Desktop>().router.models().await
}
#[tauri::command]
async fn git_generate_message(
    app: tauri::AppHandle,
    id: String,
    model: String,
) -> Result<String, String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    let messages = tauri::async_runtime::spawn_blocking(move || {
        let context = git_review::commit_context(&cwd)?;
        let messages = checked_messages(&model, &context)?;
        let confirmed = rfd::MessageDialog::new().set_title("Send staged changes to AI?")
            .set_description("Staged code, file names and recent commit subjects will be sent through 9router and may leave this device. Only proceed if you have reviewed the staged changes for secrets.")
            .set_level(rfd::MessageLevel::Warning)
            .set_buttons(rfd::MessageButtons::OkCancel)
            .show();
        if confirmed != rfd::MessageDialogResult::Ok { return Err("Commit message generation canceled. Nothing was sent.".into()); }
        Ok::<_, String>((model, messages))
    }).await.map_err(|error| error.to_string())??;
    app.state::<Desktop>()
        .router
        .commit_message(messages.0, messages.1)
        .await
}
#[tauri::command]
async fn git_branches(app: tauri::AppHandle, id: String) -> Result<serde_json::Value, String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || git_review::branches(&cwd))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn git_create_worktree(
    app: tauri::AppHandle,
    id: String,
    repository: String,
    branch: String,
    base: Option<String>,
    destination: String,
) -> Result<String, String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let _gate = state
            .git_writes
            .lock()
            .map_err(|_| "Could not lock Git operation")?;
        git_review::create_worktree(&cwd, &repository, &branch, base.as_deref(), &destination)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn git_switch(
    app: tauri::AppHandle,
    id: String,
    branch: String,
    options: git_review::SwitchOptions,
) -> Result<serde_json::Value, String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let _gate = state
            .git_writes
            .lock()
            .map_err(|_| "Could not lock Git operation")?;
        git_review::switch_branch(&cwd, &branch, options)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn git_push_info(
    app: tauri::AppHandle,
    id: String,
    branch: Option<String>,
) -> Result<serde_json::Value, String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || git_review::push_info(&cwd, branch.as_deref()))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn git_push(
    app: tauri::AppHandle,
    id: String,
    options: Option<git_review::PushOptions>,
) -> Result<(), String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let _gate = state
            .git_writes
            .lock()
            .map_err(|_| "Could not lock Git operation")?;
        let desktop = app
            .get_webview_window("main")
            .ok_or("Workspace window is closed")?;
        let bridge = Bridge::start(state.askpass.clone(), move |prompt| {
            let _ = desktop.emit_to("main", "shumora-askpass", prompt);
        })?;
        let executable = env::current_exe().map_err(|error| error.to_string())?;
        git_review::push_with_env(
            &cwd,
            options.unwrap_or_default(),
            &bridge.environment(&executable),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
fn git_askpass_reply(state: State<'_, Desktop>, response: Reply) -> Result<(), String> {
    if state.askpass.reply(response) {
        Ok(())
    } else {
        Err("Git credential prompt has expired".into())
    }
}
#[tauri::command]
async fn git_discard(app: tauri::AppHandle, id: String, path: String) -> Result<(), String> {
    let cwd = app.state::<Desktop>().sessions.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let _gate = state
            .git_writes
            .lock()
            .map_err(|_| "Could not lock Git operation")?;
        git_review::discard(&cwd, &path, |file| {
            let status = std::process::Command::new("gio")
                .args(["trash", "--"])
                .arg(file)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .map_err(|error| format!("Could not open the system trash: {error}"))?;
            if !status.success() {
                return Err(
                    "Could not move file to the system trash; it was not permanently deleted."
                        .into(),
                );
            }
            Ok(())
        })
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
fn local_terminal_appearance(dark: bool) -> TerminalAppearance {
    let config = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| {
            env::var_os("HOME")
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
                .map(|home| home.join(".config"))
        });
    let Some(config) = config else {
        return TerminalAppearance::default();
    };
    let data_dirs =
        env::var_os("XDG_DATA_DIRS").unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    let themes: Vec<_> = env::split_paths(&data_dirs)
        .filter(|path| path.is_absolute())
        .map(|path| path.join("ghostty/themes"))
        .chain([PathBuf::from("/snap/ghostty/current/share/ghostty/themes")])
        .collect();
    let theme_dirs: Vec<_> = themes.iter().map(PathBuf::as_path).collect();
    terminal_appearance::load_ghostty(&config.join("ghostty"), &theme_dirs, dark)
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
async fn import_electron_tabs(app: tauri::AppHandle) -> Result<Option<usize>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        if !state.sessions.list().is_empty() {
            return Err("Close all Tauri tabs before importing".into());
        }
        let Some(source) = rfd::FileDialog::new()
            .set_title("Choose an Electron workspace-tabs backup")
            .add_filter("Workspace tab backup", &["json"])
            .pick_file()
        else {
            return Ok(None);
        };
        let mut imported = state.editable_tabs()?;
        if !state.sessions.list().is_empty() {
            return Err("Close all Tauri tabs before importing".into());
        }
        let count = workspace_store::import_legacy(&source, state.profile()?)?;
        *imported = WorkspaceState::Imported;
        Ok(Some(count))
    })
    .await
    .map_err(|error| error.to_string())?
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum RecoveryChoice {
    Restore,
    Reset,
}

#[derive(serde::Serialize)]
#[serde(
    tag = "status",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
enum WorkspaceOpen {
    Ready {
        sessions: Vec<Session>,
        layout: Option<Spaces>,
        use_legacy: bool,
    },
    Recovery {
        saved_at: Option<u64>,
    },
}

#[tauri::command]
fn workspace_open(
    state: State<'_, Desktop>,
    legacy_invalid: bool,
    choice: Option<RecoveryChoice>,
) -> Result<WorkspaceOpen, String> {
    let mut current = state.workspace_state()?;
    match &*current {
        WorkspaceState::Open { layout, use_legacy } => {
            return Ok(WorkspaceOpen::Ready {
                sessions: state.sessions.list(),
                layout: layout.clone(),
                use_legacy: *use_legacy,
            });
        }
        WorkspaceState::Imported => return Err("Reopen Shumora to load the imported tabs".into()),
        WorkspaceState::Pending => {}
    }
    let path = state.profile()?;
    let (tabs, layout, use_legacy, invalid_profile) = match workspace_store::load_profile(path) {
        Ok(Some(LoadedProfile::Current(workspace))) => {
            (workspace.tabs, workspace.layout, false, false)
        }
        Ok(Some(LoadedProfile::Legacy(tabs))) => (tabs, None, true, false),
        Ok(Some(LoadedProfile::InvalidLayout(tabs))) => (tabs, None, false, true),
        Ok(None) => (Vec::new(), None, true, false),
        Err(_) => (Vec::new(), None, false, true),
    };
    let workspace = Workspace { tabs, layout };
    let (workspace, use_legacy) = if invalid_profile || (use_legacy && legacy_invalid) {
        let snapshot = workspace_store::newest_snapshot(path, workspace_store::now_ms());
        let recovered = match (choice, snapshot) {
            (Some(RecoveryChoice::Restore), Some(snapshot)) => snapshot.workspace,
            (Some(RecoveryChoice::Reset), _) => Workspace {
                layout: None,
                ..workspace
            },
            (_, snapshot) => {
                return Ok(WorkspaceOpen::Recovery {
                    saved_at: snapshot.map(|snapshot| snapshot.saved_at),
                });
            }
        };
        workspace_store::save_profile(path, &recovered)?;
        (recovered, false)
    } else {
        (workspace, use_legacy)
    };
    state.sessions.restore(workspace.tabs)?;
    *current = WorkspaceState::Open {
        layout: workspace.layout.clone(),
        use_legacy,
    };
    Ok(WorkspaceOpen::Ready {
        sessions: state.sessions.list(),
        layout: workspace.layout,
        use_legacy,
    })
}

#[tauri::command]
fn workspace_save_layout(state: State<'_, Desktop>, layout: Spaces) -> Result<(), String> {
    let mut current = state.editable_tabs()?;
    let path = state.profile()?;
    let workspace = Workspace {
        tabs: state.saved_tabs(),
        layout: Some(layout),
    };
    if !workspace.has_matching_layout() {
        return Ok(());
    }
    workspace_store::save_profile(path, &workspace)?;
    let snapshot = workspace_store::save_snapshot(path, &workspace, workspace_store::now_ms());
    *current = WorkspaceState::Open {
        layout: workspace.layout,
        use_legacy: false,
    };
    snapshot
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
fn session_creation_folder(state: State<'_, Desktop>, id: String) -> Result<PathBuf, String> {
    state.sessions.creation_folder(&id)
}
#[tauri::command]
fn session_create(
    state: State<'_, Desktop>,
    cwd: Option<PathBuf>,
    agent: Option<Agent>,
) -> Result<Session, String> {
    let current = state.editable_tabs()?;
    state.profile()?;
    let session = state.sessions.create(
        &cwd.unwrap_or_else(start_folder),
        agent.unwrap_or(Agent::Shell),
    )?;
    state.save_tabs(&current)?;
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
    let current = state.editable_tabs()?;
    state.profile()?;
    let closed = state.sessions.close(&id)?;
    state.save_tabs(&current)?;
    Ok(closed)
}
#[tauri::command]
fn session_restart(state: State<'_, Desktop>, id: String) -> Result<Session, String> {
    state.sessions.restart(&id)
}
#[tauri::command]
fn session_rename(state: State<'_, Desktop>, id: String, name: String) -> Result<Session, String> {
    let current = state.editable_tabs()?;
    state.profile()?;
    let session = state.sessions.rename(&id, &name)?;
    state.save_tabs(&current)?;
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
    if let Some(socket) = env::var_os(askpass::SOCKET_ENV) {
        let answer = env::var(askpass::TOKEN_ENV)
            .ok()
            .zip(env::args().nth(1))
            .and_then(|(token, prompt)| askpass::exchange(Path::new(&socket), token, prompt));
        if let Some(answer) = answer {
            println!("{answer}");
            return;
        }
        std::process::exit(1);
    }
    tauri::Builder::default()
        .manage(Desktop {
            sessions: Sessions::new(launch, 512_000),
            subscription: Arc::default(),
            clipboard: Mutex::default(),
            profile: OnceLock::new(),
            preferences: OnceLock::new(),
            confirming_close: AtomicBool::new(false),
            git_writes: Mutex::default(),
            askpass: Arc::default(),
            workspace: Mutex::default(),
            router: Router::new().expect("initialize local 9router client"),
            gallery_client: package_remote::client().expect("initialize package client"),
            cache: ToolCache::new(
                env::var_os("XDG_CACHE_HOME")
                    .map(PathBuf::from)
                    .filter(|path| path.is_absolute())
                    .unwrap_or_else(|| start_folder().join(".cache")),
            ),
        })
        .setup(|app| {
            let state = app.state::<Desktop>();
            let preferences = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())
                .and_then(|dir| Preferences::open(&dir.join("shumora.sqlite")))
                .map(Mutex::new);
            let _ = state.preferences.set(preferences);
            let profile = app
                .path()
                .app_data_dir()
                .map(|dir| dir.join("workspace-terminals.json"))
                .map_err(|error| error.to_string());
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
            WindowEvent::Destroyed => window.state::<Desktop>().askpass.cancel_pending(),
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
            agent_select,
            workspace_diagnostics,
            scan_tool_cache,
            clear_tool_cache,
            git_status,
            git_diff,
            git_stage,
            git_unstage,
            git_stage_all,
            git_unstage_all,
            git_commit,
            router_login,
            router_logout,
            router_auth_status,
            package_catalog,
            package_detail,
            package_status,
            git_commit_models,
            git_generate_message,
            git_branches,
            git_switch,
            git_create_worktree,
            git_push_info,
            git_push,
            git_askpass_reply,
            git_discard,
            local_terminal_appearance,
            workspace_folder,
            workspace_open,
            workspace_save_layout,
            choose_folder,
            session_list,
            import_electron_tabs,
            session_subscribe,
            session_creation_folder,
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
        .expect("run Shumora");
}
