use shumora_tauri::workspace_store::{SavedSession, import_legacy, load, save};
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
        cwd: PathBuf::from("/tmp"),
    };
    save(&path, std::slice::from_ref(&tab)).unwrap();
    let json: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(
        json,
        serde_json::json!([{ "id": "id-one", "name": "Saved tab", "cwd": "/tmp" }])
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
    let old = br#"[{"id":"first","name":"Old tab","cwd":"/tmp","agent":"opencode"}]"#;
    fs::write(&source, old).unwrap();
    assert_eq!(import_legacy(&source, &dest).unwrap(), 1);
    let json: serde_json::Value = serde_json::from_slice(&fs::read(&dest).unwrap()).unwrap();
    assert_eq!(json, serde_json::json!([{ "id": "first", "name": "Old tab", "cwd": "/tmp" }]));
    assert_eq!(fs::read(&source).unwrap(), old);
    let original = fs::read(&dest).unwrap();
    assert!(import_legacy(&source, &dest).is_err());
    assert!(import_legacy(&source, &source).is_err());
    assert_eq!(fs::read(&dest).unwrap(), original);
    fs::remove_dir_all(dir).unwrap();
}
