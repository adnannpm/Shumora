use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    os::unix::{
        fs::DirBuilderExt,
        net::{UnixListener, UnixStream},
    },
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Sender},
    },
    thread,
    time::Duration,
};
use uuid::Uuid;

const LIMIT: u64 = 16_384;
const TIMEOUT: Duration = Duration::from_secs(90);
pub const SOCKET_ENV: &str = "SHUMORA_NATIVE_ASKPASS_SOCKET";
pub const TOKEN_ENV: &str = "SHUMORA_NATIVE_ASKPASS_TOKEN";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prompt {
    pub request_id: String,
    pub prompt: String,
    pub is_username: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
}
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Reply {
    pub request_id: String,
    pub passphrase: Option<String>,
    pub remember: bool,
    pub canceled: bool,
    pub skip: bool,
}
#[derive(Default)]
struct State {
    pending: HashMap<String, Sender<Reply>>,
    cache: HashMap<String, Option<String>>,
}
#[derive(Default)]
pub struct Broker(Mutex<State>);

impl Broker {
    pub fn request(
        &self,
        text: String,
        timeout: Duration,
        emit: impl FnOnce(Prompt),
    ) -> Option<String> {
        if text.is_empty() || text.len() > 4096 || text.chars().any(char::is_control) {
            return None;
        }
        let text = text.trim_end().to_owned();
        let key = text
            .strip_prefix("Enter passphrase for key '")
            .and_then(|text| text.strip_suffix("':"))
            .filter(|path| Path::new(path).is_absolute())
            .map(|path| format!("ssh:{path}"));
        let id = Uuid::new_v4().to_string();
        let (send, receive) = mpsc::channel();
        {
            let mut state = self.0.lock().ok()?;
            if let Some(cached) = key.as_ref().and_then(|key| state.cache.get(key)) {
                return cached.clone();
            }
            if !state.pending.is_empty() {
                return None;
            }
            state.pending.insert(id.clone(), send);
        }
        emit(Prompt {
            request_id: id.clone(),
            is_username: text.starts_with("Username for "),
            prompt: text,
            key: key.clone(),
        });
        let result = receive.recv_timeout(timeout);
        let mut state = self.0.lock().ok()?;
        state.pending.remove(&id);
        let reply = result.ok()?;
        if reply.skip {
            if let Some(key) = key {
                if state.cache.len() < 64 {
                    state.cache.insert(key, None);
                }
            }
            return None;
        }
        if reply.canceled {
            return None;
        }
        let answer = reply
            .passphrase
            .filter(|text| text.len() <= 4096 && !text.contains(['\r', '\n', '\0']))?;
        if reply.remember {
            if let Some(key) = key {
                if state.cache.len() < 64 {
                    state.cache.insert(key, Some(answer.clone()));
                }
            }
        }
        Some(answer)
    }
    pub fn reply(&self, reply: Reply) -> bool {
        self.0
            .lock()
            .ok()
            .and_then(|mut state| state.pending.remove(&reply.request_id))
            .is_some_and(|send| send.send(reply).is_ok())
    }
    pub fn cancel_pending(&self) {
        if let Ok(mut state) = self.0.lock() {
            state.pending.clear();
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Request {
    token: String,
    prompt: String,
}
fn receive<T: DeserializeOwned>(stream: &UnixStream) -> Option<T> {
    let mut bytes = Vec::new();
    BufReader::new(stream)
        .take(LIMIT + 1)
        .read_until(b'\n', &mut bytes)
        .ok()?;
    if bytes.len() as u64 > LIMIT || bytes.last() != Some(&b'\n') {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}
fn send(mut stream: &UnixStream, message: &impl Serialize) -> std::io::Result<()> {
    serde_json::to_writer(&mut stream, message)?;
    stream.write_all(b"\n")
}

pub struct Bridge {
    directory: PathBuf,
    token: String,
    stop: Arc<AtomicBool>,
    broker: Arc<Broker>,
}
impl Bridge {
    pub fn start(
        broker: Arc<Broker>,
        emit: impl Fn(Prompt) + Send + 'static,
    ) -> Result<Self, String> {
        let directory = Path::new("/tmp").join(format!("shumora-askpass-{}", Uuid::new_v4()));
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&directory)
            .map_err(|e| e.to_string())?;
        let bridge = Self {
            directory,
            token: Uuid::new_v4().to_string(),
            stop: Arc::default(),
            broker,
        };
        let listener =
            UnixListener::bind(bridge.directory.join("socket")).map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let (stop, broker, token) = (
            bridge.stop.clone(),
            bridge.broker.clone(),
            bridge.token.clone(),
        );
        thread::spawn(move || {
            while !stop.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
                        let Some(request) = receive::<Request>(&stream) else {
                            continue;
                        };
                        if request.token != token || stop.load(Ordering::Acquire) {
                            continue;
                        }
                        let answer = broker.request(request.prompt, TIMEOUT, &emit);
                        let _ = send(&stream, &answer);
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(20))
                    }
                    Err(_) => break,
                }
            }
        });
        Ok(bridge)
    }
    pub fn environment(&self, binary: &Path) -> Vec<(&'static str, PathBuf)> {
        vec![
            ("GIT_ASKPASS", binary.to_owned()),
            ("SSH_ASKPASS", binary.to_owned()),
            ("SSH_ASKPASS_REQUIRE", PathBuf::from("force")),
            (SOCKET_ENV, self.directory.join("socket")),
            (TOKEN_ENV, PathBuf::from(&self.token)),
        ]
    }
}
impl Drop for Bridge {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        self.broker.cancel_pending();
        let _ = fs::remove_file(self.directory.join("socket"));
        let _ = fs::remove_dir(&self.directory);
    }
}

pub fn exchange(socket: &Path, token: String, prompt: String) -> Option<String> {
    let stream = UnixStream::connect(socket).ok()?;
    stream
        .set_read_timeout(Some(TIMEOUT + Duration::from_secs(4)))
        .ok()?;
    stream
        .set_write_timeout(Some(Duration::from_secs(2)))
        .ok()?;
    send(&stream, &Request { token, prompt }).ok()?;
    receive::<Option<String>>(&stream).flatten()
}
