//! Per-profile Linux PTY owner. The desktop passes a bound Unix listener to a
//! headless copy of itself. Only this process owns Sessions (and their PTYs).
use crate::{
    saved_terminal_output::{OutputArchive, OutputSettings},
    sessions::{Agent, Event, Session, Sessions, Snapshot},
    themes,
    workspace_store::{self, LoadedProfile, SavedSession, Workspace},
};
use portable_pty::CommandBuilder;
use rustix::{
    net::{
        AddressFamily, RecvAncillaryBuffer, RecvAncillaryMessage, RecvFlags, SendAncillaryBuffer,
        SendAncillaryMessage, SendFlags, SocketType, recvmsg, sendmsg,
        sockopt::{socket_domain, socket_peercred, socket_type},
    },
    process::geteuid,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{
    fs::{self, File, OpenOptions},
    io::{self, IoSlice, IoSliceMut, Read, Write},
    mem::MaybeUninit,
    net::Shutdown,
    os::{
        fd::{AsFd, AsRawFd, OwnedFd},
        unix::{
            fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt},
            net::{UnixListener, UnixStream},
        },
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

const VERSION: u8 = 1;
const SAVED_OUTPUT_CAPABILITY: &str = "shumora:saved-terminal-output-v1";
const MAX_REQUEST: usize = 1024 * 1024;
// A 512,000 UTF-16-unit snapshot can expand sixfold when JSON-escaped.
const MAX_RESPONSE: usize = 4 * 1024 * 1024;
pub const RUNTIME_ARG: &str = "--shumora-pty-owner";
const LOST: &str = "The terminal runtime disconnected. Reopen Shumora to reconnect. If the runtime stopped, previous processes cannot be reattached.";

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn write_frame(stream: &mut UnixStream, value: &impl Serialize, limit: usize) -> io::Result<()> {
    let bytes = serde_json::to_vec(value)?;
    if bytes.len() > limit {
        return Err(io::Error::other("Terminal message is too large"));
    }
    stream.write_all(&(bytes.len() as u32).to_be_bytes())?;
    stream.write_all(&bytes)
}

fn read_frame<T: DeserializeOwned>(stream: &mut UnixStream, limit: usize) -> io::Result<T> {
    let mut size = [0; 4];
    stream.read_exact(&mut size)?;
    let size = u32::from_be_bytes(size) as usize;
    if size > limit {
        return Err(io::Error::other("Terminal message is too large"));
    }
    let mut bytes = vec![0; size];
    stream.read_exact(&mut bytes)?;
    Ok(serde_json::from_slice(&bytes)?)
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
    OutputSettings,
    ConfigureOutput(OutputSettings),
    ClearSavedOutput,
    PreviousOutput(String),
}

fn dispatch(
    sessions: &Sessions,
    profile: &Path,
    archive: &Mutex<OutputArchive>,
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
        // Saved tab IDs cannot be empty. Probe with a request old owners already
        // understand instead of sending a new enum variant to their socket.
        Request::Cwd(id) if id.is_empty() => Ok(Value::String(SAVED_OUTPUT_CAPABILITY.into())),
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
            #[cfg(unix)]
            if let Ok(exe) = std::env::current_exe() {
                let bin_dir = themes::cli_bin_dir();
                if themes::ensure_cli_shim(&bin_dir, &exe).is_ok() {
                    let path = themes::prepend_path(std::env::var_os("PATH").as_deref(), &bin_dir);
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
        Request::Restart(id) => {
            let session = sessions.restart(&id)?;
            save()?;
            serde_json::to_value(session).map_err(message)
        }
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
            let mut archive = archive.lock().unwrap();
            archive.forget(&id);
            let _ = archive.checkpoint(sessions.saved_output());
            save()?;
            Ok(Value::Bool(closed))
        }
        Request::Quit => {
            for session in sessions.list() {
                sessions.stop(&session.id)?;
            }
            let _ = archive.lock().unwrap().checkpoint(sessions.saved_output());
            Ok(Value::Null)
        }
        Request::OutputSettings => {
            serde_json::to_value(archive.lock().unwrap().settings()).map_err(message)
        }
        Request::ConfigureOutput(settings) => {
            let mut archive = archive.lock().unwrap();
            let result = archive.configure(settings);
            let limit = archive.settings().bytes();
            sessions.set_saved_output_limit(limit, limit == 0);
            result?;
            let _ = archive.checkpoint(sessions.saved_output());
            Ok(Value::Null)
        }
        Request::ClearSavedOutput => {
            let mut archive = archive.lock().unwrap();
            sessions.set_saved_output_limit(archive.settings().bytes(), true);
            archive.clear()?;
            Ok(Value::Null)
        }
        Request::PreviousOutput(id) => {
            // Do not expose stale records for a pane that is not in this runtime.
            sessions.cwd(&id)?;
            serde_json::to_value(archive.lock().unwrap().previous(&id)).map_err(message)
        }
    }
}

// Pass the output stream over the authenticated control connection. This keeps
// output independent of replies without a second listening endpoint.
fn send_events_socket(control: &UnixStream, events: &UnixStream) -> io::Result<()> {
    let mut space = [MaybeUninit::uninit(); rustix::cmsg_space!(ScmRights(1))];
    let mut ancillary = SendAncillaryBuffer::new(&mut space);
    let fds = [events.as_fd()];
    if !ancillary.push(SendAncillaryMessage::ScmRights(&fds)) {
        return Err(io::Error::other("Cannot attach terminal stream"));
    }
    sendmsg(
        control,
        &[IoSlice::new(&[VERSION])],
        &mut ancillary,
        SendFlags::NOSIGNAL,
    )?;
    Ok(())
}

fn receive_events_socket(control: &UnixStream) -> io::Result<UnixStream> {
    let credentials = socket_peercred(control)?;
    if credentials.uid != geteuid() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let mut space = [MaybeUninit::uninit(); rustix::cmsg_space!(ScmRights(1))];
    let mut ancillary = RecvAncillaryBuffer::new(&mut space);
    let mut version = [0];
    recvmsg(
        control,
        &mut [IoSliceMut::new(&mut version)],
        &mut ancillary,
        RecvFlags::CMSG_CLOEXEC,
    )?;
    if version != [VERSION] {
        return Err(io::Error::other("Incompatible terminal runtime"));
    }
    for msg in ancillary.drain() {
        if let RecvAncillaryMessage::ScmRights(mut fds) = msg {
            if let Some(fd) = fds.next() {
                if socket_domain(&fd)? != AddressFamily::UNIX
                    || socket_type(&fd)? != SocketType::STREAM
                    || socket_peercred(&fd)?.uid != geteuid()
                {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
                return Ok(UnixStream::from(fd));
            }
        }
    }
    Err(io::Error::other("Missing terminal event stream"))
}

pub fn serve(listener: UnixListener, profile: &Path, sessions: Sessions) -> io::Result<()> {
    if socket_domain(&listener)? != AddressFamily::UNIX {
        return Err(io::Error::other(
            "The terminal owner requires a Unix socket",
        ));
    }
    let archive = Arc::new(Mutex::new(OutputArchive::open(profile)));
    let sessions = Arc::new(sessions);
    sessions.set_saved_output_limit(archive.lock().unwrap().settings().bytes(), false);
    let weak_archive = Arc::downgrade(&archive);
    let weak_sessions = Arc::downgrade(&sessions);
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_secs(5));
            let (Some(archive), Some(sessions)) = (weak_archive.upgrade(), weak_sessions.upgrade())
            else {
                return;
            };
            let mut archive = archive.lock().unwrap();
            if archive.settings().enabled {
                let output = sessions.saved_output();
                // A reconnect or unresolved workspace recovery must not erase stored output.
                if !output.is_empty() {
                    let _ = archive.checkpoint(output);
                }
            }
        }
    });
    for connection in listener.incoming() {
        let mut control = connection?;
        if serve_window(&mut control, profile, &sessions, &archive).unwrap_or(false) {
            // A subsequent desktop must see the old listener closed before Quit returns.
            drop(listener);
            write_frame(&mut control, &Ok::<(), String>(()), MAX_RESPONSE)?;
            return Ok(());
        }
    }
    Ok(())
}

fn serve_window(
    control: &mut UnixStream,
    profile: &Path,
    sessions: &Sessions,
    archive: &Mutex<OutputArchive>,
) -> io::Result<bool> {
    control.set_read_timeout(Some(Duration::from_secs(5)))?;
    let mut output = receive_events_socket(control)?;
    control.set_read_timeout(None)?;
    output.set_write_timeout(Some(Duration::from_secs(5)))?;
    let abort = control.try_clone()?;
    let cancel = output.try_clone()?;
    let events = sessions.subscribe();
    let writer = thread::spawn(move || {
        for event in events {
            if write_frame(&mut output, &event, MAX_RESPONSE).is_err() {
                let _ = abort.shutdown(Shutdown::Read);
                break;
            }
        }
    });

    let mut quit = false;
    while let Ok(request) = read_frame::<Request>(control, MAX_REQUEST) {
        let quitting = matches!(request, Request::Quit);
        let result = dispatch(sessions, profile, archive, request);
        quit = quitting && result.is_ok();
        if quit {
            break;
        }
        if write_frame(control, &result, MAX_RESPONSE).is_err() {
            break;
        }
    }
    let _ = cancel.shutdown(Shutdown::Both);
    sessions.disconnect_listeners();
    let _ = writer.join();
    Ok(quit)
}

pub struct Runtime {
    control: Mutex<UnixStream>,
    _window_lock: File,
    profile: PathBuf,
    saved_output_supported: bool,
}

impl Runtime {
    pub fn open(
        profile: &Path,
        executable: &Path,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<Self, String> {
        let parent = profile.parent().ok_or("Missing workspace directory")?;
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(parent)
            .map_err(message)?;
        let profile_dir = fs::metadata(parent).map_err(message)?;
        if profile_dir.uid() != geteuid().as_raw() || profile_dir.mode() & 0o022 != 0 {
            return Err(
                "The workspace directory must be owned by your user and writable only by you"
                    .into(),
            );
        }
        let dir_path = parent.join("terminal-runtime");
        match fs::DirBuilder::new().mode(0o700).create(&dir_path) {
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(message(e)),
            _ => {}
        }
        let flags = rustix::fs::OFlags::DIRECTORY | rustix::fs::OFlags::NOFOLLOW;
        let directory = OpenOptions::new()
            .read(true)
            .custom_flags(flags.bits() as i32)
            .open(dir_path)
            .map_err(message)?;
        let meta = directory.metadata().map_err(message)?;
        if meta.uid() != geteuid().as_raw() || meta.mode() & 0o077 != 0 {
            return Err("The terminal runtime directory must be private to your user".into());
        }
        // Bind relative to a pinned directory without exceeding sockaddr_un.sun_path.
        let dir = PathBuf::from(format!("/proc/self/fd/{}", directory.as_raw_fd()));
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .mode(0o600)
            .custom_flags(rustix::fs::OFlags::NOFOLLOW.bits() as i32)
            .open(dir.join("window.lock"))
            .map_err(message)?;
        lock.try_lock().map_err(|e| format!("Could not attach this window. Another Shumora window may be using this workspace: {e}"))?;
        let socket = dir.join("sessions.sock");
        let control = match UnixStream::connect(&socket) {
            Ok(stream) => stream,
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                ) =>
            {
                if let Ok(meta) = fs::symlink_metadata(&socket) {
                    if !meta.file_type().is_socket() {
                        return Err("Unexpected file at the terminal socket path".into());
                    }
                    fs::remove_file(&socket).map_err(message)?;
                }
                let listener = UnixListener::bind(&socket).map_err(message)?;
                fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).map_err(message)?;
                let mut child = Command::new(executable)
                    .arg(RUNTIME_ARG)
                    .arg(profile)
                    .stdin(Stdio::from(OwnedFd::from(listener)))
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .map_err(message)?;
                thread::spawn(move || {
                    let _ = child.wait();
                });
                UnixStream::connect(&socket).map_err(message)?
            }
            Err(e) => return Err(message(e)),
        };
        Self::attach(profile, control, lock, on_event)
    }

    fn attach(
        profile: &Path,
        control: UnixStream,
        lock: File,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<Self, String> {
        if socket_peercred(&control).map_err(message)?.uid != geteuid() {
            return Err("Unexpected terminal runtime owner".into());
        }
        control
            .set_read_timeout(Some(Duration::from_secs(30)))
            .map_err(message)?;
        control
            .set_write_timeout(Some(Duration::from_secs(30)))
            .map_err(message)?;
        let (mut events, output) = UnixStream::pair().map_err(message)?;
        send_events_socket(&control, &output).map_err(message)?;
        thread::spawn(move || {
            while let Ok(event) = read_frame(&mut events, MAX_RESPONSE) {
                on_event(event);
            }
        });
        let mut runtime = Self {
            control: Mutex::new(control),
            _window_lock: lock,
            profile: profile.to_owned(),
            saved_output_supported: false,
        };
        runtime.call::<()>(Request::Open)?;
        runtime.saved_output_supported = runtime
            .call::<String>(Request::Cwd(String::new()))
            .is_ok_and(|value| value == SAVED_OUTPUT_CAPABILITY);
        Ok(runtime)
    }

    pub fn supports_saved_output(&self) -> bool {
        self.saved_output_supported
    }

    pub fn call<T: DeserializeOwned>(&self, request: Request) -> Result<T, String> {
        if !self.saved_output_supported
            && matches!(
                request,
                Request::OutputSettings
                    | Request::ConfigureOutput(_)
                    | Request::ClearSavedOutput
                    | Request::PreviousOutput(_)
            )
        {
            return Err(
                "Quit and stop terminals, then reopen Shumora to enable saved output".into(),
            );
        }
        let mut stream = self.control.lock().map_err(message)?;
        let response: Result<T, String> = write_frame(&mut stream, &request, MAX_REQUEST)
            .and_then(|()| read_frame(&mut stream, MAX_RESPONSE))
            .map_err(|error| {
                let _ = stream.shutdown(Shutdown::Both);
                format!("{LOST} ({error})")
            })?;
        response
    }

    pub fn profile(&self) -> &Path {
        &self.profile
    }

    pub fn list(&self) -> Result<Vec<Session>, String> {
        self.call(Request::List)
    }
    pub fn cwd(&self, id: &str) -> Result<PathBuf, String> {
        if id.is_empty() {
            return Err("Unknown session".into());
        }
        self.call(Request::Cwd(id.into()))
    }
    pub fn snapshot(&self, id: String) -> Result<Snapshot, String> {
        self.call(Request::Snapshot(id))
    }
}

#[cfg(test)]
mod tests;
