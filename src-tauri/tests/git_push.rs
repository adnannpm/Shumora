use shumora_tauri::git_review::{PushOptions, push, push_info};
use std::{fs, path::Path, process::Command};

fn git(cwd: &Path, args: &[&str]) -> String {
    let result = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    String::from_utf8(result.stdout).unwrap().trim().to_owned()
}

#[test]
fn pushes_to_a_configured_remote_and_tracks_a_different_upstream_name() {
    let root = std::env::temp_dir().join(format!("shumora-push-test-{}", uuid::Uuid::new_v4()));
    let repo = root.join("repo");
    fs::create_dir_all(&repo).unwrap();
    git(&root, &["init", "--bare", "remote.git"]);
    git(&repo, &["init", "--initial-branch=main"]);
    git(&repo, &["config", "user.name", "Fixture"]);
    git(&repo, &["config", "user.email", "fixture@example.invalid"]);
    git(&repo, &["commit", "--allow-empty", "-m", "Initial"]);
    git(&repo, &["remote", "add", "origin", "../remote.git"]);
    let before = push_info(&repo, None).unwrap();
    assert_eq!(before["hasUpstream"], false);
    assert_eq!(before["ahead"], 1);
    assert!(
        push(
            &repo,
            PushOptions {
                remote: Some("--all".into()),
                ..Default::default()
            }
        )
        .is_err()
    );
    push(&repo, PushOptions::default()).unwrap();
    assert_eq!(push_info(&repo, None).unwrap()["ahead"], 0);
    git(&repo, &["push", "-u", "origin", "main:topic"]);
    git(&repo, &["commit", "--allow-empty", "-m", "Second"]);
    assert_eq!(push_info(&repo, None).unwrap()["upstream"], "origin/topic");
    assert_eq!(
        push_info(&repo, None).unwrap()["commits"][0]["subject"],
        "Second"
    );
    push(&repo, PushOptions::default()).unwrap();
    assert_eq!(
        git(&root.join("remote.git"), &["rev-parse", "refs/heads/topic"]),
        git(&repo, &["rev-parse", "HEAD"])
    );
    fs::remove_dir_all(root).unwrap();
}
