use portable_pty::CommandBuilder;
use serde::Serialize;
use shumora_tauri::{
    commit_message::checked_messages,
    diagnostics, git_review,
    packages::{self, remote as package_remote},
    preferences::{AgentStatus, LauncherProfile, Preferences},
    router::Router,
    sessions::{Activity, Agent, Event, Session, Sessions, Snapshot, Status},
    terminal_appearance::{self, TerminalAppearance},
    themes::{self, ThemeManifest, ThemeRegistry},
    workspace_layout::Spaces,
    workspace_store::{self, LoadedProfile, Workspace},
};
use std::{
    env,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
};
#[cfg(unix)]
use shumora_tauri::askpass::{self, Bridge, Broker, Reply};
#[cfg(target_os = "linux")]
use shumora_tauri::{
    runtime::{self, Request, Runtime},
    tool_cache::{Report as CacheReport, ToolCache},
};
#[cfg(not(target_os = "linux"))]
use shumora_tauri::runtime_local::{Request, Runtime};
#[cfg(target_os = "linux")]
use shumora_tauri::saved_terminal_output::OutputSettings;
#[cfg(target_os = "linux")]
use std::{os::fd::AsFd, os::unix::net::UnixListener};
#[cfg(all(unix, not(target_os = "linux")))]
use std::os::unix::fs::PermissionsExt;
use tauri::{
    Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder, WindowEvent, ipc::Channel,
};
use tauri_plugin_notification::NotificationExt;

struct Desktop {
    sessions: OnceLock<Result<Runtime, String>>,
    subscription: Arc<Mutex<Option<Channel<Event>>>>,
    clipboard: Mutex<Option<arboard::Clipboard>>,
    preferences: OnceLock<Result<Mutex<Preferences>, String>>,
    confirming_close: AtomicBool,
    #[cfg(target_os = "linux")]
    cache: ToolCache,
    git_writes: Mutex<()>,
    #[cfg(unix)]
    askpass: Arc<Broker>,
    workspace: Mutex<WorkspaceState>,
    router: Router,
    gallery_client: reqwest::Client,
    theme_client: reqwest::Client,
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
    fn runtime(&self) -> Result<&Runtime, String> {
        self.sessions
            .get()
            .ok_or("Workspace is not ready")?
            .as_ref()
            .map_err(Clone::clone)
    }
    fn profile(&self) -> Result<&Path, String> {
        Ok(self.runtime()?.profile())
    }
    fn saved_tabs(&self) -> Result<Vec<workspace_store::SavedSession>, String> {
        Ok(self.runtime()?.list()?.into_iter().map(Into::into).collect())
    }
    fn save_tabs(&self, current: &WorkspaceState) -> Result<(), String> {
        let WorkspaceState::Open { layout, use_legacy } = current else {
            return Err("Workspace is not open".into());
        };
        let path = self.profile()?;
        let tabs = self.saved_tabs()?;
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
    #[cfg(windows)]
    const HOME_ENV: &str = "USERPROFILE";
    #[cfg(not(windows))]
    const HOME_ENV: &str = "HOME";
    env::var_os(HOME_ENV)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute() && p.is_dir())
        .or_else(|| env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."))
}

fn locate_agent(agent: Agent) -> Option<PathBuf> {
    locate_executable(agent.executable())
}

fn is_native_executable(file: &Path) -> bool {
    if !file.is_file() {
        return false;
    }
    #[cfg(target_os = "linux")]
    return rustix::fs::access(file, rustix::fs::Access::EXEC_OK).is_ok();
    #[cfg(all(unix, not(target_os = "linux")))]
    return file.metadata().is_ok_and(|m| m.permissions().mode() & 0o111 != 0);
    // ConPTY starts a native executable directly. Do not silently use cmd.exe
    // to interpret arguments for a .cmd or .bat launcher.
    #[cfg(windows)]
    return file.extension().and_then(|extension| extension.to_str()).is_some_and(|extension| {
        extension.eq_ignore_ascii_case("exe") || extension.eq_ignore_ascii_case("com")
    });
}

fn locate_executable(name: &str) -> Option<PathBuf> {
    let home = start_folder();
    let fallback = [
        home.join(".local/bin"),
        home.join(".bun/bin"),
        home.join(".opencode/bin"),
        home.join(".cargo/bin"),
    ];
    #[cfg(target_os = "macos")]
    let path = shumora_tauri::platform_path::macos_path();
    #[cfg(not(target_os = "macos"))]
    let path = env::var_os("PATH").unwrap_or_default();
    env::split_paths(&path)
        .chain(fallback)
        .filter(|dir| dir.is_absolute())
        .find_map(|dir| {
            let file = dir.join(name);
            if is_native_executable(&file) {
                return Some(file);
            }
            #[cfg(windows)]
            if file.extension().is_none() {
                return ["exe", "com"]
                    .into_iter()
                    .map(|ext| file.with_extension(ext))
                    .find(|file| is_native_executable(file));
            }
            None
        })
}

fn resolve_profile_executable(executable: &str) -> Result<PathBuf, String> {
    let path = Path::new(executable);
    if path.is_absolute() {
        return is_native_executable(path)
            .then(|| path.to_owned())
            .ok_or_else(|| format!("{} was not found or is not executable.", path.display()));
    }
    if executable.is_empty() || path.file_name() != Some(path.as_os_str()) {
        return Err("Enter an executable name or an absolute path.".into());
    }
    locate_executable(executable)
        .ok_or_else(|| format!("{executable} is not executable in Shumora’s PATH. Use an absolute path if it is installed elsewhere."))
}

fn terminal_environment(command: &mut CommandBuilder) {
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    #[cfg(target_os = "macos")]
    command.env("PATH", shumora_tauri::platform_path::macos_path());
    #[cfg(unix)]
    if let Ok(exe) = env::current_exe() {
        let bin_dir = themes::cli_bin_dir();
        if themes::ensure_cli_shim(&bin_dir, &exe).is_ok() {
            let path = themes::prepend_path(command.get_env("PATH"), &bin_dir);
            command.env("PATH", path);
        }
    }
}

fn launch(agent: Agent, cwd: &Path) -> Result<CommandBuilder, String> {
    if agent == Agent::Custom {
        return Err("Select a launcher profile to start a custom session.".into());
    }
    let mut command = if agent == Agent::Shell {
        CommandBuilder::new_default_prog()
    } else {
        let path = locate_agent(agent)
            .ok_or_else(|| format!("{} not found in PATH", agent.executable()))?;
        CommandBuilder::new(path)
    };
    command.cwd(cwd);
    terminal_environment(&mut command);
    Ok(command)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LauncherProfileStatus {
    id: String,
    #[serde(flatten)]
    profile: LauncherProfile,
    unavailable_reason: Option<String>,
}

impl LauncherProfileStatus {
    fn new(id: String, profile: LauncherProfile) -> Self {
        let unavailable_reason = resolve_profile_executable(&profile.executable).err();
        Self {
            id,
            profile,
            unavailable_reason,
        }
    }
}

#[tauri::command]
fn launcher_profiles(state: State<'_, Desktop>) -> Result<Vec<LauncherProfileStatus>, String> {
    let profiles = state.preferences()?.launcher_profiles()?;
    Ok(profiles
        .into_iter()
        .map(|(id, profile)| LauncherProfileStatus::new(id, profile))
        .collect())
}

#[tauri::command]
fn save_launcher_profile(
    state: State<'_, Desktop>,
    id: Option<String>,
    profile: LauncherProfile,
) -> Result<LauncherProfileStatus, String> {
    let (id, profile) = state.preferences()?.save_launcher_profile(id, profile)?;
    Ok(LauncherProfileStatus::new(id, profile))
}

#[tauri::command]
fn delete_launcher_profile(state: State<'_, Desktop>, id: String) -> Result<(), String> {
    state.preferences()?.delete_launcher_profile(&id)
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
#[cfg(target_os = "linux")]
#[tauri::command]
async fn scan_tool_cache(app: tauri::AppHandle) -> Result<CacheReport, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Desktop>().cache.scan())
        .await
        .map_err(|error| error.to_string())
}
#[cfg(target_os = "linux")]
#[tauri::command]
fn clear_tool_cache(state: State<'_, Desktop>) -> Result<CacheReport, String> {
    if state
        .runtime()?
        .list()?
        .iter()
        .any(|session| session.status == Status::Running)
    {
        return Err("Stop running terminals before cleaning cache.".into());
    }
    state.cache.clear()
}
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn scan_tool_cache() -> serde_json::Value {
    serde_json::json!({ "entries": [], "totalBytes": 0 })
}
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn clear_tool_cache() -> Result<(), String> {
    Err("Tool cache cleanup is currently available on Linux only.".into())
}
#[tauri::command]
async fn git_status(app: tauri::AppHandle, id: String) -> Result<serde_json::Value, String> {
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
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
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let _gate = state
            .git_writes
            .lock()
            .map_err(|_| "Could not lock Git operation")?;
        #[cfg(unix)]
        {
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
        }
        #[cfg(not(unix))]
        git_review::push(&cwd, options.unwrap_or_default())
    })
    .await
    .map_err(|error| error.to_string())?
}
#[cfg(unix)]
#[tauri::command]
fn git_askpass_reply(state: State<'_, Desktop>, response: Reply) -> Result<(), String> {
    if state.askpass.reply(response) {
        Ok(())
    } else {
        Err("Git credential prompt has expired".into())
    }
}
#[cfg(not(unix))]
#[tauri::command]
fn git_askpass_reply(response: serde_json::Value) -> Result<(), String> {
    let _ = response;
    Err("Use the system Git credential helper or SSH agent.".into())
}

fn trash_untracked(file: &Path) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let status = std::process::Command::new("gio")
            .args(["trash", "--"])
            .arg(file)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|error| format!("Could not open the system trash: {error}"))?;
        if !status.success() {
            return Err("Could not move file to the system trash; it was not permanently deleted.".into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = file;
        Err("Moving untracked files to the system trash is not supported on this platform; the file was not deleted.".into())
    }
}
#[tauri::command]
async fn git_discard(app: tauri::AppHandle, id: String, path: String) -> Result<(), String> {
    let cwd = app.state::<Desktop>().runtime()?.cwd(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let _gate = state
            .git_writes
            .lock()
            .map_err(|_| "Could not lock Git operation")?;
        git_review::discard(&cwd, &path, trash_untracked)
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
async fn theme_catalog(state: State<'_, Desktop>) -> Result<ThemeRegistry, String> {
    themes::remote::catalog(&state.theme_client, &themes::themes_dir()).await
}
#[tauri::command]
fn theme_list() -> Result<Vec<ThemeManifest>, String> {
    themes::list_installed(&themes::themes_dir())
}
#[tauri::command]
async fn theme_install(state: State<'_, Desktop>, spec: String) -> Result<ThemeManifest, String> {
    themes::remote::install(&state.theme_client, &themes::themes_dir(), &spec).await
}
#[tauri::command]
fn theme_import_toml(raw: String) -> Result<ThemeManifest, String> {
    let manifest = themes::parse_theme(&raw)?;
    themes::save_theme(&themes::themes_dir(), &manifest)
}
#[tauri::command]
fn theme_remove(id: String) -> Result<bool, String> {
    themes::remove_theme(&themes::themes_dir(), &id)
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
async fn export_workspace_preferences(json: String) -> Result<bool, String> {
    if json.len() > 16 * 1024 {
        return Err("Workspace preference file is too large".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = rfd::FileDialog::new()
            .set_title("Export workspace preferences")
            .set_file_name("shumora-preferences.json")
            .add_filter("JSON", &["json"])
            .save_file()
        else {
            return Ok(false);
        };
        std::fs::write(path, json).map_err(|_| "Could not write the preference file".to_string())?;
        Ok(true)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn import_electron_tabs(app: tauri::AppHandle) -> Result<Option<usize>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        if !state.runtime()?.list()?.is_empty() {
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
        if !state.runtime()?.list()?.is_empty() {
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
    let runtime = state.runtime()?;
    match &*current {
        WorkspaceState::Open { layout, use_legacy } => {
            return Ok(WorkspaceOpen::Ready {
                sessions: runtime.list()?,
                layout: layout.clone(),
                use_legacy: *use_legacy,
            });
        }
        WorkspaceState::Imported => return Err("Reopen Shumora to load the imported tabs".into()),
        WorkspaceState::Pending => {}
    }
    let path = runtime.profile();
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
    runtime.call::<()>(Request::Restore(workspace.tabs))?;
    *current = WorkspaceState::Open {
        layout: workspace.layout.clone(),
        use_legacy,
    };
    Ok(WorkspaceOpen::Ready {
        sessions: runtime.list()?,
        layout: workspace.layout,
        use_legacy,
    })
}

#[tauri::command]
fn workspace_save_layout(state: State<'_, Desktop>, layout: Spaces) -> Result<(), String> {
    let mut current = state.editable_tabs()?;
    let path = state.profile()?;
    let workspace = Workspace {
        tabs: state.saved_tabs()?,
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
    state.runtime()?.list()
}
#[tauri::command]
fn session_subscribe(state: State<'_, Desktop>, channel: Channel<Event>) {
    *state.subscription.lock().unwrap() = Some(channel);
}
#[tauri::command]
fn session_creation_folder(state: State<'_, Desktop>, id: String) -> Result<PathBuf, String> {
    state.runtime()?.call(Request::CreationFolder(id))
}
#[tauri::command]
fn session_create(
    state: State<'_, Desktop>,
    cwd: Option<PathBuf>,
    agent: Option<Agent>,
) -> Result<Session, String> {
    if agent == Some(Agent::Custom) {
        return Err("Select a launcher profile to start a custom session.".into());
    }
    let current = state.editable_tabs()?;
    let session: Session = state.runtime()?.call(Request::Create(
        cwd.unwrap_or_else(start_folder),
        agent.unwrap_or(Agent::Shell),
    ))?;
    state.save_tabs(&current)?;
    Ok(session)
}
#[tauri::command]
fn session_launch_profile(
    state: State<'_, Desktop>,
    cwd: Option<PathBuf>,
    id: String,
) -> Result<Session, String> {
    let current = state.editable_tabs()?;
    let profile = state.preferences()?.launcher_profile(&id)?;
    let path = resolve_profile_executable(&profile.executable)?;
    let session: Session = state.runtime()?.call(Request::CreateCustom(
        cwd.unwrap_or_else(start_folder),
        profile.name,
        path,
        profile.args,
    ))?;
    if let Err(error) = state.save_tabs(&current) {
        let _ = state.runtime()?.call::<bool>(Request::Close(session.id));
        return Err(error);
    }
    Ok(session)
}
#[tauri::command]
fn supports_saved_terminal_output() -> bool {
    cfg!(target_os = "linux")
}
#[cfg(target_os = "linux")]
#[tauri::command]
fn terminal_output_settings(state: State<'_, Desktop>) -> Result<OutputSettings, String> {
    state.runtime()?.call(Request::OutputSettings)
}
#[cfg(target_os = "linux")]
#[tauri::command]
fn configure_terminal_output(
    state: State<'_, Desktop>,
    settings: OutputSettings,
) -> Result<(), String> {
    state.runtime()?.call(Request::ConfigureOutput(settings))
}
#[cfg(target_os = "linux")]
#[tauri::command]
fn clear_saved_terminal_output(state: State<'_, Desktop>) -> Result<(), String> {
    state.runtime()?.call(Request::ClearSavedOutput)
}
#[cfg(target_os = "linux")]
#[tauri::command]
fn previous_terminal_output(
    state: State<'_, Desktop>,
    id: String,
) -> Result<Option<String>, String> {
    let runtime = state.runtime()?;
    if !runtime.supports_saved_output() {
        return Ok(None);
    }
    runtime.call(Request::PreviousOutput(id))
}
#[tauri::command]
fn session_snapshot(state: State<'_, Desktop>, id: String) -> Result<Snapshot, String> {
    state.runtime()?.snapshot(id)
}
#[tauri::command]
fn session_input(state: State<'_, Desktop>, id: String, data: String) -> Result<(), String> {
    state.runtime()?.call(Request::Input(id, data))
}
#[tauri::command]
fn session_resize(
    state: State<'_, Desktop>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.runtime()?.call(Request::Resize(id, cols, rows))
}
#[tauri::command]
fn session_stop(state: State<'_, Desktop>, id: String) -> Result<(), String> {
    state.runtime()?.call(Request::Stop(id))
}
#[tauri::command]
fn session_close(state: State<'_, Desktop>, id: String) -> Result<bool, String> {
    let current = state.editable_tabs()?;
    let closed: bool = state.runtime()?.call(Request::Close(id))?;
    state.save_tabs(&current)?;
    Ok(closed)
}
#[tauri::command]
fn session_restart(state: State<'_, Desktop>, id: String) -> Result<Session, String> {
    state.runtime()?.call(Request::Restart(id))
}
#[tauri::command]
fn session_resume_claude(state: State<'_, Desktop>, id: String) -> Result<Session, String> {
    let current = state.editable_tabs()?;
    let session = state.runtime()?.call(Request::ResumeClaude(id))?;
    state.save_tabs(&current)?;
    Ok(session)
}
#[tauri::command]
fn session_open_regular_shell(state: State<'_, Desktop>, id: String) -> Result<Session, String> {
    let current = state.editable_tabs()?;
    let session = state.runtime()?.call(Request::OpenRegularShell(id))?;
    state.save_tabs(&current)?;
    Ok(session)
}
#[tauri::command]
fn session_rename(state: State<'_, Desktop>, id: String, name: String) -> Result<Session, String> {
    let current = state.editable_tabs()?;
    let session: Session = state.runtime()?.call(Request::Rename(id, name))?;
    state.save_tabs(&current)?;
    Ok(session)
}

fn clipboard<T>(
    clipboard: &Mutex<Option<arboard::Clipboard>>,
    action: impl FnOnce(&mut arboard::Clipboard) -> Result<T, arboard::Error>,
) -> Result<T, String> {
    let mut entry = clipboard.lock().map_err(|e| e.to_string())?;
    if entry.is_none() {
        *entry = Some(arboard::Clipboard::new().map_err(|e| e.to_string())?);
    }
    action(entry.as_mut().unwrap()).map_err(|e| e.to_string())
}
#[tauri::command]
fn read_clipboard(state: State<'_, Desktop>) -> Result<String, String> {
    clipboard(&state.clipboard, arboard::Clipboard::get_text)
}
#[tauri::command]
fn write_clipboard(state: State<'_, Desktop>, text: String) -> Result<(), String> {
    clipboard(&state.clipboard, |clipboard| clipboard.set_text(text))
}

#[derive(Clone, serde::Deserialize, Serialize)]
struct AgentNotificationTarget {
    id: String,
    generation: u64,
}

#[tauri::command]
async fn notify_agent_waiting(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    id: String,
    generation: u64,
    language: String,
) -> Result<(), String> {
    if !state.runtime()?.list()?.iter().any(|session| {
        session.id == id
            && session.generation == generation
            && session.status == Status::Running
            && session.activity == Some(Activity::Waiting)
    }) {
        return Ok(());
    }
    let message = match language.as_str() {
        "id" => "Agen menunggu masukan.",
        "zh" => "有智能体正在等待输入。",
        _ => "An agent is waiting for input.",
    };
    // Only fixed application copy is shown: never a session name, path, prompt or output.
    window
        .notification()
        .builder()
        .title("Shumora")
        .body(message)
        .extra("agentTarget", AgentNotificationTarget { id, generation })
        .show()
        .map_err(|error| error.to_string())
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

fn run_theme_cli(command: themes::CliCommand) -> Result<(), String> {
    let dir = themes::themes_dir();
    match command {
        themes::CliCommand::Help => {
            println!("{}", themes::cli_help());
            Ok(())
        }
        themes::CliCommand::List => {
            let installed = themes::list_installed(&dir)?;
            if installed.is_empty() {
                println!("No theme extensions installed.");
            } else {
                for theme in installed {
                    let mode = match theme.mode {
                        themes::ThemeMode::Dark => "dark",
                        themes::ThemeMode::Light => "light",
                    };
                    println!("{}  {} (v{}, {})", theme.id, theme.name, theme.version, mode);
                }
            }
            Ok(())
        }
        themes::CliCommand::Remove(id) => {
            if themes::remove_theme(&dir, &id)? {
                println!("Removed theme '{id}'.");
                Ok(())
            } else {
                Err(format!("Theme '{id}' is not installed."))
            }
        }
        themes::CliCommand::Install(spec) => {
            let client = themes::remote::client()?;
            let theme =
                tauri::async_runtime::block_on(themes::remote::install(&client, &dir, &spec))?;
            println!(
                "Installed theme '{}' ({}) v{} to {}",
                theme.name,
                theme.id,
                theme.version,
                dir.join(&theme.id).display()
            );
            Ok(())
        }
    }
}

fn app_navigation(url: &tauri::Url) -> bool {
    #[cfg(windows)]
    let (scheme, host) = ("http", "tauri.localhost");
    #[cfg(not(windows))]
    let (scheme, host) = ("tauri", "localhost");
    url.scheme() == scheme && url.host_str() == Some(host) && url.port().is_none()
        && url.username().is_empty() && url.password().is_none()
}

fn main() {
    #[cfg(unix)]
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
    #[cfg(target_os = "linux")]
    if env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new(runtime::RUNTIME_ARG)) {
        let profile = env::args_os().nth(2).expect("terminal workspace path");
        rustix::process::setsid().expect("detach terminal runtime");
        // Keep only a close-on-exec copy of the inherited listener. Terminal
        // children must never keep the endpoint alive after the owner quits.
        let listener = std::io::stdin()
            .as_fd()
            .try_clone_to_owned()
            .expect("terminal listener");
        rustix::stdio::dup2_stdin(std::fs::File::open("/dev/null").expect("open /dev/null"))
            .expect("release inherited listener");
        runtime::serve(
            UnixListener::from(listener),
            Path::new(&profile),
            Sessions::new(launch, 512_000),
        )
        .expect("serve terminal workspace");
        return;
    }
    match themes::parse_cli_args(env::args().skip(1)) {
        Ok(Some(command)) => {
            if let Err(error) = run_theme_cli(command) {
                eprintln!("Error: {error}");
                std::process::exit(1);
            }
            return;
        }
        Err(error) => {
            eprintln!("Error: {error}");
            std::process::exit(2);
        }
        Ok(None) => {}
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(Desktop {
            sessions: OnceLock::new(),
            subscription: Arc::default(),
            clipboard: Mutex::default(),
            preferences: OnceLock::new(),
            confirming_close: AtomicBool::new(false),
            git_writes: Mutex::default(),
            #[cfg(unix)]
            askpass: Arc::default(),
            workspace: Mutex::default(),
            router: Router::new().expect("initialize local 9router client"),
            gallery_client: package_remote::client().expect("initialize package client"),
            theme_client: themes::remote::client().expect("initialize theme client"),
            #[cfg(target_os = "linux")]
            cache: ToolCache::new(
                env::var_os("XDG_CACHE_HOME")
                    .map(PathBuf::from)
                    .filter(|path| path.is_absolute())
                    .unwrap_or_else(|| start_folder().join(".cache")),
            ),
        })
        .setup(|app| {
            let handle = app.handle().clone();
            app.notification().on_action(move |action| {
                if action.action_id() != "tap" {
                    return;
                }
                if let Some(target) = action
                    .notification()
                    .and_then(|note| note.extra().get("agentTarget"))
                    .and_then(|target| serde_json::from_value::<AgentNotificationTarget>(target.clone()).ok())
                    && let Some(window) = handle.get_webview_window("main")
                {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                    let _ = window.emit("shumora-agent-notification-focus", target);
                }
            })?;
            let state = app.state::<Desktop>();
            let runtime = (|| {
                let path = app
                    .path()
                    .app_data_dir()
                    .map_err(|e| e.to_string())?
                    .join("workspace-terminals.json");
                let channel = state.subscription.clone();
                let publish = move |event| {
                    if let Some(channel) = channel.lock().unwrap().as_ref() {
                        let _ = channel.send(event);
                    }
                };
                #[cfg(target_os = "linux")]
                return Runtime::open(&path, &env::current_exe().map_err(|e| e.to_string())?, publish);
                #[cfg(not(target_os = "linux"))]
                return Runtime::open(&path, launch, publish);
            })();
            let _ = state.sessions.set(runtime);
            let preferences = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())
                .and_then(|dir| Preferences::open(&dir.join("shumora.sqlite")))
                .map(Mutex::new);
            let _ = state.preferences.set(preferences);
            let config = app
                .config()
                .app
                .windows
                .first()
                .expect("main window configuration");
            WebviewWindowBuilder::from_config(app, config)?
                .on_navigation(app_navigation)
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Resized(_) => {
                if let Ok(maximized) = window.is_maximized() {
                    let _ = window.emit("shumora-maximized", maximized);
                }
            }
            #[cfg(unix)]
            WindowEvent::Destroyed => window.state::<Desktop>().askpass.cancel_pending(),
            WindowEvent::CloseRequested { api, .. } => {
                let state = window.state::<Desktop>();
                let Ok(runtime) = state.runtime() else { return; };
                match runtime.list() {
                    Err(_) => return, // A lost runtime must not trap the desktop window.
                    Ok(tabs) if tabs.is_empty() => {
                        let _ = runtime.call::<()>(Request::Quit);
                        return;
                    }
                    Ok(_) => {}
                }
                api.prevent_close();
                if state.confirming_close.swap(true, Ordering::AcqRel) { return; }
                let window = window.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let state = window.state::<Desktop>();
                    #[cfg(target_os = "linux")]
                    {
                        const KEEP: &str = "Close window";
                        const QUIT: &str = "Quit and stop terminals";
                        let result = rfd::MessageDialog::new()
                            .set_title("Close Shumora?")
                            .set_description("Close the window to keep terminals running and reconnect when you reopen Shumora. After quitting, a runtime failure, or a reboot, previous processes cannot be reattached. Saved tabs reopen with fresh shells.")
                            .set_buttons(rfd::MessageButtons::YesNoCancelCustom(KEEP.into(), QUIT.into(), "Cancel".into()))
                            .show();
                        if let rfd::MessageDialogResult::Custom(action) = result {
                            if action == KEEP { let _ = window.destroy(); }
                            if action == QUIT {
                                match state.runtime().and_then(|runtime| runtime.call::<()>(Request::Quit)) {
                                    Ok(()) => { let _ = window.destroy(); }
                                    Err(error) => { rfd::MessageDialog::new().set_title("Could not stop terminals").set_description(error).show(); }
                                }
                            }
                        }
                    }
                    #[cfg(not(target_os = "linux"))]
                    {
                        let confirmed = rfd::MessageDialog::new()
                            .set_title("Quit Shumora?")
                            .set_description("This stops the running terminals. Saved tabs will reopen with fresh shells.")
                            .set_buttons(rfd::MessageButtons::OkCancel)
                            .show();
                        if confirmed == rfd::MessageDialogResult::Ok {
                            match state.runtime().and_then(|runtime| runtime.call::<()>(Request::Quit)) {
                                Ok(()) => { let _ = window.destroy(); }
                                Err(error) => { rfd::MessageDialog::new().set_title("Could not stop terminals").set_description(error).show(); }
                            }
                        }
                    }
                    state.confirming_close.store(false, Ordering::Release);
                });
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            agent_status,
            agent_select,
            launcher_profiles,
            save_launcher_profile,
            delete_launcher_profile,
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
            theme_catalog,
            theme_list,
            theme_install,
            theme_import_toml,
            theme_remove,
            workspace_folder,
            workspace_open,
            workspace_save_layout,
            choose_folder,
            session_list,
            import_electron_tabs,
            export_workspace_preferences,
            session_subscribe,
            notify_agent_waiting,
            session_creation_folder,
            session_create,
            session_launch_profile,
            session_snapshot,
            supports_saved_terminal_output,
            #[cfg(target_os = "linux")]
            terminal_output_settings,
            #[cfg(target_os = "linux")]
            configure_terminal_output,
            #[cfg(target_os = "linux")]
            clear_saved_terminal_output,
            #[cfg(target_os = "linux")]
            previous_terminal_output,
            session_input,
            session_resize,
            session_stop,
            session_close,
            session_restart,
            session_resume_claude,
            session_open_regular_shell,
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

#[cfg(all(test, target_os = "macos"))]
mod macos_tests {
    use super::*;

    #[test]
    #[ignore = "requires an actual macOS desktop pasteboard"]
    fn macos_clipboard_round_trip() {
        let entry = Mutex::new(None);
        let previous = clipboard(&entry, arboard::Clipboard::get_text).ok();
        let marker = "Shumora pasteboard ✓";
        clipboard(&entry, |clipboard| clipboard.set_text(marker)).unwrap();
        let actual = clipboard(&entry, arboard::Clipboard::get_text).unwrap();
        if let Some(previous) = previous {
            clipboard(&entry, |clipboard| clipboard.set_text(previous)).unwrap();
        }
        assert_eq!(actual, marker);
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;

    #[test]
    #[ignore = "requires a real Windows desktop clipboard"]
    fn windows_clipboard_round_trip() {
        let entry = Mutex::new(None);
        let previous = clipboard(&entry, arboard::Clipboard::get_text).ok();
        let marker = "Shumora clipboard ✓";
        clipboard(&entry, |clipboard| clipboard.set_text(marker)).unwrap();
        let actual = clipboard(&entry, arboard::Clipboard::get_text).unwrap();
        if let Some(previous) = previous {
            clipboard(&entry, |clipboard| clipboard.set_text(previous)).unwrap();
        }
        assert_eq!(actual, marker);
    }

    #[test]
    fn accepts_only_the_windows_app_origin() {
        for (url, expected) in [
            ("http://tauri.localhost/", true),
            ("http://tauri.localhost:1234/", false),
            ("http://tauri.localhost.example.com/", false),
            ("http://example.com/", false),
            ("https://tauri.localhost/", false),
        ] {
            assert_eq!(app_navigation(&tauri::Url::parse(url).unwrap()), expected, "{url}");
        }
    }
}
