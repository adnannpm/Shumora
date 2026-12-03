use shumora_tauri::{preferences::Preferences, sessions::Agent};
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
