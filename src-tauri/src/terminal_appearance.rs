use serde::Serialize;
use std::{collections::BTreeMap, fs, io::Read, path::Path};

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalAppearance {
    pub colors: BTreeMap<&'static str, String>,
    pub font_families: Vec<String>,
    pub font_size_points: Option<f64>,
}

const ANSI: [&str; 16] = [
    "black",
    "red",
    "green",
    "yellow",
    "blue",
    "magenta",
    "cyan",
    "white",
    "brightBlack",
    "brightRed",
    "brightGreen",
    "brightYellow",
    "brightBlue",
    "brightMagenta",
    "brightCyan",
    "brightWhite",
];

fn read_config(path: &Path) -> Option<String> {
    const LIMIT: u64 = 128 * 1024;
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > LIMIT {
        return None;
    }
    let mut text = String::new();
    fs::File::open(path)
        .ok()?
        .take(LIMIT + 1)
        .read_to_string(&mut text)
        .ok()?;
    (text.len() as u64 <= LIMIT).then_some(text)
}

fn entries(text: &str) -> impl Iterator<Item = (&str, &str)> {
    text.lines().filter_map(|line| {
        let (key, value) = line.split_once('=')?;
        let value = value.trim();
        Some((
            key.trim(),
            value
                .strip_prefix('"')
                .and_then(|s| s.strip_suffix('"'))
                .unwrap_or(value),
        ))
    })
}

fn theme_name(value: &str, dark: bool) -> Option<&str> {
    let name = if value.starts_with("light:") || value.starts_with("dark:") {
        let prefix = if dark { "dark:" } else { "light:" };
        value
            .split(',')
            .find_map(|part| part.trim().strip_prefix(prefix))?
            .trim()
    } else {
        value
    };
    (!name.is_empty()
        && name.len() <= 128
        && !matches!(name, "." | "..")
        && !name.contains(['/', '\\'])
        && !name.chars().any(char::is_control))
    .then_some(name)
}

fn apply(text: &str, appearance: &mut TerminalAppearance) {
    for (key, value) in entries(text) {
        let color = match key {
            "font-family" => {
                if value.is_empty() {
                    appearance.font_families.clear();
                } else if value.len() <= 128
                    && appearance.font_families.len() < 8
                    && value
                        .chars()
                        .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.'))
                {
                    appearance.font_families.push(value.to_owned());
                }
                continue;
            }
            "font-size" => {
                appearance.font_size_points = value
                    .parse()
                    .ok()
                    .filter(|size| (4.0..=72.0).contains(size));
                continue;
            }
            "background" => Some("background"),
            "foreground" => Some("foreground"),
            "cursor-color" => Some("cursor"),
            "cursor-text" => Some("cursorAccent"),
            "selection-background" => Some("selectionBackground"),
            "selection-foreground" => Some("selectionForeground"),
            "palette" => {
                if let Some((index, hex)) = value.split_once('=')
                    && let Ok(index) = index.trim().parse::<usize>()
                    && let Some(key) = ANSI.get(index)
                {
                    apply_color(appearance, key, hex.trim());
                }
                continue;
            }
            _ => None,
        };
        if let Some(color) = color {
            apply_color(appearance, color, value);
        }
    }
}

fn apply_color(appearance: &mut TerminalAppearance, key: &'static str, value: &str) {
    let hex = value.strip_prefix('#').unwrap_or(value);
    if hex.len() == 6 && hex.bytes().all(|c| c.is_ascii_hexdigit()) {
        appearance
            .colors
            .insert(key, format!("#{}", hex.to_ascii_lowercase()));
    }
}

/// Read only display settings; do not interpret includes or execute Ghostty.
pub fn load_ghostty(config_dir: &Path, system_themes: &[&Path], dark: bool) -> TerminalAppearance {
    let configs: Vec<_> = ["config", "config.ghostty"]
        .iter()
        .filter_map(|file| read_config(&config_dir.join(file)))
        .collect();
    let user_themes = config_dir.join("themes");
    let mut result = TerminalAppearance::default();
    if let Some(name) = configs
        .iter()
        .flat_map(|text| entries(text))
        .filter(|(key, _)| *key == "theme")
        .last()
        .and_then(|(_, name)| theme_name(name, dark))
        && let Some(theme) = std::iter::once(user_themes.as_path())
            .chain(system_themes.iter().copied())
            .find_map(|dir| read_config(&dir.join(name)))
    {
        apply(&theme, &mut result);
    }
    for config in configs {
        apply(&config, &mut result);
    }
    result
}
