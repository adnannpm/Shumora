use shumora_tauri::{
    sessions::Agent,
    workspace_store::{SavedSession, load, save},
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
        cwd: PathBuf::from("/tmp"),
        agent: Agent::Pi,
    };
    save(&path, std::slice::from_ref(&tab)).unwrap();
    assert_eq!(load(&path).unwrap(), Some(vec![tab]));
    fs::write(&path, b"not json").unwrap();
    assert!(load(&path).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"not json");
    fs::remove_dir_all(dir).unwrap();
}
