#![cfg(all(target_os = "linux", feature = "desktop"))]

use shumora_tauri::{
    runtime::{Request, Runtime},
    sessions::{Agent, Session, Status},
};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::Path,
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;

fn shell_pid(runtime: &Runtime, id: &str, dir: &Path, filename: &str) -> String {
    runtime
        .call::<()>(Request::Input(id.into(), format!("echo $$ > {filename}\n")))
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Ok(text) = fs::read_to_string(dir.join(filename)) {
            if text.trim().parse::<u32>().is_ok() {
                return text;
            }
        }
        assert!(Instant::now() < deadline, "shell did not answer");
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn desktop_executable_reconnects_through_its_private_socket_then_cold_restores() {
    let dir = std::env::temp_dir().join(format!("shumora-owner-{}", Uuid::new_v4()));
    let profile = dir.join("workspace-terminals.json");
    let open = || {
        Runtime::open(
            &profile,
            Path::new(env!("CARGO_BIN_EXE_shumora-tauri")),
            |_| {},
        )
    };
    let first = open().unwrap();
    assert!(
        open().is_err(),
        "a second window must not initialize the same profile"
    );
    let endpoint = dir.join("terminal-runtime");
    assert_eq!(
        endpoint.metadata().unwrap().permissions().mode() & 0o777,
        0o700
    );
    assert_eq!(
        endpoint
            .join("sessions.sock")
            .metadata()
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
    let tab: Session = first
        .call(Request::Create(dir.clone(), Agent::Shell))
        .unwrap();
    let pid = shell_pid(&first, &tab.id, &dir, "original.pid");
    drop(first);

    let second = open().unwrap();
    assert_eq!(second.list().unwrap().len(), 1);
    assert_eq!(
        second.snapshot(tab.id.clone()).unwrap().session.status,
        Status::Running
    );
    assert_eq!(shell_pid(&second, &tab.id, &dir, "reopened.pid"), pid);
    second.call::<()>(Request::Quit).unwrap();
    drop(second);
    assert!(!Path::new(&format!("/proc/{}", pid.trim())).exists());

    let third = open().unwrap();
    let tabs = third.list().unwrap();
    assert_eq!(tabs.len(), 1);
    assert_eq!(tabs[0].id, tab.id);
    assert_ne!(shell_pid(&third, &tab.id, &dir, "fresh.pid"), pid);
    third.call::<()>(Request::Quit).unwrap();
    drop(third);
    fs::remove_dir_all(dir).unwrap();
}
