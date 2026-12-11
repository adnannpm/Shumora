mod activity;
use crate::{
    terminal_history::{History, decode},
    workspace_store::SavedSession,
};
pub use activity::Activity;
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, Weak,
        mpsc::{self, Receiver, SyncSender, TrySendError},
    },
    thread,
    time::Duration,
};
use uuid::Uuid;

const MAX_SESSIONS: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    Shell,
    Pi,
    OpenCode,
    Claude,
    Codex,
    Antigravity,
    Aider,
    Custom,
}
impl Agent {
    pub const HARNESSES: [Self; 6] = [
        Self::Pi,
        Self::OpenCode,
        Self::Claude,
        Self::Codex,
        Self::Antigravity,
        Self::Aider,
    ];
    pub fn executable(self) -> &'static str {
        match self {
            Self::Shell => "shell",
            Self::Pi => "pi",
            Self::OpenCode => "opencode",
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::Antigravity => "agy",
            Self::Aider => "aider",
            Self::Custom => "custom",
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Shell => "new CLI",
            Self::Pi => "Pi",
            Self::OpenCode => "OpenCode",
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
            Self::Antigravity => "Antigravity",
            Self::Aider => "Aider",
            Self::Custom => "Custom",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Running,
    Exited,
    Error,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeReference {
    pub agent: Agent,
    pub session_id: String,
}
impl ResumeReference {
    fn for_new(agent: Agent) -> Option<Self> {
        (agent == Agent::Claude).then(|| Self {
            agent,
            session_id: Uuid::new_v4().to_string(),
        })
    }

    fn claude_id(&self) -> Result<Uuid, String> {
        if self.agent != Agent::Claude {
            return Err("This saved conversation does not belong to Claude Code.".into());
        }
        Uuid::parse_str(&self.session_id)
            .ok()
            .filter(|id| !id.is_nil())
            .ok_or_else(|| "The saved Claude Code session ID is invalid.".into())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub name: String,
    pub cwd: PathBuf,
    pub agent: Agent,
    pub status: Status,
    pub generation: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume: Option<ResumeReference>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activity: Option<Activity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Snapshot {
    pub session: Session,
    pub output: String,
    pub seq: u64,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    State {
        session: Session,
    },
    Activity {
        id: String,
        generation: u64,
        activity: Option<Activity>,
    },
    Removed {
        id: String,
    },
    Data {
        id: String,
        generation: u64,
        seq: u64,
        data: String,
    },
}

struct Process {
    master: Mutex<Box<dyn MasterPty + Send>>,
    input: SyncSender<String>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
}
impl Process {
    fn terminate(&self) -> Result<(), String> {
        let mut child = self.child.lock().unwrap();
        if child.try_wait().map_err(message)?.is_none() {
            if let Err(error) = child.kill() {
                if child.try_wait().map_err(message)?.is_none() {
                    return Err(message(error));
                }
            }
            child.wait().map_err(message)?;
        }
        Ok(())
    }
}
struct Entry {
    session: Session,
    custom_command: Option<CommandBuilder>,
    output: History,
    #[cfg(target_os = "linux")]
    saved_output: crate::saved_terminal_output::PlainOutput,
    seq: u64,
    process: Option<Arc<Process>>,
}
#[derive(Default)]
struct State {
    entries: Vec<Entry>,
    #[cfg(target_os = "linux")]
    saved_output_limit: usize,
    listeners: Vec<SyncSender<Event>>,
    next_names: std::collections::HashMap<Agent, u64>,
}
impl State {
    fn entry(&mut self, id: &str) -> Result<&mut Entry, String> {
        self.entries
            .iter_mut()
            .find(|e| e.session.id == id)
            .ok_or_else(|| "Unknown session".into())
    }
    fn emit(&mut self, event: Event) {
        self.listeners
            .retain(|listener| listener.send(event.clone()).is_ok());
    }
}

type Launch = dyn Fn(Agent, &Path) -> Result<CommandBuilder, String> + Send + Sync;
pub struct Sessions {
    state: Arc<Mutex<State>>,
    lifecycle: Mutex<()>,
    launch: Box<Launch>,
    history_limit: usize,
}
fn message(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn dimensions(cols: u16, rows: u16) -> Result<PtySize, String> {
    if !(1..=1000).contains(&cols) || !(1..=1000).contains(&rows) {
        return Err("Invalid terminal dimensions".into());
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}

impl Sessions {
    pub fn new(
        launch: impl Fn(Agent, &Path) -> Result<CommandBuilder, String> + Send + Sync + 'static,
        history_limit: usize,
    ) -> Self {
        Self {
            state: Arc::default(),
            lifecycle: Mutex::default(),
            launch: Box::new(launch),
            history_limit,
        }
    }
    pub fn subscribe(&self) -> Receiver<Event> {
        let (sender, receiver) = mpsc::sync_channel(64);
        self.state.lock().unwrap().listeners.push(sender);
        receiver
    }
    pub(crate) fn disconnect_listeners(&self) {
        self.state.lock().unwrap().listeners.clear();
    }
    pub fn list(&self) -> Vec<Session> {
        self.state
            .lock()
            .unwrap()
            .entries
            .iter()
            .map(|e| e.session.clone())
            .collect()
    }
    pub fn cwd(&self, id: &str) -> Result<PathBuf, String> {
        Ok(self.state.lock().unwrap().entry(id)?.session.cwd.clone())
    }
    pub fn creation_folder(&self, id: &str) -> Result<PathBuf, String> {
        let mut state = self.state.lock().unwrap();
        let entry = state.entry(id)?;
        #[cfg(target_os = "linux")]
        if let Some(process) = &entry.process {
            use std::os::unix::fs::MetadataExt;

            let mut child = process.child.lock().unwrap();
            if let Some(pid) = child.process_id() {
                let link = PathBuf::from(format!("/proc/{pid}/cwd"));
                if let Ok(path) = std::fs::read_link(&link)
                    && let (Ok(live), Ok(named)) = (link.metadata(), path.metadata())
                    && named.is_dir()
                    && (live.dev(), live.ino()) == (named.dev(), named.ino())
                    && matches!(child.try_wait(), Ok(None))
                {
                    return Ok(path);
                }
            }
        }
        Ok(entry.session.cwd.clone())
    }
    pub fn snapshot(&self, id: &str) -> Result<Snapshot, String> {
        let mut state = self.state.lock().unwrap();
        let entry = state.entry(id)?;
        Ok(Snapshot {
            session: entry.session.clone(),
            output: entry.output.text(),
            seq: entry.seq,
            truncated: entry.output.is_truncated(),
        })
    }
    pub fn create(&self, cwd: &Path, agent: Agent) -> Result<Session, String> {
        self.create_session(cwd, agent, None)
    }
    pub fn create_custom(
        &self,
        cwd: &Path,
        name: String,
        command: CommandBuilder,
    ) -> Result<Session, String> {
        self.create_session(cwd, Agent::Custom, Some((name, command)))
    }
    fn create_session(
        &self,
        cwd: &Path,
        agent: Agent,
        custom: Option<(String, CommandBuilder)>,
    ) -> Result<Session, String> {
        let _gate = self.lifecycle.lock().unwrap();
        let cwd = cwd.canonicalize().map_err(message)?;
        if !cwd.is_dir() {
            return Err("Working directory is not a folder".into());
        }
        let id = Uuid::new_v4().to_string();
        {
            let mut state = self.state.lock().unwrap();
            if state.entries.len() >= MAX_SESSIONS {
                return Err("Maximum of 32 terminal sessions".into());
            }
            let (name, custom_command) = match custom {
                Some((name, command)) => (name, Some(command)),
                None if agent == Agent::Shell => (agent.label().into(), None),
                None => {
                    let count = state.next_names.entry(agent).or_default();
                    *count += 1;
                    (format!("{} {}", agent.label(), count), None)
                }
            };
            state.entries.push(Entry {
                session: Session {
                    id: id.clone(),
                    name,
                    cwd,
                    agent,
                    status: Status::Exited,
                    generation: 0,
                    resume: ResumeReference::for_new(agent),
                    activity: None,
                    error: None,
                    exit_code: None,
                },
                custom_command,
                output: History::new(self.history_limit),
                #[cfg(target_os = "linux")]
                saved_output: Default::default(),
                seq: 0,
                process: None,
            });
        }
        self.start(&id, false)
    }
    pub fn restore(&self, tabs: Vec<SavedSession>) -> Result<(), String> {
        let _gate = self.lifecycle.lock().unwrap();
        {
            let state = self.state.lock().unwrap();
            if !state.entries.is_empty() || tabs.len() > MAX_SESSIONS {
                return Err("Invalid workspace restoration".into());
            }
        }
        for tab in tabs {
            let id = tab.id.clone();
            let waiting_for_choice = tab.resume.is_some();
            {
                let mut state = self.state.lock().unwrap();
                state.entries.push(Entry {
                    session: Session {
                        id: id.clone(),
                        name: tab.name,
                        cwd: tab.cwd,
                        agent: Agent::Shell,
                        status: Status::Exited,
                        generation: 0,
                        resume: tab.resume,
                        activity: None,
                        error: None,
                        exit_code: None,
                    },
                    custom_command: None,
                    output: History::new(self.history_limit),
                    #[cfg(target_os = "linux")]
                    saved_output: Default::default(),
                    seq: 0,
                    process: None,
                });
            }
            // Existing shell-only tabs keep restoring normally. A saved agent
            // conversation is inert until the user chooses Resume or Open shell.
            if !waiting_for_choice {
                self.start(&id, false)?;
            }
        }
        Ok(())
    }
    fn start(&self, id: &str, resuming: bool) -> Result<Session, String> {
        let (agent, cwd, custom_command, resume) = {
            let mut state = self.state.lock().unwrap();
            let entry = state.entry(id)?;
            (
                entry.session.agent,
                entry.session.cwd.clone(),
                entry.custom_command.clone(),
                entry.session.resume.clone(),
            )
        };
        let spawned = (|| {
            if !cwd.is_dir() {
                return Err("Working directory is not a folder".into());
            }
            let mut command = match custom_command {
                Some(mut command) => {
                    command.cwd(&cwd);
                    command
                }
                None => (self.launch)(agent, &cwd)?,
            };
            if let (Agent::Claude, Some(reference)) = (agent, resume) {
                let id = reference.claude_id()?.to_string();
                command.args([
                    if resuming { "--resume" } else { "--session-id" },
                    id.as_str(),
                ]);
            }
            let pair = native_pty_system()
                .openpty(dimensions(100, 30)?)
                .map_err(message)?;
            let reader = pair.master.try_clone_reader().map_err(message)?;
            let mut writer = pair.master.take_writer().map_err(message)?;
            let child = pair.slave.spawn_command(command).map_err(message)?;
            // Queue input in arrival order rather than blocking the GUI on a PTY write.
            let (input, queued) = mpsc::sync_channel::<String>(64);
            thread::spawn(move || {
                for data in queued {
                    if writer.write_all(data.as_bytes()).is_err() {
                        break;
                    }
                }
            });
            Ok::<_, String>((
                reader,
                Arc::new(Process {
                    master: Mutex::new(pair.master),
                    input,
                    child: Mutex::new(child),
                }),
            ))
        })();
        let mut state = self.state.lock().unwrap();
        let entry = state.entry(id)?;
        entry.output = History::new(self.history_limit);
        entry.seq = 0;
        entry.session.generation += 1;
        entry.session.activity = None;
        entry.session.exit_code = None;
        let session = match spawned {
            Ok((reader, process)) => {
                entry.session.status = Status::Running;
                entry.session.error = None;
                entry.process = Some(process.clone());
                let session = entry.session.clone();
                state.emit(Event::State {
                    session: session.clone(),
                });
                let weak = Arc::downgrade(&self.state);
                let worker_session = session.clone();
                thread::spawn(move || pump(weak, process, worker_session, reader, resuming));
                return Ok(session);
            }
            Err(error) => {
                entry.session.status = Status::Error;
                entry.session.error = Some(error);
                entry.session.clone()
            }
        };
        state.emit(Event::State {
            session: session.clone(),
        });
        Ok(session)
    }
    pub fn input(&self, id: &str, data: &str) -> Result<(), String> {
        if data.encode_utf16().count() > 65_536 {
            return Err("Invalid terminal input".into());
        }
        let process = self
            .state
            .lock()
            .unwrap()
            .entry(id)
            .ok()
            .and_then(|entry| entry.process.clone());
        if let Some(process) = process {
            if let Err(TrySendError::Full(_)) = process.input.try_send(data.to_owned()) {
                return Err("Terminal input queue is full".into());
            }
        }
        Ok(())
    }
    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let size = dimensions(cols, rows)?;
        let process = self
            .state
            .lock()
            .unwrap()
            .entry(id)
            .ok()
            .and_then(|entry| entry.process.clone());
        if let Some(process) = process {
            process
                .master
                .lock()
                .unwrap()
                .resize(size)
                .map_err(message)?;
        }
        Ok(())
    }
    pub fn rename(&self, id: &str, name: &str) -> Result<Session, String> {
        let name = name.trim();
        if name.is_empty()
            || name.encode_utf16().count() > 120
            || name.bytes().any(|b| b < 32 || b == 127)
        {
            return Err("Invalid session name".into());
        }
        let mut state = self.state.lock().unwrap();
        let entry = state.entry(id)?;
        entry.session.name = name.to_owned();
        let session = entry.session.clone();
        state.emit(Event::State {
            session: session.clone(),
        });
        Ok(session)
    }
    fn stop_locked(&self, id: &str) -> Result<(), String> {
        let process = self.state.lock().unwrap().entry(id)?.process.clone();
        let Some(process) = process else {
            return Ok(());
        };
        process.terminate()?;
        let mut state = self.state.lock().unwrap();
        let entry = state.entry(id)?;
        if entry.process.take().is_some() {
            entry.session.status = Status::Exited;
            let session = entry.session.clone();
            state.emit(Event::State { session });
        }
        Ok(())
    }
    pub fn stop(&self, id: &str) -> Result<(), String> {
        let _gate = self.lifecycle.lock().unwrap();
        self.stop_locked(id)
    }
    pub fn restart(&self, id: &str) -> Result<Session, String> {
        let _gate = self.lifecycle.lock().unwrap();
        {
            let mut state = self.state.lock().unwrap();
            let entry = state.entry(id)?;
            if entry.process.is_none() && entry.session.resume.is_some() {
                return Err("Choose Resume Claude Code or Open shell for this saved tab.".into());
            }
        }
        self.stop_locked(id)?;
        {
            let mut state = self.state.lock().unwrap();
            let entry = state.entry(id)?;
            entry.session.resume = ResumeReference::for_new(entry.session.agent);
        }
        self.start(id, false)
    }

    pub fn resume_claude(&self, id: &str) -> Result<Session, String> {
        let _gate = self.lifecycle.lock().unwrap();
        {
            let mut state = self.state.lock().unwrap();
            let entry = state.entry(id)?;
            if entry.process.is_some()
                || !matches!(entry.session.agent, Agent::Shell | Agent::Claude)
            {
                return Err("This tab cannot resume a Claude Code conversation.".into());
            }
            let conversation = entry
                .session
                .resume
                .as_ref()
                .ok_or("This tab has no saved Claude Code conversation.")?
                .claude_id()?;
            if !entry.session.cwd.is_dir() {
                return Err("The original working directory is unavailable. You can open a regular shell instead.".into());
            }
            if state.entries.iter().any(|other| {
                other.session.id != id
                    && other.process.is_some()
                    && other
                        .session
                        .resume
                        .as_ref()
                        .and_then(|reference| reference.claude_id().ok())
                        == Some(conversation)
            }) {
                return Err("This Claude Code conversation is already open in another tab.".into());
            }
            let entry = state.entry(id)?;
            entry.session.agent = Agent::Claude;
        }
        self.start(id, true)
    }

    pub fn open_regular_shell(&self, id: &str) -> Result<Session, String> {
        let _gate = self.lifecycle.lock().unwrap();
        {
            let mut state = self.state.lock().unwrap();
            let entry = state.entry(id)?;
            if entry.process.is_some() || entry.session.resume.is_none() {
                return Err("This tab is not waiting to resume a conversation.".into());
            }
            if !entry.session.cwd.is_dir() {
                entry.session.cwd = std::env::var_os("HOME")
                    .map(PathBuf::from)
                    .filter(|path| path.is_absolute() && path.is_dir())
                    .unwrap_or_else(std::env::temp_dir);
            }
            entry.session.agent = Agent::Shell;
            entry.session.resume = None;
        }
        self.start(id, false)
    }

    pub fn close(&self, id: &str) -> Result<bool, String> {
        let _gate = self.lifecycle.lock().unwrap();
        if self.state.lock().unwrap().entry(id).is_err() {
            return Ok(true);
        }
        self.stop_locked(id)?;
        let mut state = self.state.lock().unwrap();
        state.entries.retain(|entry| entry.session.id != id);
        state.emit(Event::Removed { id: id.to_owned() });
        Ok(true)
    }
    #[cfg(target_os = "linux")]
    pub(crate) fn set_saved_output_limit(&self, limit: usize, clear: bool) {
        let mut state = self.state.lock().unwrap();
        state.saved_output_limit = limit;
        for entry in &mut state.entries {
            entry.saved_output.resize(if clear { 0 } else { limit });
        }
    }
    #[cfg(target_os = "linux")]
    pub(crate) fn saved_output(&self) -> std::collections::BTreeMap<String, String> {
        self.state
            .lock()
            .unwrap()
            .entries
            .iter()
            .map(|entry| (entry.session.id.clone(), entry.saved_output.text()))
            .collect()
    }
    pub fn shutdown(&self) {
        let _gate = self.lifecycle.lock().unwrap();
        for session in self.list() {
            let _ = self.stop_locked(&session.id);
        }
    }
}
impl Drop for Sessions {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn pump(
    state: Weak<Mutex<State>>,
    process: Arc<Process>,
    session: Session,
    mut reader: Box<dyn Read + Send>,
    resuming: bool,
) {
    let mut parser = activity::Parser::default();
    let mut raw = [0; 8192];
    let mut pending = Vec::with_capacity(raw.len() + 3);
    loop {
        let count = match reader.read(&mut raw) {
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => 0,
        };
        let mut reports = Vec::new();
        let queried = parser.feed(&raw[..count], &mut pending, |activity| {
            reports.push(activity)
        });
        if count == 0 {
            parser.finish(&mut pending);
        }
        let data = decode(&mut pending, count == 0);
        if !data.is_empty() || !reports.is_empty() || queried {
            let Some(state) = state.upgrade() else {
                return;
            };
            let mut state = state.lock().unwrap();
            #[cfg(target_os = "linux")]
            let saved_output_limit = state.saved_output_limit;
            let Ok(entry) = state.entry(&session.id) else {
                return;
            };
            if !entry
                .process
                .as_ref()
                .is_some_and(|active| Arc::ptr_eq(active, &process))
            {
                return;
            }
            if queried {
                // Fixed capability reply, independent of all producer-provided fields.
                let _ = process
                    .input
                    .try_send("\x1b]7501;?:states=idle,working,blocked,done,error\x1b\\".into());
            }
            reports.retain(|activity| {
                let changed = entry.session.activity != *activity;
                entry.session.activity = *activity;
                changed
            });
            if !data.is_empty() {
                entry.output.push(&data);
                #[cfg(target_os = "linux")]
                entry.saved_output.record(&data, saved_output_limit);
                entry.seq += 1;
                let seq = entry.seq;
                state.emit(Event::Data {
                    id: session.id.clone(),
                    generation: session.generation,
                    seq,
                    data,
                });
            }
            for activity in reports {
                state.emit(Event::Activity {
                    id: session.id.clone(),
                    generation: session.generation,
                    activity,
                });
            }
        }
        if count == 0 {
            break;
        }
    }
    // Publish exit only after draining final output; never wait while holding state.
    let code = loop {
        let status = process.child.lock().unwrap().try_wait();
        match status {
            Ok(Some(status)) => break Some(status.exit_code()),
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(_) => break None,
        }
    };
    if let Some(state) = state.upgrade() {
        let mut state = state.lock().unwrap();
        if let Ok(entry) = state.entry(&session.id) {
            if entry
                .process
                .as_ref()
                .is_some_and(|active| Arc::ptr_eq(active, &process))
            {
                entry.process = None;
                entry.session.status = Status::Exited;
                entry.session.exit_code = code;
                if resuming && code.is_some_and(|code| code != 0) {
                    entry.session.error = Some(
                        "Claude Code could not resume this conversation. Check the terminal message or open a regular shell.".into(),
                    );
                }
                let session = entry.session.clone();
                state.emit(Event::State { session });
            }
        }
    }
}
