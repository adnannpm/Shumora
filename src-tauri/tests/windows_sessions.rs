#![cfg(windows)]

use portable_pty::CommandBuilder;
use shumora_tauri::{
    runtime_local::{Request, Runtime},
    sessions::{Agent, Session, Status},
};
use std::{fs, path::Path, thread, time::Duration};

fn wait_for_output(runtime: &Runtime, session: &Session, marker: &str) -> String {
    for _ in 0..100 {
        let current = runtime.snapshot(session.id.clone()).unwrap();
        if current.output.contains(marker) {
            return current.output;
        }
        thread::sleep(Duration::from_millis(100));
    }
    let current = runtime.snapshot(session.id.clone()).unwrap();
    panic!(
        "Missing {marker}; state = {:?}, output = {:?}",
        current.session.status, current.output
    );
}

fn finish_console_startup(runtime: &Runtime, session: &Session) {
    // portable-pty asks the terminal to return its cursor before starting ConPTY.
    wait_for_output(runtime, session, "\x1b[6n");
    runtime
        .call::<()>(Request::Input(session.id.clone(), "\x1b[1;1R".into()))
        .unwrap();
}

#[test]
fn runs_windows_shell_and_literal_powershell_profile_in_a_folder_with_spaces() {
    let path = std::env::temp_dir().join(format!("Shumora workspace {}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    let profile = path.join("workspace-terminals.json");
    let runtime = Runtime::open(
        &profile,
        |_, cwd| {
            let mut command = CommandBuilder::new_default_prog();
            command.env("SHUMORA_SMOKE", "CMD");
            command.cwd(cwd);
            Ok(command)
        },
        |_| {},
    )
    .unwrap();

    let standard: Session = runtime
        .call(Request::Create(path.clone(), Agent::Shell))
        .unwrap();
    assert_eq!(standard.status, Status::Running);
    finish_console_startup(&runtime, &standard);
    runtime
        .call::<()>(Request::Input(
            standard.id.clone(),
            "echo SHUMORA_%SHUMORA_SMOKE%_OK\r".into(),
        ))
        .unwrap();
    wait_for_output(&runtime, &standard, "SHUMORA_CMD_OK");
    runtime
        .call::<()>(Request::Resize(standard.id.clone(), 102, 34))
        .unwrap();
    assert_eq!(
        runtime.cwd(&standard.id).unwrap(),
        path.canonicalize().unwrap()
    );

    let powershell = Path::new(&std::env::var_os("SystemRoot").unwrap())
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let command =
        "Write-Output 'SHUMORA_POWERSHELL_OK'; Write-Output (Split-Path -Leaf (Get-Location).Path)";
    let custom: Session = runtime
        .call(Request::CreateCustom(
            path.clone(),
            "PowerShell".into(),
            powershell,
            vec![
                "-NoProfile".into(),
                "-NonInteractive".into(),
                "-Command".into(),
                command.into(),
            ],
        ))
        .unwrap();
    finish_console_startup(&runtime, &custom);
    wait_for_output(&runtime, &custom, "SHUMORA_POWERSHELL_OK");
    wait_for_output(
        &runtime,
        &custom,
        path.file_name().unwrap().to_str().unwrap(),
    );
    runtime.call::<()>(Request::Quit).unwrap();
    assert!(
        runtime
            .list()
            .unwrap()
            .iter()
            .all(|session| session.status != Status::Running)
    );
    drop(runtime);
    fs::remove_dir_all(path).unwrap();
}
