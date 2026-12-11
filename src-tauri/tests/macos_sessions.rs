#![cfg(target_os = "macos")]

use portable_pty::CommandBuilder;
use shumora_tauri::{
    runtime_local::{Request, Runtime},
    sessions::{Agent, Session, Status},
};
use std::{fs, thread, time::Duration};

#[test]
fn starts_a_native_shell_with_its_requested_working_directory() {
    let cwd = std::env::temp_dir().join(format!("Shumora Mac workspace {}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&cwd).unwrap();
    let runtime = Runtime::open(
        &cwd.join("workspace-terminals.json"),
        |_, cwd| {
            let mut shell = CommandBuilder::new_default_prog();
            shell.env("SHELL", "/bin/zsh");
            shell.cwd(cwd);
            Ok(shell)
        },
        |_| {},
    )
    .unwrap();
    let tab: Session = runtime
        .call(Request::Create(cwd.clone(), Agent::Shell))
        .unwrap();
    assert_eq!(tab.status, Status::Running);
    runtime
        .call::<()>(Request::Resize(tab.id.clone(), 100, 35))
        .unwrap();
    runtime
        .call::<()>(Request::Input(
            tab.id.clone(),
            "printf 'SHUMORA_%s\\n' MACOS_OK; pwd -P\n".into(),
        ))
        .unwrap();

    let mut ready = false;
    for _ in 0..100 {
        let snapshot = runtime.snapshot(tab.id.clone()).unwrap();
        if snapshot.output.contains("SHUMORA_MACOS_OK")
            && snapshot
                .output
                .contains(cwd.canonicalize().unwrap().to_str().unwrap())
        {
            ready = true;
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    let snapshot = runtime.snapshot(tab.id.clone()).unwrap();
    assert!(
        ready,
        "Expected live shell output and working directory: {:?}",
        snapshot.output
    );
    runtime.call::<()>(Request::Quit).unwrap();
    assert_eq!(runtime.list().unwrap()[0].status, Status::Exited);
    drop(runtime);
    fs::remove_dir_all(cwd).unwrap();
}
