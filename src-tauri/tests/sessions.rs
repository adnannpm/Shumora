#![cfg(unix)]

use portable_pty::CommandBuilder;
use shumora_tauri::sessions::{Agent, Event, Sessions, Status};
use std::{fs, os::unix::fs::PermissionsExt, path::Path, sync::mpsc::Receiver, time::Duration};
use uuid::Uuid;

fn command(source: &'static str) -> impl Fn(Agent, &Path) -> Result<CommandBuilder, String> {
    move |_, cwd| {
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", source]);
        cmd.cwd(cwd);
        Ok(cmd)
    }
}

fn finished(events: &Receiver<Event>) -> Vec<(u64, String)> {
    let mut chunks = Vec::new();
    loop {
        match events
            .recv_timeout(Duration::from_secs(5))
            .expect("PTY event")
        {
            Event::Data { seq, data, .. } => chunks.push((seq, data)),
            Event::State { session } if session.status == Status::Exited => return chunks,
            _ => {}
        }
    }
}

#[test]
fn names_new_shell_tabs_new_cli() {
    let sessions = Sessions::new(command("exit"), 512_000);
    for _ in 0..2 {
        let session = sessions.create(Path::new("/tmp"), Agent::Shell).unwrap();
        assert_eq!(session.name, "new CLI");
    }
}

#[test]
fn custom_pty_uses_literal_arguments_and_group_directory_and_restores_as_a_shell() {
    let cwd = std::env::temp_dir().join(format!("shumora profile {}", Uuid::new_v4()));
    fs::create_dir(&cwd).unwrap();
    let local_tool = cwd.join("local tool");
    fs::write(
        &local_tool,
        "#!/bin/sh\nprintf '%s\\n' \"$PWD\" \"count=$#\" \"<$1>\" \"<$2>\"\n",
    )
    .unwrap();
    fs::set_permissions(&local_tool, fs::Permissions::from_mode(0o700)).unwrap();
    let mut executable = CommandBuilder::new(local_tool);
    executable.args(["$(literal); *", ""]);
    let sessions = Sessions::new(command("printf 'restored shell'"), 512_000);
    let events = sessions.subscribe();
    let session = sessions
        .create_custom(&cwd, "Local tool".into(), executable)
        .unwrap();
    assert_eq!(session.agent, Agent::Custom);
    assert_eq!(session.name, "Local tool");
    finished(&events);
    let expected = format!(
        "{}\ncount=2\n<$(literal); *>\n<>\n",
        cwd.canonicalize().unwrap().display()
    );
    assert_eq!(
        sessions
            .snapshot(&session.id)
            .unwrap()
            .output
            .replace('\r', ""),
        expected
    );

    sessions.restart(&session.id).unwrap();
    finished(&events);
    assert_eq!(
        sessions
            .snapshot(&session.id)
            .unwrap()
            .output
            .replace('\r', ""),
        expected
    );

    let reopened = Sessions::new(command("printf 'restored shell'"), 512_000);
    let events = reopened.subscribe();
    let id = session.id.clone();
    reopened.restore(vec![session.into()]).unwrap();
    finished(&events);
    let snapshot = reopened.snapshot(&id).unwrap();
    assert_eq!(snapshot.output, "restored shell");
    assert_eq!(snapshot.session.agent, Agent::Shell);
    fs::remove_dir_all(cwd).unwrap();
}

#[test]
fn decodes_split_utf8_and_snapshots_ordered_output_before_exit() {
    let sessions = Sessions::new(
        command("printf '\\303'; sleep .1; printf '\\251done'"),
        512_000,
    );
    let events = sessions.subscribe();
    let session = sessions.create(Path::new("/tmp"), Agent::Pi).unwrap();
    let chunks = finished(&events);
    assert!(!chunks.is_empty());
    assert_eq!(
        chunks.iter().map(|(seq, _)| *seq).collect::<Vec<_>>(),
        (1..=chunks.len() as u64).collect::<Vec<_>>()
    );
    assert_eq!(
        chunks
            .iter()
            .map(|(_, data)| data.as_str())
            .collect::<String>(),
        "édone"
    );
    let snapshot = sessions.snapshot(&session.id).unwrap();
    assert_eq!(snapshot.output, "édone");
    assert!(!snapshot.truncated);
    assert_eq!(snapshot.seq, chunks.len() as u64);
    assert_eq!(snapshot.session.exit_code, Some(0));
}

#[test]
fn preserves_character_boundaries_when_history_is_trimmed() {
    let sessions = Sessions::new(command("printf '12🦀345'"), 5);
    let events = sessions.subscribe();
    let session = sessions.create(Path::new("/tmp"), Agent::OpenCode).unwrap();
    finished(&events);
    let snapshot = sessions.snapshot(&session.id).unwrap();
    assert_eq!(snapshot.output, "🦀345");
    assert!(snapshot.truncated);
}

#[cfg(target_os = "linux")]
#[test]
fn dropping_the_session_service_reaps_its_child() {
    let sessions = Sessions::new(
        command("printf '%s\\n' \"$$\"; IFS= read -r unused"),
        512_000,
    );
    let events = sessions.subscribe();
    let session = sessions.create(Path::new("/tmp"), Agent::Pi).unwrap();
    let mut output = String::new();
    while !output.contains('\n') {
        if let Event::Data { data, .. } = events.recv_timeout(Duration::from_secs(5)).unwrap() {
            output.push_str(&data);
        }
    }
    let pid: u32 = output.trim().parse().unwrap();
    assert_eq!(
        sessions.snapshot(&session.id).unwrap().session.status,
        Status::Running
    );
    assert!(Path::new(&format!("/proc/{pid}")).exists());
    drop(sessions);
    assert!(!Path::new(&format!("/proc/{pid}")).exists());
}

#[test]
fn supports_live_input_resize_rename_stop_and_restart() {
    let sessions = Sessions::new(
        command("IFS= read -r input; printf 'got:%s' \"$input\""),
        512_000,
    );
    let events = sessions.subscribe();
    let session = sessions.create(Path::new("/tmp"), Agent::Pi).unwrap();
    assert!(sessions.resize(&session.id, 0, 24).is_err());
    assert!(sessions.resize(&session.id, 80, 1001).is_err());
    sessions.resize(&session.id, 80, 24).unwrap();
    assert!(sessions.rename(&session.id, "bad\nname").is_err());
    assert_eq!(
        sessions.rename(&session.id, " New tab ").unwrap().name,
        "New tab"
    );
    sessions.input(&session.id, "hello\n").unwrap();
    finished(&events);
    assert!(
        sessions
            .snapshot(&session.id)
            .unwrap()
            .output
            .contains("got:hello")
    );
    let restarted = sessions.restart(&session.id).unwrap();
    assert_eq!(restarted.generation, 2);
    assert_eq!(restarted.name, "New tab");
    assert!(
        !sessions
            .snapshot(&session.id)
            .unwrap()
            .output
            .contains("got:hello")
    );
    sessions.stop(&session.id).unwrap();
    sessions.input(&session.id, "ignored").unwrap();
    assert_eq!(
        sessions.snapshot(&session.id).unwrap().session.status,
        Status::Exited
    );
    assert!(sessions.close(&session.id).unwrap());
    assert!(sessions.snapshot(&session.id).is_err());
}

#[cfg(target_os = "linux")]
#[test]
fn creation_folder_follows_each_shell_and_falls_back_for_a_deleted_directory() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let sessions = Sessions::new(command("cd 'live folder' && echo ready; read unused"), 512);
    let events = sessions.subscribe();
    let mut panes = Vec::new();
    for name in ["left", "right"] {
        let saved = root.join(name);
        let live = saved.join("live folder");
        std::fs::create_dir_all(&live).unwrap();
        let session = sessions.create(&saved, Agent::Shell).unwrap();
        let mut output = String::new();
        while !output.contains("ready") {
            if let Event::Data { id, data, .. } = events.recv_timeout(Duration::from_secs(5)).unwrap()
                && id == session.id
            {
                output.push_str(&data);
            }
        }
        panes.push((session.id, saved, live));
    }
    for (id, saved, live) in &panes {
        assert_eq!(sessions.creation_folder(id).unwrap(), *live);
        assert_eq!(sessions.cwd(id).unwrap(), *saved);
    }
    let (id, saved, live) = &panes[0];
    std::fs::remove_dir(live).unwrap();
    assert_eq!(sessions.creation_folder(id).unwrap(), *saved);
    assert_eq!(sessions.creation_folder(&panes[1].0).unwrap(), panes[1].2);
    drop(sessions);
    std::fs::remove_dir_all(root).unwrap();
}
