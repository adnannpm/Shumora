#![cfg(target_os = "linux")]
use shumora_tauri::tool_cache::ToolCache;
use std::{fs, os::unix::fs::symlink};

#[test]
fn clears_only_allowlisted_metadata_and_never_follows_links() {
    let root = std::env::temp_dir().join(format!("shumora-cache-test-{}", uuid::Uuid::new_v4()));
    let cache = root.join("cache");
    fs::create_dir_all(cache.join("pi")).unwrap();
    let outside = root.join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("models.json"), "outside").unwrap();
    symlink(&outside, cache.join("opencode")).unwrap();
    symlink(
        outside.join("models.json"),
        cache.join("pi/9router-model-metadata.json"),
    )
    .unwrap();
    fs::write(cache.join("pi/9router-discovery-cache.json"), "mock").unwrap();
    fs::write(cache.join("pi/extension.js"), "keep").unwrap();
    let service = ToolCache::new(cache.clone());
    assert_eq!(service.scan().total_bytes, 4);
    assert_eq!(service.clear().unwrap().freed_bytes, Some(4));
    assert!(!cache.join("pi/9router-discovery-cache.json").exists());
    assert!(cache.join("pi/extension.js").exists());
    assert!(
        fs::symlink_metadata(cache.join("pi/9router-model-metadata.json"))
            .unwrap()
            .is_symlink()
    );
    assert_eq!(
        fs::read_to_string(outside.join("models.json")).unwrap(),
        "outside"
    );
    fs::remove_dir_all(root).unwrap();
}
