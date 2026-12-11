use shumora_tauri::{
    preferences::{LauncherProfile, Preferences},
    sessions::Agent,
};
use std::fs;
use uuid::Uuid;

#[test]
fn default_agent_is_persisted_and_selection_rejects_unavailable_agents() {
    let dir = std::env::temp_dir().join(format!("shumora-preferences-{}", Uuid::new_v4()));
    let path = dir.join("shumora.sqlite");
    {
        let prefs = Preferences::open(&path).unwrap();
        assert_eq!(prefs.status(true, true).unwrap().active, Agent::Pi);
        assert!(prefs.select(Agent::OpenCode, true, false).is_err());
        assert_eq!(prefs.status(true, true).unwrap().active, Agent::Pi);
        assert_eq!(
            prefs.select(Agent::OpenCode, true, true).unwrap().active,
            Agent::OpenCode
        );
    }
    let prefs = Preferences::open(&path).unwrap();
    assert_eq!(prefs.status(true, true).unwrap().active, Agent::OpenCode);
    assert!(prefs.status(true, true).unwrap().can_change);
    drop(prefs);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn launcher_profiles_persist_literal_arguments_and_allow_unavailable_executables() {
    let dir = std::env::temp_dir().join(format!("shumora-preferences-{}", Uuid::new_v4()));
    let path = dir.join("shumora.sqlite");
    let prefs = Preferences::open(&path).unwrap();
    let missing = dir
        .join("missing executable")
        .to_string_lossy()
        .into_owned();
    let args = vec![
        "with spaces".to_owned(),
        "$(literal); *".to_owned(),
        String::new(),
    ];
    assert!(prefs.launcher_profiles().unwrap().is_empty());
    let (id, _) = prefs
        .save_launcher_profile(
            None,
            LauncherProfile {
                name: " Local tool ".to_owned(),
                executable: missing.clone(),
                args: args.clone(),
            },
        )
        .unwrap();
    drop(prefs);

    let prefs = Preferences::open(&path).unwrap();
    let saved = prefs.launcher_profile(&id).unwrap();
    assert_eq!(saved.name, "Local tool");
    assert_eq!(saved.executable, missing);
    assert_eq!(saved.args, args);
    assert!(
        prefs
            .save_launcher_profile(
                Some(id.clone()),
                LauncherProfile {
                    name: "Invalid".into(),
                    executable: "./project-tool".into(),
                    args: vec![],
                }
            )
            .is_err()
    );
    assert_eq!(prefs.launcher_profile(&id).unwrap().name, "Local tool");
    let (updated_id, _) = prefs
        .save_launcher_profile(
            Some(id.clone()),
            LauncherProfile {
                name: "Updated tool".into(),
                ..saved
            },
        )
        .unwrap();
    assert_eq!(updated_id, id);
    assert_eq!(prefs.launcher_profile(&id).unwrap().name, "Updated tool");
    prefs.delete_launcher_profile(&id).unwrap();
    assert!(prefs.launcher_profile(&id).is_err());
    assert!(prefs.launcher_profiles().unwrap().is_empty());
    drop(prefs);
    fs::remove_dir_all(dir).unwrap();
}
