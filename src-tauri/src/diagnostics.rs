use serde_json::{Value, json};
use std::{
    env,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

pub fn version_from_output(output: &str) -> Option<&str> {
    let text = output.trim();
    let token = text.strip_prefix("pi ").unwrap_or(text);
    let number = token.strip_prefix('v').unwrap_or(token);
    let (core, suffix) = number.split_once(['-', '+']).unwrap_or((number, ""));
    let parts: Vec<_> = core.split('.').collect();
    if parts.len() != 3
        || parts
            .iter()
            .any(|p| p.is_empty() || p.len() > 6 || !p.bytes().all(|c| c.is_ascii_digit()))
        || suffix.len() > 24
        || !suffix
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'+'))
    {
        return None;
    }
    Some(token)
}

fn probe(path: &Path) -> Result<String, &'static str> {
    let mut child = Command::new(path)
        .arg("--version")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Could not start version probe")?;
    let (sender, result) = mpsc::channel();
    let mut stdout = child
        .stdout
        .take()
        .expect("piped version output")
        .take(65_537);
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = sender.send(stdout.read_to_end(&mut bytes).map(|_| bytes));
    });
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err("Version command failed"),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Version probe did not finish");
            }
        }
    }
    let bytes = result
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| "Version output timed out")?
        .map_err(|_| "Could not read version output")?;
    if bytes.len() > 65_536 {
        return Err("Version output exceeded its limit");
    }
    std::str::from_utf8(&bytes)
        .ok()
        .and_then(version_from_output)
        .map(str::to_owned)
        .ok_or("Version command did not return a supported version string")
}

pub fn report(pi: Option<PathBuf>, node: Option<PathBuf>, path: Vec<PathBuf>) -> Value {
    let home = env::var_os("HOME");
    let redact = |path: &Path| {
        if let Some(relative) = home.as_ref().and_then(|home| path.strip_prefix(home).ok()) {
            return Path::new("<HOME>")
                .join(relative)
                .to_string_lossy()
                .into_owned();
        }
        path.to_string_lossy().into_owned()
    };
    let version_pi = pi
        .as_deref()
        .ok_or("Pi executable not found on the application PATH")
        .and_then(probe);
    let version_node = node
        .as_deref()
        .ok_or("Node executable not found on the application PATH")
        .and_then(probe);
    let installation = pi
        .as_deref()
        .map(|file| {
            let canonical = file.canonicalize().unwrap_or_else(|_| file.to_owned());
            let identity = format!("{} {}", file.display(), canonical.display());
            if identity.contains("/.pi/agent/bin/")
                || identity.contains("/.pi/agent/install/")
                || identity.contains("pi-launcher.js")
            {
                "Official installer"
            } else if identity.contains("/.bun/") {
                "Bun"
            } else if identity.contains("/node_modules/") {
                "npm"
            } else {
                "Unknown"
            }
        })
        .unwrap_or("Unknown");
    json!({
        "platform": std::env::consts::OS,
        "pi": { "installation": installation, "executable": pi.as_deref().map(redact), "version": version_pi.as_ref().ok(), "error": version_pi.as_ref().err() },
        "node": { "executable": node.as_deref().map(redact), "version": version_node.as_ref().ok(), "error": version_node.as_ref().err() },
        "launch": { "file": pi.as_deref().map(redact), "args": [], "ok": version_pi.is_ok(), "output": version_pi.as_deref().unwrap_or_else(|e| e) },
        "path": path.iter().map(|p| redact(p)).collect::<Vec<_>>()
    })
}
