//! Source control scoped to the workspace session's repository.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::Read,
    path::PathBuf,
    path::{Component, Path},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

const MAX_STATUS: usize = 8 * 1024 * 1024;
const MAX_PATCH: usize = 512 * 1024;
const MAX_CHANGES: usize = 500;

struct Output {
    code: i32,
    text: String,
    overflow: bool,
}
fn git(cwd: &Path, args: &[&str], limit: usize) -> Result<Output, String> {
    git_with_env(cwd, args, limit, &[])
}
fn git_with_env(
    cwd: &Path,
    args: &[&str],
    limit: usize,
    env: &[(&str, PathBuf)],
) -> Result<Output, String> {
    let mut child = Command::new("git")
        .args([
            "-c",
            "color.ui=false",
            "-c",
            "core.quotepath=false",
            "-c",
            "core.fsmonitor=false",
        ])
        .args(args)
        .current_dir(cwd)
        .envs([
            ("GIT_OPTIONAL_LOCKS", "0"),
            ("GIT_LITERAL_PATHSPECS", "1"),
            ("GIT_TERMINAL_PROMPT", "0"),
            ("GIT_PAGER", "cat"),
            ("LC_ALL", "C"),
        ])
        .envs(env.iter().map(|(key, value)| (*key, value)))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("Could not run Git: {error}"))?;
    let mut stdout = child
        .stdout
        .take()
        .expect("piped stdout")
        .take(limit as u64 + 1);
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = send.send(stdout.read_to_end(&mut bytes).map(|_| bytes));
    });
    let timeout = match args.first().copied() {
        Some("push" | "commit") => 120,
        Some("switch") => 60,
        _ => 15,
    };
    let deadline = Instant::now() + Duration::from_secs(timeout);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Git command did not finish".into());
            }
        }
    };
    let output = receive
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| "Git output timed out")?
        .map_err(|error| error.to_string())?;
    let overflow = output.len() > limit;
    Ok(Output {
        code: status.code().unwrap_or(128),
        text: if overflow {
            String::new()
        } else {
            String::from_utf8_lossy(&output).into_owned()
        },
        overflow,
    })
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Area {
    Staged,
    Unstaged,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Change {
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    old_path: Option<String>,
    status: &'static str,
    staged: bool,
    unstaged: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    index_status: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    worktree_status: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    staged_stats: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unstaged_stats: Option<Value>,
}
fn kind(code: u8) -> Option<&'static str> {
    match code {
        b'M' | b'T' => Some("modified"),
        b'A' | b'C' => Some("added"),
        b'D' => Some("deleted"),
        b'R' => Some("renamed"),
        _ => None,
    }
}
fn safe_relative(path: &str) -> bool {
    let path = Path::new(path);
    !path.as_os_str().is_empty()
        && path
            .components()
            .all(|component| matches!(component, Component::Normal(_)))
}
fn review_changes(raw: &str) -> Vec<Change> {
    let mut records = raw.split_terminator('\0');
    let mut changes = Vec::new();
    while let Some(record) = records.next() {
        let Some(&[x, y, b' ', ..]) = record.as_bytes().get(..) else {
            continue;
        };
        if !record.is_char_boundary(3) {
            continue;
        }
        let path = &record[3..];
        let old_path = if matches!(x, b'R' | b'C') || matches!(y, b'R' | b'C') {
            records
                .next()
                .filter(|p| safe_relative(p))
                .map(str::to_owned)
        } else {
            None
        };
        if !safe_relative(path) || x == b'!' {
            continue;
        }
        let conflict = x == b'U' || y == b'U' || (x == y && matches!(x, b'A' | b'D'));
        let (index, worktree) = if conflict {
            (None, Some("conflicted"))
        } else if x == b'?' {
            (None, Some("untracked"))
        } else {
            (kind(x), kind(y))
        };
        changes.push(Change {
            path: path.into(),
            old_path,
            status: index.or(worktree).unwrap_or("modified"),
            staged: index.is_some(),
            unstaged: worktree.is_some(),
            index_status: index,
            worktree_status: worktree,
            staged_stats: None,
            unstaged_stats: None,
        });
        if changes.len() > MAX_CHANGES {
            break;
        }
    }
    changes
}
fn status_changes(root: &Path) -> Result<Vec<Change>, String> {
    let response = git(
        root,
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
        MAX_STATUS,
    )?;
    if response.overflow || response.code != 0 {
        return Err("Could not read Git status within its limits".into());
    }
    Ok(review_changes(&response.text))
}
fn numstat(raw: &str) -> HashMap<String, Value> {
    let mut stats = HashMap::new();
    let mut records = raw.split_terminator('\0');
    while let Some(record) = records.next() {
        let mut fields = record.splitn(3, '\t');
        let (Some(added), Some(removed), Some(mut path)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        if path.is_empty() {
            let _ = records.next();
            let Some(target) = records.next() else {
                break;
            };
            path = target;
        }
        if added == "-" {
            stats.insert(path.to_owned(), json!({ "binary": true }));
        } else if let (Ok(insertions), Ok(deletions)) =
            (added.parse::<u64>(), removed.parse::<u64>())
        {
            stats.insert(
                path.to_owned(),
                json!({ "binary": false, "insertions": insertions, "deletions": deletions }),
            );
        }
    }
    stats
}
fn root(cwd: &Path) -> Result<Option<String>, String> {
    let out = git(cwd, &["rev-parse", "--show-toplevel"], 16_384)?;
    Ok((out.code == 0 && !out.overflow).then(|| out.text.trim_end_matches('\n').to_owned()))
}

pub fn status(cwd: &Path) -> Result<Value, String> {
    let Some(root) = root(cwd)? else {
        return Ok(json!({ "isRepo": false, "changes": [] }));
    };
    let dir = Path::new(&root);
    let mut changes = status_changes(dir)?;
    let truncated = changes.len() > MAX_CHANGES;
    changes.truncate(MAX_CHANGES);
    if !changes.is_empty() {
        let stats = |staged| {
            let mut args = vec!["diff", "--numstat", "-z", "--no-ext-diff", "--no-textconv"];
            if staged {
                args.push("--cached");
            }
            git(dir, &args, MAX_STATUS)
                .ok()
                .filter(|out| out.code == 0 && !out.overflow)
                .map(|out| numstat(&out.text))
                .unwrap_or_default()
        };
        let staged = stats(true);
        let unstaged = stats(false);
        for change in &mut changes {
            change.staged_stats = staged.get(&change.path).cloned();
            change.unstaged_stats = unstaged.get(&change.path).cloned();
        }
    }
    let text = |args: &[&str]| {
        git(dir, args, 16_384)
            .ok()
            .filter(|out| out.code == 0 && !out.overflow)
            .map(|out| out.text.trim_end_matches('\n').to_owned())
    };
    let branch = text(&["symbolic-ref", "--quiet", "--short", "HEAD"]);
    let upstream = text(&[
        "rev-parse",
        "--abbrev-ref",
        "--symbolic-full-name",
        "@{upstream}",
    ]);
    let counts = upstream
        .as_ref()
        .and_then(|_| text(&["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]))
        .unwrap_or_default();
    let mut counts = counts
        .split_whitespace()
        .map(|n| n.parse::<u64>().unwrap_or_default());
    let latest = text(&["log", "-1", "--format=%h%x00%s%x00%aI%x00%an"]).and_then(|out| {
        let mut parts = out.splitn(4, '\0');
        Some(json!({ "hash": parts.next()?, "subject": parts.next()?, "date": parts.next()?, "author": parts.next()? }))
    });
    let operation = [
        ("MERGE_HEAD", "merge"),
        ("rebase-merge", "rebase"),
        ("rebase-apply", "rebase"),
        ("CHERRY_PICK_HEAD", "cherry-pick"),
        ("REVERT_HEAD", "revert"),
    ]
    .into_iter()
    .find_map(|(item, name)| {
        text(&["rev-parse", "--git-path", item])
            .filter(|path| dir.join(path).exists())
            .map(|_| name)
    });
    Ok(
        json!({ "isRepo": true, "root": root, "branch": branch, "detached": branch.is_none(), "upstream": upstream,
        "ahead": counts.next().unwrap_or_default(), "behind": counts.next().unwrap_or_default(), "operation": operation,
        "changes": changes, "truncated": truncated, "hasHead": latest.is_some(), "lastCommit": latest }),
    )
}

fn checked_git(cwd: &Path, args: &[&str]) -> Result<(), String> {
    let result = git(cwd, args, MAX_STATUS)?;
    if result.code != 0 || result.overflow {
        return Err(format!("Git {} failed (exit {})", args[0], result.code));
    }
    Ok(())
}

fn mutate_index(cwd: &Path, files: Option<&[String]>, staging: bool) -> Result<(), String> {
    let root = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&root);
    let mut paths = Vec::new();
    let changes = status_changes(dir)?;
    if let Some(files) = files {
        if files.len() > MAX_CHANGES {
            return Err("Too many selected paths".into());
        }
        for file in files {
            if !safe_relative(file) {
                return Err("Invalid repository path".into());
            }
            let change = changes
                .iter()
                .find(|change| {
                    change.path == *file
                        && if staging {
                            change.unstaged
                        } else {
                            change.staged
                        }
                })
                .ok_or("File has no changes in the requested index area")?;
            paths.push(change.path.as_str());
            if let Some(old) = change.old_path.as_deref() {
                paths.push(old);
            }
        }
        if paths.is_empty() {
            return Ok(());
        }
    }
    if staging {
        let mut args = vec!["add", "-A"];
        if files.is_some() {
            args.push("--");
            args.extend(paths);
        }
        return checked_git(dir, &args);
    }
    if !changes.iter().any(|change| change.staged) {
        return Ok(());
    }
    let head = git(dir, &["rev-parse", "--verify", "HEAD"], 128)?.code == 0;
    if head && files.is_none() {
        return checked_git(dir, &["reset", "-q"]);
    }
    let mut args = if head {
        vec!["restore", "--staged", "--"]
    } else {
        vec!["rm", "--cached", "-r", "-q", "--"]
    };
    if files.is_some() {
        args.extend(paths);
    } else {
        args.push(".");
    }
    checked_git(dir, &args)
}

pub fn stage(cwd: &Path, files: &[String]) -> Result<(), String> {
    mutate_index(cwd, Some(files), true)
}
pub fn unstage(cwd: &Path, files: &[String]) -> Result<(), String> {
    mutate_index(cwd, Some(files), false)
}
pub fn stage_all(cwd: &Path) -> Result<(), String> {
    mutate_index(cwd, None, true)
}
pub fn unstage_all(cwd: &Path) -> Result<(), String> {
    mutate_index(cwd, None, false)
}

pub fn commit(cwd: &Path, message: &str) -> Result<Value, String> {
    let message = message.trim();
    if message.is_empty() || message.encode_utf16().count() > 10_000 || message.contains('\0') {
        return Err("Invalid commit message".into());
    }
    let root = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&root);
    checked_git(dir, &["commit", "-m", message])?;
    let head = git(dir, &["rev-parse", "--short", "HEAD"], 128)?;
    if head.code != 0 || head.overflow {
        return Err("Commit created but could not read its hash".into());
    }
    Ok(json!({ "hash": head.text.trim() }))
}

#[derive(Default, serde::Deserialize)]
#[serde(default)]
pub struct SwitchOptions {
    pub create: bool,
    pub stash: bool,
}

pub fn branches(cwd: &Path) -> Result<Value, String> {
    let root = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&root);
    let out = git(
        dir,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname)%00%(HEAD)%00%(upstream:short)%00%(committerdate:relative)",
            "refs/heads",
            "refs/remotes",
        ],
        MAX_STATUS,
    )?;
    if out.code != 0 || out.overflow {
        return Err("Could not list Git branches within limits".into());
    }
    let mut local = Vec::new();
    let mut remote = Vec::new();
    let mut current = None;
    for line in out.text.lines() {
        let mut fields = line.splitn(4, '\0');
        let (Some(reference), Some(head), Some(upstream), Some(date)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        if let Some(name) = reference.strip_prefix("refs/heads/") {
            let active = head == "*";
            if active {
                current = Some(name);
            }
            local.push(json!({ "name": name, "current": active, "upstream": (!upstream.is_empty()).then_some(upstream), "date": date }));
        } else if let Some(name) = reference.strip_prefix("refs/remotes/") {
            let Some((_, local_name)) = name.split_once('/') else {
                continue;
            };
            if local_name != "HEAD" {
                remote.push(json!({ "name": name, "localName": local_name, "date": date }));
            }
        }
    }
    remote.retain(|entry| {
        !local
            .iter()
            .any(|branch| branch["name"] == entry["localName"])
    });
    // Unborn branches are absent from for-each-ref but still have a symbolic HEAD.
    let symbolic = git(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"], 4096)?;
    let current = current.or_else(|| {
        (symbolic.code == 0 && !symbolic.overflow).then(|| symbolic.text.trim_end_matches('\n'))
    });
    Ok(json!({ "current": current, "local": local, "remote": remote }))
}

pub fn create_worktree(
    cwd: &Path,
    repository: &str,
    branch: &str,
    base: Option<&str>,
    destination: &str,
) -> Result<String, String> {
    let current = root(cwd)?.ok_or("Not a Git repository")?;
    if current != repository {
        return Err("The terminal repository changed. Review the worktree details again.".into());
    }
    let dir = Path::new(&current);
    if branch.is_empty()
        || branch.starts_with('-')
        || branch == "HEAD"
        || git(
            dir,
            &["check-ref-format", &format!("refs/heads/{branch}")],
            4096,
        )?
        .code
            != 0
    {
        return Err("Invalid branch name".into());
    }
    let path = Path::new(destination);
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return Err("Enter an absolute destination without parent-directory components".into());
    }
    let parent = path
        .parent()
        .ok_or("Choose a new folder")?
        .canonicalize()
        .map_err(|_| "Destination parent folder must already exist")?;
    let path = parent.join(path.file_name().ok_or("Choose a new folder")?);
    if path.starts_with(dir.canonicalize().map_err(|e| e.to_string())?) {
        return Err("Choose a destination outside the original checkout".into());
    }
    if path.symlink_metadata().is_ok() {
        return Err(
            "Destination already exists and may contain changes. Choose a new folder.".into(),
        );
    }
    // Git for Windows cannot append .git to the verbatim prefix returned by canonicalize.
    #[cfg(windows)]
    let path = dunce::simplified(&path);
    let target = path.to_str().ok_or("Invalid destination")?;
    let reference = format!("refs/heads/{branch}");
    let exists = git(dir, &["show-ref", "--verify", "--quiet", &reference], 4096)?.code == 0;
    let mut args = vec!["worktree", "add"];
    let commit;
    if let Some(base) = base {
        if exists {
            return Err(
                "Branch already exists. Select the existing branch or choose a new name.".into(),
            );
        }
        if base != "HEAD" && !base.starts_with("refs/heads/") && !base.starts_with("refs/remotes/")
        {
            return Err("Invalid base branch".into());
        }
        if base != "HEAD" && git(dir, &["check-ref-format", base], 4096)?.code != 0 {
            return Err("Invalid base branch".into());
        }
        let resolved = git(
            dir,
            &["rev-parse", "--verify", &format!("{base}^{{commit}}")],
            4096,
        )?;
        if resolved.code != 0 {
            return Err("Base branch has no commit".into());
        }
        commit = resolved.text.trim().to_owned();
        args.extend(["-b", branch, "--", target, &commit]);
    } else {
        if !exists {
            return Err("Local branch no longer exists".into());
        }
        args.extend(["--", target, branch]);
    }
    let result = Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).trim().to_owned());
    }
    Ok(target.to_owned())
}

pub fn switch_branch(cwd: &Path, target: &str, options: SwitchOptions) -> Result<Value, String> {
    if target.is_empty()
        || target.encode_utf16().count() > 250
        || target.starts_with('-')
        || target.contains("@{")
        || target.contains('\0')
    {
        return Err("Invalid branch name".into());
    }
    let root = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&root);
    if git(dir, &["check-ref-format", "--branch", target], 4096)?.code != 0 {
        return Err("Invalid branch name".into());
    }
    let before = status(dir)?;
    if let Some(operation) = before["operation"].as_str() {
        return Err(format!(
            "Finish or abort the {operation} before switching branches"
        ));
    }
    let listing = branches(dir)?;
    let contains = |area: &str| {
        listing[area]
            .as_array()
            .is_some_and(|items| items.iter().any(|item| item["name"] == target))
    };
    let args = if options.create {
        if contains("local") {
            return Err("Branch already exists".into());
        }
        vec!["switch", "-c", target]
    } else if contains("local") {
        if listing["current"] == target {
            return Ok(json!({ "stashed": false }));
        }
        vec!["switch", "--no-guess", target]
    } else if contains("remote") {
        vec!["switch", "--track", target]
    } else {
        return Err("Unknown branch".into());
    };
    let stashed = options.stash
        && before["changes"]
            .as_array()
            .is_some_and(|changes| !changes.is_empty());
    let mut backup = None;
    if stashed {
        let old_stash = git(dir, &["rev-parse", "--verify", "refs/stash"], 4096)?;
        let message = format!("Shumora: before switching to {target}");
        checked_git(
            dir,
            &["stash", "push", "-u", "-q", "-m", &message, "--", "."],
        )?;
        let new_stash = git(dir, &["rev-parse", "--verify", "refs/stash"], 4096)?;
        if new_stash.code != 0 || new_stash.text == old_stash.text {
            return Err("Git did not save a new stash; branch was not switched".into());
        }
        backup = Some(new_stash.text.trim().to_owned());
    }
    if let Err(reason) = checked_git(dir, &args) {
        if let Some(backup) = backup {
            let current = branches(dir).ok().map(|state| state["current"].clone());
            let stayed =
                current.as_ref() == Some(&listing["current"]) && listing["current"].is_string();
            if stayed && checked_git(dir, &["stash", "apply", "--index", &backup]).is_ok() {
                return Err(format!(
                    "{reason}. Your changes were restored; the stash remains as a backup."
                ));
            }
            return Err(format!("{reason}. Your changes remain in the stash."));
        }
        return Err(reason);
    }
    Ok(json!({ "stashed": stashed }))
}

#[derive(Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PushOptions {
    pub branch: Option<String>,
    pub remote: Option<String>,
    pub set_upstream: bool,
    pub force: bool,
}

struct PushTarget {
    branch: String,
    remote: Option<String>,
    upstream: Option<String>,
    upstream_destination: Option<String>,
    source: String,
}

fn push_target(
    dir: &Path,
    selected: Option<&str>,
    requested_remote: Option<&str>,
) -> Result<PushTarget, String> {
    let listing = branches(dir)?;
    let branch = selected
        .filter(|name| !name.is_empty())
        .or_else(|| listing["current"].as_str())
        .ok_or("No branch selected")?;
    if branch.starts_with('-')
        || branch.len() > 1024
        || !listing["local"]
            .as_array()
            .is_some_and(|local| local.iter().any(|item| item["name"] == branch))
    {
        return Err("Unknown local Git branch".into());
    }
    let source = format!("refs/heads/{branch}");
    let tracking = git(
        dir,
        &[
            "for-each-ref",
            "--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream:short)",
            &source,
        ],
        16_384,
    )?;
    let tracked = if tracking.code == 0 && !tracking.overflow {
        tracking.text.lines().find_map(|line| {
            let mut fields = line.splitn(4, '\0');
            let reference = fields.next()?;
            let remote = fields.next()?;
            let destination = fields.next()?;
            let upstream = fields.next()?;
            (reference == source
                && !remote.is_empty()
                && destination.starts_with("refs/heads/")
                && !upstream.is_empty())
            .then_some((remote, destination, upstream))
        })
    } else {
        None
    };
    let names = git(dir, &["remote"], 65_536)?;
    if names.code != 0 || names.overflow {
        return Err("Could not list configured Git remotes".into());
    }
    let mut remotes = names
        .text
        .lines()
        .filter(|name| !name.is_empty() && !name.starts_with('-'));
    let first = remotes.clone().next();
    let remote = if let Some(requested) = requested_remote {
        if !remotes.any(|remote| remote == requested) {
            return Err("Unknown configured Git remote".into());
        }
        Some(requested)
    } else if let Some((tracked_remote, _, _)) = tracked
        .filter(|(tracked_remote, _, _)| remotes.clone().any(|remote| remote == *tracked_remote))
    {
        Some(tracked_remote)
    } else if remotes.any(|remote| remote == "origin") {
        Some("origin")
    } else {
        first
    };
    let effective = tracked.filter(|(name, _, _)| Some(*name) == remote);
    Ok(PushTarget {
        branch: branch.to_owned(),
        remote: remote.map(str::to_owned),
        source,
        upstream: effective.map(|(_, _, upstream)| upstream.to_owned()),
        upstream_destination: effective.map(|(_, dest, _)| dest.to_owned()),
    })
}

pub fn push_info(cwd: &Path, branch: Option<&str>) -> Result<Value, String> {
    let repo = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&repo);
    let target = push_target(dir, branch, None)?;
    let candidate = target.upstream.clone().or_else(|| {
        target
            .remote
            .as_ref()
            .map(|remote| format!("{remote}/{}", target.branch))
    });
    let mut base = None;
    let mut ahead = None;
    let mut behind = 0;
    if let Some(reference) = candidate.as_ref() {
        let range = format!("{}...{reference}", target.source);
        let out = git(
            dir,
            &["rev-list", "--left-right", "--count", &range, "--"],
            4096,
        )?;
        if out.code == 0 && !out.overflow {
            let mut fields = out
                .text
                .split_whitespace()
                .filter_map(|value| value.parse::<u64>().ok());
            ahead = fields.next();
            behind = fields.next().unwrap_or_default();
            base = Some(reference.clone());
        }
    }
    let range = base
        .as_ref()
        .map(|base| format!("{base}..{}", target.source))
        .unwrap_or_else(|| target.source.clone());
    let output = git(
        dir,
        &[
            "log",
            "--format=%h%x00%s%x00%cr%x00%an",
            "-n",
            "50",
            &range,
            "--",
        ],
        MAX_STATUS,
    )?;
    let commits = if output.code == 0 && !output.overflow {
        output.text.lines().filter_map(|line| {
            let mut fields = line.splitn(4, '\0');
            Some(json!({ "hash": fields.next()?, "subject": fields.next()?, "date": fields.next()?, "author": fields.next()? }))
        }).collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    Ok(
        json!({ "branch": target.branch, "remote": target.remote, "upstream": target.upstream.as_ref().or(base.as_ref()),
        "hasUpstream": target.upstream.is_some(), "ahead": ahead.unwrap_or(commits.len() as u64), "behind": behind, "commits": commits }),
    )
}

pub fn push(cwd: &Path, options: PushOptions) -> Result<(), String> {
    push_with_env(cwd, options, &[])
}
pub fn push_with_env(
    cwd: &Path,
    options: PushOptions,
    env: &[(&str, PathBuf)],
) -> Result<(), String> {
    let repo = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&repo);
    let target = push_target(dir, options.branch.as_deref(), options.remote.as_deref())?;
    let remote = target.remote.ok_or("No Git remote is configured")?;
    let destination = target
        .upstream_destination
        .unwrap_or_else(|| target.source.clone());
    let refspec = format!("{}:{destination}", target.source);
    let mut args = vec!["push", "--porcelain"];
    if options.force {
        args.push("--force-with-lease");
    }
    if options.set_upstream || target.upstream.is_none() {
        args.push("--set-upstream");
    }
    args.extend(["--", &remote, &refspec]);
    let result = git_with_env(dir, &args, MAX_STATUS, env)?;
    if result.code != 0 || result.overflow {
        return Err(format!(
            "Git push failed (exit {}). Verify your remote and credentials.",
            result.code
        ));
    }
    Ok(())
}

pub fn discard(
    cwd: &Path,
    file: &str,
    trash: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    if !safe_relative(file) || file.contains('\0') {
        return Err("Invalid repository path".into());
    }
    let root = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&root);
    let change = status_changes(dir)?
        .into_iter()
        .find(|change| change.path == file && change.unstaged)
        .ok_or("File has no unstaged changes")?;
    if change.status == "conflicted" {
        return Err("Resolve the conflict before discarding".into());
    }
    if change.status == "untracked" {
        let target = dir.join(file);
        let root = dir.canonicalize().map_err(|error| error.to_string())?;
        let parent = target
            .parent()
            .ok_or("Missing parent directory")?
            .canonicalize()
            .map_err(|error| error.to_string())?;
        if !parent.starts_with(&root) {
            return Err("File is outside the repository".into());
        }
        return trash(&parent.join(target.file_name().ok_or("Missing file name")?));
    }
    checked_git(dir, &["restore", "--worktree", "--", file])
}

pub struct CommitContext {
    pub recent: Vec<String>,
    pub stat: String,
    pub patch: String,
    pub truncated: bool,
}

pub fn commit_context(cwd: &Path) -> Result<CommitContext, String> {
    let root = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&root);
    if !status_changes(dir)?.iter().any(|change| change.staged) {
        return Err("Stage changes before generating a message".into());
    }
    let recent = git(dir, &["log", "-n", "15", "--format=%s"], 64 * 1024)?;
    if recent.overflow {
        return Err("Recent commit subjects exceed the size limit".into());
    }
    let stat = git(
        dir,
        &[
            "diff",
            "--cached",
            "-M",
            "--stat=120",
            "--no-ext-diff",
            "--no-textconv",
        ],
        128 * 1024,
    )?;
    if stat.code != 0 || stat.overflow {
        return Err("Could not review staged file names within limits".into());
    }
    let names = git(
        dir,
        &[
            "diff",
            "--cached",
            "--name-only",
            "-z",
            "--no-ext-diff",
            "--no-textconv",
        ],
        128 * 1024,
    )?;
    if names.code != 0 || names.overflow {
        return Err("Could not check staged file names".into());
    }
    let patch = git(
        dir,
        &["diff", "--cached", "-M", "--no-ext-diff", "--no-textconv"],
        MAX_PATCH,
    )?;
    if patch.overflow || patch.code != 0 || patch.text.len() > 24_000 {
        return Err(
            "The staged diff is too large to review safely. Stage a smaller change and try again."
                .into(),
        );
    }
    Ok(CommitContext {
        recent: recent.text.lines().map(str::to_owned).collect(),
        stat: format!("{}\n{}", names.text.replace('\0', "\n"), stat.text),
        patch: patch.text,
        truncated: false,
    })
}

pub fn diff(cwd: &Path, file: &str, area: Area) -> Result<Value, String> {
    if !safe_relative(file) {
        return Err("Invalid repository path".into());
    }
    let root = root(cwd)?.ok_or("Not a Git repository")?;
    let dir = Path::new(&root);
    let change = status_changes(dir)?
        .into_iter()
        .find(|c| c.path == file)
        .ok_or("File has no pending changes")?;
    if (area == Area::Staged && !change.staged) || (area == Area::Unstaged && !change.unstaged) {
        return Err("File has no changes in this diff area".into());
    }
    let untracked = change.status == "untracked";
    let mut args = vec!["diff", "--no-ext-diff", "--no-textconv"];
    if untracked {
        args.extend(["--no-index", "--", "/dev/null", file]);
    } else {
        if area == Area::Staged {
            args.extend(["--cached", "-M"]);
        }
        if change.status == "conflicted"
            && git(dir, &["rev-parse", "--verify", "HEAD"], 128)?.code == 0
        {
            args.push("HEAD");
        }
        args.extend(["--", file]);
        if let Some(old) = change.old_path.as_deref().filter(|_| area == Area::Staged) {
            args.push(old);
        }
    }
    let result = git(dir, &args, MAX_PATCH)?;
    if !result.overflow && result.code != 0 && !(untracked && result.code == 1) {
        return Err("Git diff failed".into());
    }
    let binary = result.text.lines().any(|line| {
        line == "GIT binary patch"
            || (line.starts_with("Binary files ") && line.ends_with(" differ"))
    });
    Ok(
        json!({ "path": file, "area": area, "untracked": untracked, "binary": binary, "tooLarge": result.overflow, "patch": if binary { "" } else { &result.text } }),
    )
}
