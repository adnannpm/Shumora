use super::*;
use crate::sessions::{Agent, Status};
use portable_pty::CommandBuilder;
use std::{env, time::Instant};
use uuid::Uuid;

fn wait_for(mut ready: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !ready() {
        assert!(Instant::now() < deadline, "timed out waiting for terminal");
        thread::sleep(Duration::from_millis(20));
    }
}

fn run_window(dir: &Path, phase: &str) {
    let control = UnixStream::from(io::stdin().as_fd().try_clone_to_owned().unwrap());
    let runtime = Runtime::attach(
        &dir.join("workspace-terminals.json"),
        control,
        File::open(dir).unwrap(),
        |_| {},
    )
    .unwrap();
    let input = |id: &str, command: &str| {
        runtime
            .call::<()>(Request::Input(id.into(), format!("{command}\n")))
            .unwrap();
    };
    if phase == "first" {
        let live: Session = runtime
            .call(Request::Create(dir.into(), Agent::Shell))
            .unwrap();
        runtime
            .call::<Session>(Request::Rename(live.id.clone(), "Active job".into()))
            .unwrap();
        let other: Session = runtime
            .call(Request::Create(dir.into(), Agent::Shell))
            .unwrap();
        runtime.call::<()>(Request::Stop(other.id)).unwrap();
        input(
            &live.id,
            r#"workspace_token=preserved; echo $$ > shell.pid; sh -c 'echo $$ > job.pid; while [ ! -e release ]; do sleep 0.05; done; printf "finished-%s\n" "$$"; touch done'"#,
        );
        wait_for(|| dir.join("job.pid").metadata().is_ok_and(|m| m.len() > 0));
        fs::write(dir.join("tab.id"), &live.id).unwrap();
        // Simulate the UI going away without running any Rust destructors.
        std::process::exit(0);
    }
    let sessions = runtime.list().unwrap();
    assert_eq!(sessions.len(), 2);
    let id = fs::read_to_string(dir.join("tab.id")).unwrap();
    let snap = runtime.snapshot(id.clone()).unwrap();
    assert_eq!(snap.session.id, id);
    assert_eq!(snap.session.name, "Active job");
    assert_eq!(snap.session.generation, 1);
    assert_eq!(snap.session.status, Status::Running);
    assert_eq!(sessions[1].status, Status::Exited);
    let job = fs::read_to_string(dir.join("job.pid")).unwrap();
    assert!(snap.output.contains(&format!("finished-{}", job.trim())));
    assert!(snap.seq > 0);
    input(
        &id,
        r#"printf '%s %s' "$$" "$workspace_token" > reattached"#,
    );
    let pid = fs::read_to_string(dir.join("shell.pid")).unwrap();
    let expected = format!("{} preserved", pid.trim());
    wait_for(|| fs::read_to_string(dir.join("reattached")).ok().as_ref() == Some(&expected));
    input(&id, r#"sh -c 'echo $$ > foreground.pid; read answer'"#);
    wait_for(|| {
        dir.join("foreground.pid")
            .metadata()
            .is_ok_and(|m| m.len() > 0)
    });
    let foreground = fs::read_to_string(dir.join("foreground.pid")).unwrap();
    runtime.call::<()>(Request::Quit).unwrap();
    wait_for(
        || match fs::read_to_string(format!("/proc/{}/stat", foreground.trim())) {
            Ok(stat) => stat
                .rsplit_once(") ")
                .is_some_and(|(_, rest)| rest.starts_with("Z ")),
            Err(e) => e.kind() == io::ErrorKind::NotFound,
        },
    );
    assert!(!Path::new(&format!("/proc/{}", pid.trim())).exists());
}

#[test]
fn active_job_survives_window_process_exit_and_reattaches() {
    const PHASE: &str = "SHUMORA_TEST_WINDOW_PHASE";
    if let Some(phase) = env::var_os(PHASE) {
        run_window(&env::current_dir().unwrap(), phase.to_str().unwrap());
        return;
    }

    let dir = env::temp_dir().join(format!("shumora-reconnect-{}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let profile = dir.join("workspace-terminals.json");
    let sessions = Sessions::new(
        |_, cwd| {
            let mut shell = CommandBuilder::new("/bin/sh");
            shell.cwd(cwd);
            Ok(shell)
        },
        512_000,
    );

    // Independent client processes use the production handshake, event and
    // request streams. The owner keeps the same PTY while neither is attached.
    for phase in ["first", "second"] {
        let (mut owner, client) = UnixStream::pair().unwrap();
        let mut window = Command::new(env::current_exe().unwrap())
            .args([
                "--exact",
                "runtime::tests::active_job_survives_window_process_exit_and_reattaches",
            ])
            .env(PHASE, phase)
            .current_dir(&dir)
            .stdin(Stdio::from(OwnedFd::from(client)))
            .spawn()
            .unwrap();
        let quit = serve_window(
            &mut owner,
            &profile,
            &sessions,
            &Mutex::new(OutputArchive::open(&profile)),
        )
        .unwrap();
        assert_eq!(quit, phase == "second");
        if quit {
            write_frame(&mut owner, &Ok::<(), String>(()), MAX_RESPONSE).unwrap();
        }
        assert!(window.wait().unwrap().success());
        if phase == "first" {
            for file in ["shell.pid", "job.pid"] {
                let pid = fs::read_to_string(dir.join(file)).unwrap();
                assert!(Path::new(&format!("/proc/{}", pid.trim())).exists());
            }
            fs::write(dir.join("release"), "").unwrap();
            wait_for(|| dir.join("done").exists());
        }
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn restart_keeps_old_output_separate_and_matches_only_the_saved_pane() {
    let dir = env::temp_dir().join(format!("shumora-replay-{}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let profile = dir.join("workspace-terminals.json");
    let open_sessions = || {
        Sessions::new(
            |_, cwd| {
                let mut shell = CommandBuilder::new("/bin/sh");
                shell.cwd(cwd);
                Ok(shell)
            },
            1024,
        )
    };
    let archive = Mutex::new(OutputArchive::open(&profile));
    let sessions = open_sessions();
    let call = |request| dispatch(&sessions, &profile, &archive, request).unwrap();
    call(Request::ConfigureOutput(OutputSettings {
        enabled: true,
        limit_kib: 32,
    }));
    let first: Session =
        serde_json::from_value(call(Request::Create(dir.clone(), Agent::Shell))).unwrap();
    let second: Session =
        serde_json::from_value(call(Request::Create(dir.clone(), Agent::Shell))).unwrap();
    call(Request::Input(
        first.id.clone(),
        "printf '%s\\n' PANE-ONE-MARKER\n".into(),
    ));
    call(Request::Input(
        second.id.clone(),
        "printf '%s\\n' PANE-TWO-MARKER\n".into(),
    ));
    wait_for(|| {
        sessions
            .saved_output()
            .get(&first.id)
            .is_some_and(|output| output.contains("PANE-ONE-MARKER"))
            && sessions
                .saved_output()
                .get(&second.id)
                .is_some_and(|output| output.contains("PANE-TWO-MARKER"))
    });
    assert_eq!(call(Request::PreviousOutput(first.id.clone())), Value::Null);
    call(Request::Quit);

    let restored = open_sessions();
    let archive = Mutex::new(OutputArchive::open(&profile));
    restored.set_saved_output_limit(archive.lock().unwrap().settings().bytes(), false);
    let call = |request| dispatch(&restored, &profile, &archive, request).unwrap();
    call(Request::Open);
    let saved = call(Request::PreviousOutput(first.id.clone()));
    let saved = saved.as_str().unwrap();
    assert!(saved.contains("PANE-ONE-MARKER"));
    assert!(!saved.contains("PANE-TWO-MARKER"));
    assert!(
        call(Request::PreviousOutput(second.id))
            .as_str()
            .unwrap()
            .contains("PANE-TWO-MARKER")
    );
    assert!(
        !restored
            .snapshot(&first.id)
            .unwrap()
            .output
            .contains("PANE-ONE-MARKER")
    );
    call(Request::ClearSavedOutput);
    assert_eq!(call(Request::PreviousOutput(first.id)), Value::Null);
    call(Request::Quit);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn saved_output_capability_probe_keeps_older_runtime_connected() {
    let (desktop, mut owner) = UnixStream::pair().unwrap();
    let server = thread::spawn(move || {
        let _events = receive_events_socket(&owner).unwrap();
        assert!(matches!(
            read_frame::<Request>(&mut owner, MAX_REQUEST).unwrap(),
            Request::Open
        ));
        write_frame(&mut owner, &Ok::<(), String>(()), MAX_RESPONSE).unwrap();
        assert!(
            matches!(read_frame::<Request>(&mut owner, MAX_REQUEST).unwrap(), Request::Cwd(id) if id.is_empty())
        );
        // Older owners use the ordinary unknown-session response and stay connected.
        write_frame(
            &mut owner,
            &Err::<(), String>("Unknown session".into()),
            MAX_RESPONSE,
        )
        .unwrap();
        assert!(matches!(
            read_frame::<Request>(&mut owner, MAX_REQUEST).unwrap(),
            Request::List
        ));
        write_frame(
            &mut owner,
            &Ok::<Vec<Session>, String>(Vec::new()),
            MAX_RESPONSE,
        )
        .unwrap();
    });
    let runtime = Runtime::attach(
        Path::new("/tmp/workspace-terminals.json"),
        desktop,
        File::open("/tmp").unwrap(),
        |_| {},
    )
    .unwrap();
    assert!(!runtime.supports_saved_output());
    assert!(
        runtime
            .call::<OutputSettings>(Request::OutputSettings)
            .is_err()
    );
    assert!(runtime.list().unwrap().is_empty());
    server.join().unwrap();
}
