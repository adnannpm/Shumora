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
fn antigravity_starts_an_agy_stub_in_the_requested_directory() {
    let agent = Agent::Antigravity;
    assert!(Agent::HARNESSES.contains(&agent));
    assert_eq!(agent.executable(), "agy");
    assert!(
        !Agent::HARNESSES
            .iter()
            .any(|agent| agent.executable() == "gemini")
    );
    assert_eq!(serde_json::to_string(&agent).unwrap(), "\"antigravity\"");

    let cwd = std::env::temp_dir().join(format!("shumora agy {}", Uuid::new_v4()));
    fs::create_dir(&cwd).unwrap();
    let cwd = cwd.canonicalize().unwrap();
    let stub = cwd.join("agy");
    fs::write(&stub, "#!/bin/sh\nprintf 'agy from %s' \"$PWD\"\n").unwrap();
    fs::set_permissions(&stub, fs::Permissions::from_mode(0o700)).unwrap();
    let sessions = Sessions::new(
        |agent, cwd| {
            let mut command = CommandBuilder::new(cwd.join(agent.executable()));
            command.cwd(cwd);
            Ok(command)
        },
        512_000,
    );
    let events = sessions.subscribe();
    let session = sessions.create(&cwd, agent).unwrap();
    assert_eq!(session.agent, agent);
    assert_eq!(session.name, "Antigravity 1");
    finished(&events);
    assert_eq!(
        sessions.snapshot(&session.id).unwrap().output,
        format!("agy from {}", cwd.display()),
    );
    fs::remove_dir_all(cwd).unwrap();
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

#[test]
fn only_explicit_root_reports_update_the_current_generation() {
    use shumora_tauri::sessions::Activity::*;
    let sessions = Sessions::new(
        command(
            r#"printf 'working error '; printf '\033]750'; sleep .05
        printf '1;state=working\007\033]7501;state=blocked:kind=question\033\\'
        printf '\033]7501;state=done:id=private\007\033]7501;state=done:msg=!!!\007'
        printf '\033]7501;state=done:msg='; printf '%05000d' 1; printf '\007'
        printf '\033]7501;state=error\007\033]7501;state=done\007end'"#,
        ),
        1024,
    );
    let events = sessions.subscribe();
    let first = sessions.create(Path::new("/tmp"), Agent::Shell).unwrap();
    for pass in 0..2 {
        let session = if pass == 0 {
            first.clone()
        } else {
            sessions.restart(&first.id).unwrap()
        };
        assert_eq!(session.activity, None);
        let mut reports = vec![];
        loop {
            match events.recv_timeout(Duration::from_secs(5)).unwrap() {
                Event::Activity {
                    id,
                    generation,
                    activity,
                } => {
                    assert_eq!((id, generation), (session.id.clone(), session.generation));
                    reports.push(activity.unwrap());
                }
                Event::State { session } if session.status == Status::Exited => break,
                _ => {}
            }
        }
        assert_eq!(reports, [Working, Waiting, Error, Done]);
        let snapshot = sessions.snapshot(&session.id).unwrap();
        assert_eq!(snapshot.session.activity, Some(Done));
        assert_eq!(snapshot.output, "working error end");
    }
}

#[test]
fn ordinary_status_words_have_no_activity() {
    let sessions = Sessions::new(
        command("printf 'working waiting done error state=blocked'"),
        1024,
    );
    let events = sessions.subscribe();
    let session = sessions.create(Path::new("/tmp"), Agent::Shell).unwrap();
    finished(&events);
    assert_eq!(
        sessions.snapshot(&session.id).unwrap().session.activity,
        None
    );
}

// Set SHUMORA_TEST_PI to an installed Pi executable with OSC 7501 support.
#[test]
#[ignore = "requires a real Pi installation"]
fn pi_reports_startup_activity_through_its_interactive_terminal() {
    let pi = std::env::var_os("SHUMORA_TEST_PI").expect("installed Pi path");
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&dir).unwrap();
    let sessions = Sessions::new(
        move |_, cwd| {
            let mut cmd = CommandBuilder::new(&pi);
            cmd.cwd(cwd);
            cmd.env("PI_CODING_AGENT_DIR", cwd);
            cmd.env("TERM", "xterm-256color");
            cmd.args(["--offline", "--no-session", "--no-extensions"]);
            Ok(cmd)
        },
        4096,
    );
    let events = sessions.subscribe();
    let session = sessions.create(&dir, Agent::Pi).unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    loop {
        match events
            .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
            .expect("Pi startup activity")
        {
            Event::Activity {
                id,
                generation,
                activity,
            } => {
                assert_eq!((id, generation), (session.id.clone(), session.generation));
                assert_eq!(activity, Some(shumora_tauri::sessions::Activity::Waiting));
                break;
            }
            Event::State { session } if session.status != Status::Running => {
                panic!("Pi exited before reporting activity")
            }
            _ => {}
        }
    }
    sessions.close(&session.id).unwrap();
    std::fs::remove_dir_all(dir).unwrap();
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

#[test]
fn restores_claude_conversation_without_auto_launch_and_resumes_exact_id_in_original_directory() {
    let dir = std::env::temp_dir().join(format!("shumora claude {}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let dir = dir.canonicalize().unwrap();
    let fake = dir.join("claude");
    fs::write(
        &fake,
        "#!/bin/sh\nprintf '%s|%s|%s|%s' \"$PWD\" \"$#\" \"$1\" \"$2\"\n",
    )
    .unwrap();
    fs::set_permissions(&fake, fs::Permissions::from_mode(0o700)).unwrap();
    let launch = |agent, cwd: &Path| {
        let mut cmd = CommandBuilder::new(cwd.join(Agent::executable(agent)));
        cmd.cwd(cwd);
        Ok(cmd)
    };
    let sessions = Sessions::new(launch, 512_000);
    let events = sessions.subscribe();
    let fresh = sessions.create(&dir, Agent::Claude).unwrap();
    let reference = fresh.resume.clone().unwrap();
    assert_eq!(reference.agent, Agent::Claude);
    assert!(Uuid::parse_str(&reference.session_id).is_ok());
    finished(&events);
    assert_eq!(
        sessions.snapshot(&fresh.id).unwrap().output,
        format!("{}|2|--session-id|{}", dir.display(), reference.session_id)
    );

    let profile = dir.join("workspace.json");
    shumora_tauri::workspace_store::save(&profile, &[fresh.clone().into()]).unwrap();
    let saved = shumora_tauri::workspace_store::load(&profile)
        .unwrap()
        .unwrap();
    let persisted = fs::read_to_string(&profile).unwrap();
    assert!(persisted.contains(&reference.session_id));
    assert!(!persisted.contains("--session-id"));
    drop(sessions);

    let restored = Sessions::new(launch, 512_000);
    let events = restored.subscribe();
    restored.restore(saved).unwrap();
    assert!(events.try_recv().is_err());
    let placeholder = restored.snapshot(&fresh.id).unwrap();
    assert_eq!(placeholder.session.status, Status::Exited);
    assert_eq!(placeholder.session.generation, 0);
    assert!(placeholder.output.is_empty());
    assert!(restored.restart(&fresh.id).is_err());
    restored.resume_claude(&fresh.id).unwrap();
    finished(&events);
    assert_eq!(
        restored.snapshot(&fresh.id).unwrap().output,
        format!("{}|2|--resume|{}", dir.display(), reference.session_id)
    );
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn rejects_cross_agent_and_invalid_references_without_starting_then_can_open_a_regular_shell() {
    use shumora_tauri::{sessions::ResumeReference, workspace_store::SavedSession};
    let dir = std::env::temp_dir().join(format!("shumora bad-ref {}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let dir = dir.canonicalize().unwrap();
    let sessions = Sessions::new(command("printf 'regular shell'"), 512_000);
    let events = sessions.subscribe();
    sessions
        .restore(vec![
            SavedSession {
                id: "cross-agent".into(),
                name: "Other conversation".into(),
                cwd: dir.clone(),
                resume: Some(ResumeReference {
                    agent: Agent::Codex,
                    session_id: Uuid::new_v4().to_string(),
                }),
            },
            SavedSession {
                id: "invalid".into(),
                name: "Invalid conversation".into(),
                cwd: dir.clone(),
                resume: Some(ResumeReference {
                    agent: Agent::Claude,
                    session_id: "--dangerous-flag".into(),
                }),
            },
        ])
        .unwrap();
    assert!(events.try_recv().is_err());
    assert!(
        sessions
            .resume_claude("cross-agent")
            .unwrap_err()
            .contains("does not belong")
    );
    assert!(
        sessions
            .resume_claude("invalid")
            .unwrap_err()
            .contains("ID is invalid")
    );
    assert!(events.try_recv().is_err());
    let fallback = sessions.open_regular_shell("invalid").unwrap();
    assert_eq!(fallback.agent, Agent::Shell);
    assert!(fallback.resume.is_none());
    finished(&events);
    assert_eq!(
        sessions.snapshot("invalid").unwrap().output,
        "regular shell"
    );
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn missing_claude_conversation_reports_failure_and_shell_stays_available() {
    use shumora_tauri::{sessions::ResumeReference, workspace_store::SavedSession};
    let cwd = std::env::temp_dir().canonicalize().unwrap();
    let sessions = Sessions::new(
        |agent, cwd| {
            let mut cmd = CommandBuilder::new("/bin/sh");
            cmd.cwd(cwd);
            cmd.args([
                "-c",
                if agent == Agent::Claude {
                    "printf 'No conversation found'; exit 1"
                } else {
                    "printf 'regular shell'"
                },
            ]);
            Ok(cmd)
        },
        512_000,
    );
    let events = sessions.subscribe();
    sessions
        .restore(vec![SavedSession {
            id: "gone".into(),
            name: "Old Claude".into(),
            cwd,
            resume: Some(ResumeReference {
                agent: Agent::Claude,
                session_id: Uuid::new_v4().to_string(),
            }),
        }])
        .unwrap();
    sessions.resume_claude("gone").unwrap();
    finished(&events);
    let failed = sessions.snapshot("gone").unwrap();
    assert_eq!(failed.output, "No conversation found");
    assert_eq!(failed.session.exit_code, Some(1));
    assert!(failed.session.error.unwrap().contains("regular shell"));
    sessions.open_regular_shell("gone").unwrap();
    finished(&events);
    let fallback = sessions.snapshot("gone").unwrap();
    assert_eq!(fallback.output, "regular shell");
    assert!(fallback.session.resume.is_none());
    assert!(fallback.session.error.is_none());
}
