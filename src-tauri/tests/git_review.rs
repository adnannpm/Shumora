use shumora_tauri::git_review::{
    Area, SwitchOptions, branches, commit, diff, discard, stage, status, switch_branch, unstage,
};
use std::{fs, process::Command};

#[test]
fn reflects_index_and_worktree_independently_using_literal_paths() {
    let repo = std::env::temp_dir().join(format!("shumora-git-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(repo.join("subdir")).unwrap();
    let git = |args: &[&str]| {
        assert!(
            Command::new("git")
                .args(args)
                .current_dir(&repo)
                .output()
                .unwrap()
                .status
                .success()
        )
    };
    git(&["init", "--initial-branch=main"]);
    git(&["config", "user.email", "test@example.invalid"]);
    git(&["config", "user.name", "Shumora Test"]);
    git(&["config", "core.autocrlf", "false"]);
    let file = "literal [name].txt";
    fs::write(repo.join(file), "base\n").unwrap();
    git(&["add", "--", file]);
    git(&["commit", "-m", "Initial"]);
    fs::write(repo.join(file), "base\nindex\n").unwrap();
    git(&["add", "--", file]);
    fs::write(repo.join(file), "base\nindex\nworktree\n").unwrap();
    fs::write(repo.join("new.txt"), "untracked chip\n").unwrap();
    let result = status(&repo.join("subdir")).unwrap();
    assert_eq!(result["branch"], "main");
    assert_eq!(result["lastCommit"]["subject"], "Initial");
    let entry = result["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["path"] == file)
        .unwrap();
    assert_eq!(entry["indexStatus"], "modified");
    assert_eq!(entry["worktreeStatus"], "modified");
    assert_eq!(entry["stagedStats"]["insertions"], 1);
    assert_eq!(entry["unstagedStats"]["insertions"], 1);
    let staged = diff(&repo, file, Area::Staged).unwrap();
    assert!(staged["patch"].as_str().unwrap().contains("\n+index"));
    assert!(!staged["patch"].as_str().unwrap().contains("+worktree"));
    assert!(
        diff(&repo, "new.txt", Area::Unstaged).unwrap()["patch"]
            .as_str()
            .unwrap()
            .contains("+untracked chip")
    );
    assert!(diff(&repo, "../outside", Area::Unstaged).is_err());
    assert!(diff(&repo, "new.txt", Area::Staged).is_err());
    assert!(stage(&repo, &["../outside".into()]).is_err());
    stage(&repo, &["new.txt".into()]).unwrap();
    assert!(diff(&repo, "new.txt", Area::Staged).is_ok());
    unstage(&repo, &["new.txt".into()]).unwrap();
    assert!(diff(&repo, "new.txt", Area::Staged).is_err());
    assert!(commit(&repo, "  ").is_err());
    let result = commit(&repo, "Commit index only").unwrap();
    assert!(result["hash"].as_str().is_some_and(|hash| !hash.is_empty()));
    assert_eq!(
        status(&repo).unwrap()["lastCommit"]["subject"],
        "Commit index only"
    );
    assert!(
        diff(&repo, file, Area::Unstaged).unwrap()["patch"]
            .as_str()
            .unwrap()
            .contains("+worktree")
    );
    discard(&repo, file, |_| panic!("tracked files do not use trash")).unwrap();
    assert_eq!(
        fs::read_to_string(repo.join(file)).unwrap(),
        "base\nindex\n"
    );
    let mut trashed = None;
    discard(&repo, "new.txt", |path| {
        trashed = Some(path.to_owned());
        Ok(())
    })
    .unwrap();
    assert_eq!(trashed.unwrap().canonicalize().unwrap(), repo.join("new.txt").canonicalize().unwrap());
    assert!(switch_branch(&repo, "--detach", SwitchOptions::default()).is_err());
    let result = switch_branch(
        &repo,
        "feature",
        SwitchOptions {
            create: true,
            stash: true,
        },
    )
    .unwrap();
    assert_eq!(result["stashed"], true);
    assert!(!repo.join("new.txt").exists());
    assert_eq!(branches(&repo).unwrap()["current"], "feature");
    switch_branch(&repo, "main", SwitchOptions::default()).unwrap();
    assert_eq!(branches(&repo).unwrap()["current"], "main");
    git(&["stash", "pop"]);
    assert_eq!(
        fs::read_to_string(repo.join("new.txt")).unwrap(),
        "untracked chip\n"
    );
    fs::remove_dir_all(repo).unwrap();
}

#[test]
fn creates_independent_worktree_and_preserves_conflicts() {
    use shumora_tauri::git_review::create_worktree;
    let parent = std::env::temp_dir().join(format!("shumora-worktree-{}", uuid::Uuid::new_v4()));
    let repo = parent.join("original");
    fs::create_dir_all(&repo).unwrap();
    for args in [
        vec!["init", "--initial-branch=main"],
        vec![
            "-c",
            "user.name=Test",
            "-c",
            "user.email=t@example.invalid",
            "commit",
            "--allow-empty",
            "-m",
            "base",
        ],
        vec!["branch", "available"],
    ] {
        assert!(
            Command::new("git")
                .args(args)
                .current_dir(&repo)
                .output()
                .unwrap()
                .status
                .success()
        );
    }
    fs::write(repo.join("dirty"), "keep").unwrap();
    let root = status(&repo).unwrap()["root"].as_str().unwrap().to_owned();
    let target = parent.join("task $(literal)");
    let dest = target.to_str().unwrap();
    let add = |branch, base, path| create_worktree(&repo, &root, branch, base, path);
    assert!(add("main", None, dest).is_err());
    assert!(add("-invalid", Some("HEAD"), dest).is_err());
    assert!(add("task", Some("HEAD"), "../relative").is_err());
    add("task", Some("HEAD"), dest).expect("create worktree with a literal path containing spaces");
    assert_eq!(status(&target).unwrap()["branch"], "task");
    assert_eq!(status(&repo).unwrap()["branch"], "main");
    assert_eq!(fs::read(repo.join("dirty")).unwrap(), b"keep");
    fs::write(target.join("new"), "keep too").unwrap();
    assert!(
        add("collision", Some("HEAD"), dest)
            .unwrap_err()
            .contains("already exists")
    );
    assert_eq!(fs::read(target.join("new")).unwrap(), b"keep too");
    let other = parent.join("existing branch");
    assert!(create_worktree(&repo, &root, "available", None, other.to_str().unwrap()).is_ok());
    assert_eq!(status(&other).unwrap()["branch"], "available");
    fs::remove_dir_all(parent).unwrap();
}
