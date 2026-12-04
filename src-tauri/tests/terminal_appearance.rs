use shumora_tauri::terminal_appearance::load_ghostty;
use std::{fs, path::PathBuf};
use uuid::Uuid;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("shumora-appearance-{}", Uuid::new_v4()));
        fs::create_dir_all(root.join("themes")).unwrap();
        fs::create_dir(root.join("system-themes")).unwrap();
        Self(root)
    }
    fn write(&self, relative: &str, content: &str) {
        fs::write(self.0.join(relative), content).unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn imports_ghostty_named_theme_and_overrides_with_config_values() {
    let fixture = Fixture::new();
    fixture.write(
        "system-themes/Light Sample",
        "background = f0f0f0\nforeground = 101010\n",
    );
    fixture.write(
        "themes/Dark Sample",
        "background = #101820\nforeground = #DEDEDE\npalette = 1=#992200\ncursor-color = #ffffff\n",
    );
    fixture.write("config", "font-size = 13.5\nfont-family = JetBrains Mono\n");
    fixture.write("config.ghostty", "theme = light:Light Sample,dark:Dark Sample\nfont-family = \"Noto Sans Mono CJK SC\"\npalette = 1=#ffaa11\npalette = 15 = #dedede\npalette = 16=#abcdef\nselection-background = #444444\n");
    let system = fixture.0.join("system-themes");
    let dark = load_ghostty(&fixture.0, &[&system], true);
    assert_eq!(
        dark.colors.get("background").map(String::as_str),
        Some("#101820")
    );
    assert_eq!(
        dark.colors.get("foreground").map(String::as_str),
        Some("#dedede")
    );
    assert_eq!(
        dark.colors.get("cursor").map(String::as_str),
        Some("#ffffff")
    );
    assert_eq!(dark.colors.get("red").map(String::as_str), Some("#ffaa11"));
    assert_eq!(
        dark.colors.get("brightWhite").map(String::as_str),
        Some("#dedede")
    );
    assert_eq!(
        dark.colors.get("selectionBackground").map(String::as_str),
        Some("#444444")
    );
    assert_eq!(dark.colors.len(), 6);
    assert_eq!(
        dark.font_families,
        ["JetBrains Mono", "Noto Sans Mono CJK SC"]
    );
    assert_eq!(dark.font_size_points, Some(13.5));
    let light = load_ghostty(&fixture.0, &[&system], false);
    assert_eq!(
        light.colors.get("background").map(String::as_str),
        Some("#f0f0f0")
    );
}

#[test]
fn ignores_unrecognized_values_and_does_not_follow_theme_paths_or_includes() {
    let fixture = Fixture::new();
    let empty = load_ghostty(&fixture.0, &[], false);
    assert!(empty.colors.is_empty());
    assert_eq!(empty.font_size_points, None);
    fixture.write("outside", "background = #abcdef\n");
    fixture.write("config.ghostty", "theme = ../outside\nconfig-file = outside\nbackground = invalid\nforeground = #112233\nfont-family = bad; url(foo)\nfont-size = 100000\npalette = 7=#fff\n");
    let custom = load_ghostty(&fixture.0, &[], false);
    assert_eq!(
        custom.colors.get("foreground").map(String::as_str),
        Some("#112233")
    );
    assert_eq!(custom.colors.len(), 1);
    assert!(custom.font_families.is_empty());
    assert_eq!(custom.font_size_points, None);
}
