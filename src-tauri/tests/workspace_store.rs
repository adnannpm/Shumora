use serde_json::{Value, json};
use shumora_tauri::workspace_store::{
    LoadedProfile, SavedSession, Workspace, import_legacy, load, load_profile, newest_snapshot,
    save, save_profile, save_snapshot,
};
use std::{fs, path::PathBuf};
use uuid::Uuid;

#[test]
fn round_trips_terminal_metadata_and_refuses_corrupt_profiles_without_rewriting() {
    let dir = std::env::temp_dir().join(format!("shumora-test-{}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("workspace-terminals.json");
    assert_eq!(load(&path).unwrap(), None);
    let tab = SavedSession {
        id: "id-one".into(),
        name: "Saved tab".into(),
        cwd: dir.clone(),
        resume: None,
    };
    save(&path, std::slice::from_ref(&tab)).unwrap();
    let json: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(
        json,
        serde_json::json!([{ "id": "id-one", "name": "Saved tab", "cwd": dir }])
    );
    assert_eq!(load(&path).unwrap(), Some(vec![tab]));
    fs::write(&path, b"not json").unwrap();
    assert!(load(&path).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"not json");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn imports_legacy_tab_metadata_without_touching_source_or_replacing_destination() {
    let dir = std::env::temp_dir().join(format!("shumora-import-{}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let source = dir.join("source.json");
    let dest = dir.join("target.json");
    let old = serde_json::to_vec(&json!([{
        "id": "first", "name": "Old tab", "cwd": dir, "agent": "opencode"
    }])).unwrap();
    fs::write(&source, &old).unwrap();
    assert_eq!(import_legacy(&source, &dest).unwrap(), 1);
    let json: serde_json::Value = serde_json::from_slice(&fs::read(&dest).unwrap()).unwrap();
    assert_eq!(
        json,
        serde_json::json!([{ "id": "first", "name": "Old tab", "cwd": dir }])
    );
    assert_eq!(fs::read(&source).unwrap(), old);
    let original = fs::read(&dest).unwrap();
    assert!(import_legacy(&source, &dest).is_err());
    assert!(import_legacy(&source, &source).is_err());
    assert_eq!(fs::read(&dest).unwrap(), original);
    fs::remove_dir_all(dir).unwrap();
}

struct ProfileFixture(PathBuf);

impl ProfileFixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("shumora-recovery-{}", Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }

    fn primary(&self) -> PathBuf {
        self.0.join("workspace-terminals.json")
    }

    fn snapshots(&self) -> Vec<(PathBuf, Value)> {
        fs::read_dir(&self.0)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| {
                path.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("workspace-recovery-")
            })
            .map(|path| {
                let value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
                (path, value)
            })
            .collect()
    }
}

impl Drop for ProfileFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn workspace(name: &str) -> Workspace {
    serde_json::from_value(json!({
        "tabs": [{ "id": "a", "name": name, "cwd": std::env::temp_dir(), "output": "terminal buffer", "credential": "test-secret" }],
        "layout": {
            "active": "work",
            "spaces": [{
                "id": "work", "name": "Work",
                "layout": {
                    "groups": [{ "ids": ["a"], "active": "a" }],
                    "focused": 0, "orientation": "right", "tree": 0,
                    "output": "terminal buffer"
                }
            }]
        }
    })).unwrap()
}

#[test]
fn snapshots_keep_five_matched_metadata_only_versions_and_skip_duplicates() {
    let fixture = ProfileFixture::new();
    let path = fixture.primary();
    for now in 1..=7 {
        save_snapshot(&path, &workspace(&format!("Tab {now}")), now).unwrap();
    }
    save_snapshot(&path, &workspace("Tab 7"), 8).unwrap();
    let mut dates = fixture
        .snapshots()
        .into_iter()
        .map(|(_, snapshot)| {
            let payload = &snapshot["workspace"];
            assert_eq!(payload["tabs"][0].as_object().unwrap().len(), 3);
            assert!(!payload.to_string().contains("terminal buffer"));
            assert!(!payload.to_string().contains("test-secret"));
            snapshot["saved_at"].as_u64().unwrap()
        })
        .collect::<Vec<_>>();
    dates.sort_unstable();
    assert_eq!(dates, [3, 4, 5, 6, 7]);
    let newest = newest_snapshot(&path, 8).unwrap();
    assert_eq!(newest.workspace, workspace("Tab 7"));

    let mut mismatched = workspace("Wrong tab");
    mismatched.tabs[0].id = "different".into();
    assert!(save_snapshot(&path, &mismatched, 9).is_err());
    assert_eq!(
        newest_snapshot(&path, 9).unwrap().workspace,
        newest.workspace
    );
}

#[test]
fn truncated_primary_and_invalid_snapshots_are_left_intact_during_lookup() {
    let fixture = ProfileFixture::new();
    let path = fixture.primary();
    let month = 30 * 24 * 60 * 60 * 1_000;
    let now = month + 500;
    for timestamp in [1, now - 4, now - 3, now - 2, now - 1] {
        save_snapshot(&path, &workspace(&format!("Tab {timestamp}")), timestamp).unwrap();
    }
    for (file, mut snapshot) in fixture.snapshots() {
        match now - snapshot["saved_at"].as_u64().unwrap() {
            1 => fs::write(file, b"{\"version\":").unwrap(),
            2 => {
                snapshot["workspace"]["layout"]["spaces"][0]["layout"]["tree"] = json!(8);
                fs::write(file, snapshot.to_string()).unwrap();
            }
            3 => {
                snapshot["version"] = json!(0);
                fs::write(file, snapshot.to_string()).unwrap();
            }
            _ => {}
        }
    }
    let truncated = b"{\"version\":1,\"workspace\":";
    fs::write(&path, truncated).unwrap();
    assert!(load_profile(&path).is_err());
    let result = newest_snapshot(&path, now).unwrap();
    assert_eq!(result.workspace, workspace(&format!("Tab {}", now - 4)));
    assert_eq!(fs::read(&path).unwrap(), truncated);
    save_profile(&path, &result.workspace).unwrap();
    assert!(
        matches!(load_profile(&path).unwrap(), Some(LoadedProfile::Current(restored)) if restored == result.workspace)
    );
    assert!(newest_snapshot(&path, now + month).is_none());
}

#[test]
fn a_corrupt_layout_preserves_valid_tab_metadata_and_has_no_backup_on_first_start() {
    let fixture = ProfileFixture::new();
    let path = fixture.primary();
    assert!(load_profile(&path).unwrap().is_none());
    assert!(newest_snapshot(&path, 10).is_none());
    let corrupt = json!({
        "version": 1,
        "workspace": {
            "tabs": [{ "id": "a", "name": "Existing tab", "cwd": fixture.0 }],
            "layout": { "active": "missing", "spaces": [] }
        }
    })
    .to_string();
    fs::write(&path, &corrupt).unwrap();
    assert!(
        matches!(load_profile(&path).unwrap(), Some(LoadedProfile::InvalidLayout(tabs)) if tabs[0].name == "Existing tab")
    );
    assert!(newest_snapshot(&path, 10).is_none());
    assert_eq!(fs::read_to_string(&path).unwrap(), corrupt);
}
