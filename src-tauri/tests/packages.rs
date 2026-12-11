use shumora_tauri::packages::{
    catalog_url, gallery_redirect, package_status, parse_catalog, valid_package_name,
};
use std::fs;

#[test]
fn parses_gallery_and_validates_urls_and_package_names() {
    let html = r#"<aside class="packages-action-bar"></aside><article data-package-card="true" data-package-name="@example/good" data-package-types="skill theme" data-package-downloads="12"><p class="packages-desc">Safe &amp; listed</p><div class="packages-meta"><span>Example</span></div><a href="https://example.org/?package-version=1.2.3">Report</a><a href="https://user:pass@example.org/">Repo</a></article><article data-package-card="true" data-package-name="../bad"></article><a href="/packages?page=4">4</a>"#;
    let result = parse_catalog(html, 2).unwrap();
    assert_eq!(result.pages, 4);
    assert_eq!(result.items.len(), 1);
    assert_eq!(result.items[0].description, "Safe & listed");
    assert_eq!(result.items[0].version, "1.2.3");
    assert!(result.items[0].repository.is_none());
    assert!(!valid_package_name("@./pkg"));
    assert!(
        catalog_url(2, "?a=b&c=d", "skill", "name")
            .unwrap()
            .query_pairs()
            .any(|(k, v)| k == "name" && v == "?a=b&c=d")
    );
    assert!(parse_catalog("<h1>Bad upstream</h1>", 1).is_err());
    assert_eq!(
        gallery_redirect("/packages?type=skill").unwrap().as_str(),
        "https://pi.dev/packages?type=skill"
    );
    assert!(gallery_redirect("https://example.com/packages").is_err());
    assert!(gallery_redirect("https://pi.dev/api/admin").is_err());
}

#[test]
fn distinguishes_configured_uninstalled_and_confirmed_personal_packages() {
    let dir = std::env::temp_dir().join(format!("shumora-package-test-{}", uuid::Uuid::new_v4()));
    let pkg = dir.join("npm/node_modules/@example/pkg");
    fs::create_dir_all(&pkg).unwrap();
    fs::write(
        dir.join("settings.json"),
        r#"{"packages":[{"source":"npm:@example/pkg@1.2.3"}]}"#,
    )
    .unwrap();
    let before = package_status(&dir, "@example/pkg").unwrap();
    assert!(before.configured && !before.installed);
    fs::write(
        pkg.join("package.json"),
        r#"{"name":"@example/pkg","version":"1.2.3"}"#,
    )
    .unwrap();
    let installed = package_status(&dir, "@example/pkg").unwrap();
    assert_eq!(installed.installed_version.as_deref(), Some("1.2.3"));
    assert!(installed.installed);
    assert!(package_status(&dir, "@../pkg").is_err());
    fs::remove_dir_all(dir).unwrap();
}
