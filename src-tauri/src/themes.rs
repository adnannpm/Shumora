use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    env,
    ffi::{OsStr, OsString},
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    sync::LazyLock,
};
use url::Url;

pub const THEME_SCHEMA: &str = "shumora-theme/v1";
pub const REGISTRY_SCHEMA: &str = "shumora-theme-registry/v1";
pub const DEFAULT_REGISTRY_URL: &str = "https://www.shumora.my.id/registry.json";
pub const MAX_THEME_BYTES: usize = 64 * 1024;
pub const MAX_REGISTRY_BYTES: usize = 512 * 1024;
pub const MAX_INSTALLED_THEMES: usize = 50;

static SLUG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z0-9][a-z0-9-]{0,63}$").unwrap());
static VERSION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$").unwrap());
static HEX_COLOR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^#[0-9a-fA-F]{6}$").unwrap());
static SHA256_HEX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9a-fA-F]{64}$").unwrap());
static REPO_SEGMENT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$").unwrap());
static GIT_REF: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$").unwrap());

const RESERVED_IDS: &[&str] = &["light", "dark", "default-terminal", "auto"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    Light,
    Dark,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemeColors {
    pub surface: String,
    pub sidebar: String,
    pub canvas: String,
    pub line: String,
    pub text: String,
    pub muted: String,
    pub accent: String,
    pub accent_contrast: String,
    pub focus: String,
    pub selected: String,
    pub selected_text: String,
    pub danger: String,
    pub success: String,
    pub warning: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemeManifest {
    pub schema: String,
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    #[serde(default)]
    pub description: String,
    pub mode: ThemeMode,
    pub colors: ThemeColors,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RegistryPreview {
    pub surface: String,
    pub sidebar: String,
    pub canvas: String,
    pub accent: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RegistryEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub mode: ThemeMode,
    #[serde(default)]
    pub description: String,
    pub repository: String,
    #[serde(rename = "ref")]
    pub ref_name: String,
    pub manifest: String,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub preview: RegistryPreview,
    #[serde(skip_deserializing, default)]
    pub installed: bool,
    #[serde(skip_deserializing, default, skip_serializing_if = "Option::is_none")]
    pub installed_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemeRegistry {
    pub schema: String,
    pub themes: Vec<RegistryEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InstallTarget {
    RegistryId(String),
    GitHub {
        repository: String,
        reference: String,
        manifest: String,
    },
    LocalFile(PathBuf),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliCommand {
    Install(String),
    Remove(String),
    List,
    Help,
}

fn config_dir() -> PathBuf {
    #[cfg(windows)]
    if let Some(config) = env::var_os("APPDATA").map(PathBuf::from).filter(|p| p.is_absolute()) {
        return config.join("shumora");
    }
    env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| {
            env::var_os("HOME")
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
                .map(|home| home.join(".config"))
        })
        .unwrap_or_else(|| PathBuf::from(".config"))
        .join("shumora")
}

pub fn themes_dir() -> PathBuf {
    config_dir().join("themes")
}

pub fn cli_bin_dir() -> PathBuf {
    config_dir().join("bin")
}

pub fn prepend_path(current: Option<&OsStr>, dir: &Path) -> OsString {
    let mut paths: Vec<PathBuf> = vec![dir.to_path_buf()];
    if let Some(existing) = current {
        for entry in env::split_paths(existing) {
            if entry != dir {
                paths.push(entry);
            }
        }
    }
    env::join_paths(paths).unwrap_or_else(|_| dir.as_os_str().to_os_string())
}

#[cfg(unix)]
pub fn ensure_cli_shim(bin_dir: &Path, executable: &Path) -> Result<PathBuf, String> {
    if !executable.is_absolute() {
        return Err("Executable path must be absolute".into());
    }
    fs::create_dir_all(bin_dir).map_err(|e| format!("Could not create CLI bin directory: {e}"))?;
    let link = bin_dir.join("shumora");
    if let Ok(meta) = fs::symlink_metadata(&link) {
        if meta.file_type().is_symlink() {
            if fs::read_link(&link).ok().as_deref() == Some(executable) {
                return Ok(link);
            }
        } else {
            return Err("Refusing to overwrite non-symlink shumora entry in CLI bin dir".into());
        }
    }
    let temp = bin_dir.join(format!(".shumora-shim-{}", uuid::Uuid::new_v4()));
    std::os::unix::fs::symlink(executable, &temp)
        .map_err(|e| format!("Could not create shumora CLI shim: {e}"))?;
    if let Err(error) = fs::rename(&temp, &link) {
        let _ = fs::remove_file(&temp);
        return Err(format!("Could not install shumora CLI shim: {error}"));
    }
    Ok(link)
}

pub fn valid_theme_id(id: &str) -> bool {
    SLUG.is_match(id) && !RESERVED_IDS.contains(&id)
}

pub fn valid_hex_color(value: &str) -> bool {
    HEX_COLOR.is_match(value)
}

fn valid_text(value: &str, max_chars: usize, allow_empty: bool) -> bool {
    let trimmed = value.trim();
    if !allow_empty && trimmed.is_empty() {
        return false;
    }
    trimmed.chars().count() <= max_chars && !value.chars().any(char::is_control)
}

pub fn valid_repository(repo: &str) -> bool {
    let Some((owner, name)) = repo.split_once('/') else {
        return false;
    };
    !name.contains('/')
        && REPO_SEGMENT.is_match(owner)
        && REPO_SEGMENT.is_match(name)
        && !matches!(owner, "." | "..")
        && !matches!(name, "." | "..")
}

pub fn valid_git_ref(reference: &str) -> bool {
    GIT_REF.is_match(reference)
        && !reference.contains("..")
        && !reference.ends_with('/')
        && !reference.ends_with(".lock")
}

fn valid_repo_path(path: &str) -> bool {
    if path.is_empty()
        || path.len() > 200
        || path.starts_with('/')
        || path.contains('\\')
        || path.chars().any(char::is_control)
    {
        return false;
    }
    path.split('/').all(|segment| {
        !segment.is_empty()
            && !matches!(segment, "." | "..")
            && segment
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    })
}

pub fn valid_manifest_path(path: &str) -> bool {
    is_toml_path(Path::new(path)) && valid_repo_path(path)
}

fn is_toml_path(path: &Path) -> bool {
    path.extension() == Some(OsStr::new("toml"))
}

fn local_theme_target(path: PathBuf) -> Result<InstallTarget, String> {
    if !is_toml_path(&path) {
        return Err("Choose a .toml theme file.".into());
    }
    Ok(InstallTarget::LocalFile(path))
}

fn validate_colors(colors: &ThemeColors) -> Result<(), String> {
    let fields = [
        ("surface", &colors.surface),
        ("sidebar", &colors.sidebar),
        ("canvas", &colors.canvas),
        ("line", &colors.line),
        ("text", &colors.text),
        ("muted", &colors.muted),
        ("accent", &colors.accent),
        ("accentContrast", &colors.accent_contrast),
        ("focus", &colors.focus),
        ("selected", &colors.selected),
        ("selectedText", &colors.selected_text),
        ("danger", &colors.danger),
        ("success", &colors.success),
        ("warning", &colors.warning),
    ];
    for (name, value) in fields {
        if !valid_hex_color(value) {
            return Err(format!(
                "Theme color '{name}' must be a 6-digit hex color like #1d161b"
            ));
        }
    }
    Ok(())
}

pub fn parse_theme(raw: &str) -> Result<ThemeManifest, String> {
    if raw.len() > MAX_THEME_BYTES {
        return Err("Theme file exceeds the 64 KiB limit".into());
    }
    let manifest: ThemeManifest =
        toml::from_str(raw).map_err(|e| format!("Invalid theme TOML: {e}"))?;
    if manifest.schema != THEME_SCHEMA {
        return Err(format!("Unsupported theme schema '{}'", manifest.schema));
    }
    if !valid_theme_id(&manifest.id) {
        return Err(format!("Invalid or reserved theme id '{}'", manifest.id));
    }
    if !valid_text(&manifest.name, 80, false) {
        return Err("Theme name must be 1 to 80 printable characters".into());
    }
    if !VERSION.is_match(&manifest.version) || manifest.version.len() > 64 {
        return Err(format!("Invalid theme version '{}'", manifest.version));
    }
    if !valid_text(&manifest.author, 80, false) {
        return Err("Theme author must be 1 to 80 printable characters".into());
    }
    if !valid_text(&manifest.description, 300, true) {
        return Err("Theme description must be up to 300 printable characters".into());
    }
    validate_colors(&manifest.colors)?;
    Ok(manifest)
}

pub fn parse_registry(raw: &str) -> Result<ThemeRegistry, String> {
    if raw.len() > MAX_REGISTRY_BYTES {
        return Err("Theme registry exceeds the size limit".into());
    }
    let mut registry: ThemeRegistry =
        serde_json::from_str(raw).map_err(|e| format!("Invalid theme registry JSON: {e}"))?;
    if registry.schema != REGISTRY_SCHEMA {
        return Err(format!(
            "Unsupported theme registry schema '{}'",
            registry.schema
        ));
    }
    // Older indexes can still list JSON packages; do not offer them for installation.
    registry.themes.retain(|entry| {
        !entry.manifest.ends_with(".json") || !valid_repo_path(&entry.manifest)
    });
    for entry in &registry.themes {
        if !valid_theme_id(&entry.id) {
            return Err(format!("Registry contains invalid theme id '{}'", entry.id));
        }
        if !valid_text(&entry.name, 80, false) || !valid_text(&entry.author, 80, false) {
            return Err(format!("Registry entry '{}' has invalid metadata", entry.id));
        }
        if !VERSION.is_match(&entry.version) {
            return Err(format!(
                "Registry entry '{}' has invalid version '{}'",
                entry.id, entry.version
            ));
        }
        if !valid_text(&entry.description, 300, true) {
            return Err(format!(
                "Registry entry '{}' has invalid description",
                entry.id
            ));
        }
        if !valid_repository(&entry.repository) {
            return Err(format!(
                "Registry entry '{}' has invalid GitHub repository '{}'",
                entry.id, entry.repository
            ));
        }
        if !valid_git_ref(&entry.ref_name) {
            return Err(format!(
                "Registry entry '{}' has invalid git ref '{}'",
                entry.id, entry.ref_name
            ));
        }
        if !valid_manifest_path(&entry.manifest) {
            return Err(format!(
                "Registry entry '{}' has invalid manifest path '{}'",
                entry.id, entry.manifest
            ));
        }
        if let Some(sha) = &entry.sha256
            && !SHA256_HEX.is_match(sha)
        {
            return Err(format!(
                "Registry entry '{}' has invalid sha256 checksum",
                entry.id
            ));
        }
        for color in [
            &entry.preview.surface,
            &entry.preview.sidebar,
            &entry.preview.canvas,
            &entry.preview.accent,
            &entry.preview.text,
        ] {
            if !valid_hex_color(color) {
                return Err(format!(
                    "Registry entry '{}' has invalid preview color",
                    entry.id
                ));
            }
        }
    }
    Ok(registry)
}

pub fn registry_url() -> Result<Url, String> {
    let raw = env::var("SHUMORA_THEME_REGISTRY")
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty());
    match raw {
        None => Url::parse(DEFAULT_REGISTRY_URL).map_err(|e| e.to_string()),
        Some(value) if valid_repository(&value) => {
            github_file_url(&value, "main", "registry.json")
        }
        Some(value) => {
            let url = Url::parse(&value).map_err(|_| "Invalid SHUMORA_THEME_REGISTRY URL")?;
            let is_local = url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
            if (url.scheme() == "https" || is_local)
                && url.username().is_empty()
                && url.password().is_none()
            {
                Ok(url)
            } else {
                Err("SHUMORA_THEME_REGISTRY must use https:// (or http://localhost for development)".into())
            }
        }
    }
}

pub fn github_raw_url(repository: &str, reference: &str, manifest: &str) -> Result<Url, String> {
    if !valid_manifest_path(manifest) {
        return Err(format!("Expected a .toml manifest path, got '{manifest}'"));
    }
    github_file_url(repository, reference, manifest)
}

fn github_file_url(repository: &str, reference: &str, manifest: &str) -> Result<Url, String> {
    if !valid_repository(repository) {
        return Err(format!("Invalid GitHub repository '{repository}'"));
    }
    if !valid_git_ref(reference) {
        return Err(format!("Invalid git ref '{reference}'"));
    }
    if !valid_repo_path(manifest) {
        return Err(format!("Invalid repository path '{manifest}'"));
    }
    let (owner, repo) = repository.split_once('/').unwrap();
    let mut url = Url::parse("https://raw.githubusercontent.com/").unwrap();
    {
        let mut segments = url.path_segments_mut().unwrap();
        segments.pop_if_empty();
        segments.push(owner);
        segments.push(repo);
        for part in reference.split('/') {
            segments.push(part);
        }
        for part in manifest.split('/') {
            segments.push(part);
        }
    }
    Ok(url)
}

pub fn parse_install_target(raw: &str) -> Result<InstallTarget, String> {
    let spec = raw.trim();
    if spec.is_empty() {
        return Err("Provide a theme package name, GitHub repository, or local .toml file".into());
    }
    if Path::new(spec).is_absolute() || spec.starts_with("./") || spec.starts_with("../") {
        return local_theme_target(PathBuf::from(spec));
    }
    if let Some(rest) = spec.strip_prefix("~/") {
        let home = env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or("HOME environment variable is not set")?;
        return local_theme_target(home.join(rest));
    }
    if !spec.contains(':') && (spec.ends_with(".toml") || spec.ends_with(".json")) {
        return local_theme_target(PathBuf::from(spec));
    }

    let cleaned = spec
        .strip_prefix("github:")
        .or_else(|| spec.strip_prefix("https://github.com/"))
        .unwrap_or(spec);
    if cleaned.contains('/') {
        let (repo_and_ref, manifest) = match cleaned.split_once(':') {
            Some((left, right)) => (left, right),
            None => (cleaned, "shumora-theme.toml"),
        };
        let (repo, reference) = match repo_and_ref.split_once('@') {
            Some((left, right)) => (left, right),
            None => (repo_and_ref, "main"),
        };
        let repo = repo.trim_end_matches(".git").trim_end_matches('/');
        if !valid_repository(repo) {
            return Err(format!("Invalid GitHub repository '{repo}'"));
        }
        if !valid_git_ref(reference) {
            return Err(format!("Invalid git ref '{reference}'"));
        }
        if !valid_manifest_path(manifest) {
            return Err(format!("Invalid manifest path '{manifest}'"));
        }
        return Ok(InstallTarget::GitHub {
            repository: repo.to_owned(),
            reference: reference.to_owned(),
            manifest: manifest.to_owned(),
        });
    }

    if valid_theme_id(spec) {
        return Ok(InstallTarget::RegistryId(spec.to_owned()));
    }
    Err(format!(
        "Invalid theme package '{spec}'. Use a theme id (e.g. cherry-blossom-dark), owner/repo, or path to a .toml file."
    ))
}

pub fn list_installed(dir: &Path) -> Result<Vec<ThemeManifest>, String> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(dir).map_err(|e| format!("Could not read themes directory: {e}"))?;
    let mut themes = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path().join("theme.toml");
        if !path.is_file() {
            continue;
        }
        if let Ok(theme) = read_theme_file(&path)
            && entry.file_name().to_str() == Some(theme.id.as_str())
        {
            themes.push(theme);
        }
    }
    themes.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
    Ok(themes)
}

pub fn read_theme_file(path: &Path) -> Result<ThemeManifest, String> {
    if !is_toml_path(path) {
        return Err("Choose a .toml theme file.".into());
    }
    let meta = fs::metadata(path).map_err(|e| format!("Could not read theme file: {e}"))?;
    if !meta.is_file() {
        return Err("Theme path is not a regular file".into());
    }
    if meta.len() > MAX_THEME_BYTES as u64 {
        return Err("Theme file exceeds the 64 KiB limit".into());
    }
    let mut raw = String::new();
    File::open(path)
        .map_err(|e| format!("Could not open theme file: {e}"))?
        .take(MAX_THEME_BYTES as u64 + 1)
        .read_to_string(&mut raw)
        .map_err(|e| format!("Could not read theme file: {e}"))?;
    parse_theme(&raw)
}

pub fn save_theme(dir: &Path, theme: &ThemeManifest) -> Result<ThemeManifest, String> {
    if !valid_theme_id(&theme.id) {
        return Err(format!("Invalid theme id '{}'", theme.id));
    }
    let existing = list_installed(dir)?;
    let already_exists = existing.iter().any(|item| item.id == theme.id);
    if !already_exists && existing.len() >= MAX_INSTALLED_THEMES {
        return Err(format!(
            "Maximum of {MAX_INSTALLED_THEMES} installed themes reached"
        ));
    }
    let target_dir = dir.join(&theme.id);
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Could not create theme directory: {e}"))?;
    let serialized = toml::to_string_pretty(theme)
        .map_err(|e| format!("Could not serialize theme: {e}"))?;
    let temp = target_dir.join("theme.toml.tmp");
    let final_path = target_dir.join("theme.toml");
    fs::write(&temp, serialized)
        .map_err(|e| format!("Could not write theme file: {e}"))?;
    fs::rename(&temp, &final_path)
        .map_err(|e| format!("Could not finalize theme file: {e}"))?;
    Ok(theme.clone())
}

pub fn install_from_file(dir: &Path, path: &Path) -> Result<ThemeManifest, String> {
    let theme = read_theme_file(path)?;
    save_theme(dir, &theme)
}

pub fn remove_theme(dir: &Path, id: &str) -> Result<bool, String> {
    if !valid_theme_id(id) {
        return Err(format!("Invalid theme id '{id}'"));
    }
    let target_dir = dir.join(id);
    if !target_dir.exists() {
        return Ok(false);
    }
    fs::remove_dir_all(&target_dir).map_err(|e| format!("Could not remove theme: {e}"))?;
    Ok(true)
}

pub fn parse_cli_args<I, S>(args: I) -> Result<Option<CliCommand>, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let items: Vec<String> = args.into_iter().map(|s| s.as_ref().to_owned()).collect();
    if items.is_empty() {
        return Ok(None);
    }
    match items[0].as_str() {
        "install" => {
            let target = extract_package_arg(&items[1..])?
                .ok_or("Usage: shumora install --package <name|owner/repo|./theme.toml>")?;
            Ok(Some(CliCommand::Install(target)))
        }
        "remove" | "uninstall" => {
            let target = extract_package_arg(&items[1..])?
                .ok_or("Usage: shumora remove --package <theme-id>")?;
            Ok(Some(CliCommand::Remove(target)))
        }
        "list" | "themes" => Ok(Some(CliCommand::List)),
        "help" | "--help" | "-h" => Ok(Some(CliCommand::Help)),
        _ => Ok(None),
    }
}

fn extract_package_arg(rest: &[String]) -> Result<Option<String>, String> {
    match rest {
        [] => Ok(None),
        [flag, value] if flag == "--package" || flag == "-p" => Ok(Some(value.clone())),
        [single] if single.starts_with("--package=") => {
            let value = single.trim_start_matches("--package=");
            if value.is_empty() {
                Err("Missing value after --package=".into())
            } else {
                Ok(Some(value.to_owned()))
            }
        }
        [single] if !single.starts_with('-') => Ok(Some(single.clone())),
        _ => Err("Unexpected arguments. Use: --package <name>".into()),
    }
}

pub fn cli_help() -> &'static str {
    "Shumora CLI — Theme extension manager\n\n\
Usage:\n\
  shumora install --package <name|owner/repo|./theme.toml>   Install a UI theme extension\n\
  shumora remove --package <theme-id>                        Remove an installed theme\n\
  shumora list                                               List installed themes\n\
  shumora help                                               Show this help message\n\n\
Environment:\n\
  SHUMORA_THEME_REGISTRY   Override registry URL (default: https://www.shumora.my.id/registry.json)"
}

/// Pure-Rust FIPS 180-4 SHA-256 returning lowercase 64-char hex.
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = Vec::with_capacity(((data.len() + 9 + 63) / 64) * 64);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for (i, word) in chunk.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (slot, delta) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *slot = slot.wrapping_add(delta);
        }
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(&mut out, "{word:08x}");
    }
    out
}

#[cfg(feature = "desktop")]
pub mod remote {
    use super::*;
    use reqwest::{Client, redirect::Policy};
    use std::time::Duration;

    pub fn client() -> Result<Client, String> {
        Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            .redirect(Policy::limited(3))
            .user_agent("Shumora")
            .build()
            .map_err(|e| e.to_string())
    }

    async fn fetch_text(client: &Client, url: Url, limit: usize) -> Result<String, String> {
        let mut response = client
            .get(url.clone())
            .send()
            .await
            .map_err(|_| format!("Could not reach {}", url.host_str().unwrap_or("remote host")))?;
        if !response.status().is_success() {
            return Err(format!("Theme service returned HTTP {}", response.status().as_u16()));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "Could not read theme response")?
        {
            if chunk.len() > limit.saturating_sub(bytes.len()) {
                return Err("Theme response exceeded the size limit".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        String::from_utf8(bytes).map_err(|_| "Theme response was not valid UTF-8".into())
    }

    pub async fn catalog(client: &Client, dir: &Path) -> Result<ThemeRegistry, String> {
        let url = registry_url()?;
        let raw = fetch_text(client, url, MAX_REGISTRY_BYTES).await?;
        let mut registry = parse_registry(&raw)?;
        let installed = list_installed(dir).unwrap_or_default();
        for entry in &mut registry.themes {
            if let Some(local) = installed.iter().find(|t| t.id == entry.id) {
                entry.installed = true;
                entry.installed_version = Some(local.version.clone());
            }
        }
        Ok(registry)
    }

    pub async fn install(client: &Client, dir: &Path, spec: &str) -> Result<ThemeManifest, String> {
        match parse_install_target(spec)? {
            InstallTarget::LocalFile(path) => install_from_file(dir, &path),
            InstallTarget::GitHub {
                repository,
                reference,
                manifest,
            } => {
                let url = github_raw_url(&repository, &reference, &manifest)?;
                let raw = fetch_text(client, url, MAX_THEME_BYTES).await?;
                let theme = parse_theme(&raw)?;
                save_theme(dir, &theme)
            }
            InstallTarget::RegistryId(id) => {
                let registry = catalog(client, dir).await?;
                let entry = registry
                    .themes
                    .into_iter()
                    .find(|item| item.id == id)
                    .ok_or_else(|| format!("Theme '{id}' was not found in the Shumora registry"))?;
                let url = github_raw_url(&entry.repository, &entry.ref_name, &entry.manifest)?;
                let raw = fetch_text(client, url, MAX_THEME_BYTES).await?;
                if let Some(expected) = &entry.sha256 {
                    let actual = sha256_hex(raw.as_bytes());
                    if !actual.eq_ignore_ascii_case(expected) {
                        return Err(format!(
                            "Theme '{id}' checksum mismatch (expected {expected}, got {actual})"
                        ));
                    }
                }
                let theme = parse_theme(&raw)?;
                if theme.id != entry.id {
                    return Err(format!(
                        "Theme manifest id '{}' did not match registry entry '{}'",
                        theme.id, entry.id
                    ));
                }
                save_theme(dir, &theme)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_TOML: &str = include_str!("../../docs/examples/shumora-theme.toml");

    #[test]
    fn only_installs_and_loads_toml_theme_files() {
        let dir = env::temp_dir().join(format!("shumora-theme-format-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let installed = dir.join("installed");
        let source = dir.join("custom.toml");
        fs::write(&source, SAMPLE_TOML).unwrap();
        let theme = install_from_file(&installed, &source).expect("install a TOML theme");
        let stored = installed.join(&theme.id).join("theme.toml");
        assert_eq!(read_theme_file(&stored).unwrap(), theme);
        let legacy_dir = installed.join("legacy");
        fs::create_dir(&legacy_dir).unwrap();
        let legacy = legacy_dir.join("theme.json");
        let json = serde_json::to_string(&theme).unwrap();
        fs::write(&legacy, &json).unwrap();
        assert_eq!(list_installed(&installed).unwrap(), vec![theme]);
        assert_eq!(fs::read_to_string(legacy).unwrap(), json);
        let wrong_extension = dir.join("custom.json");
        fs::write(&wrong_extension, SAMPLE_TOML).unwrap();
        assert!(install_from_file(&installed, &wrong_extension).is_err());
        fs::write(&source, json).unwrap();
        assert!(install_from_file(&installed, &source).is_err());
        assert!(parse_install_target("./custom.json").is_err());
        assert!(parse_install_target("owner/repo@main:theme.json").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn parses_valid_theme_and_rejects_malicious_inputs() {
        let parsed = parse_theme(SAMPLE_TOML).expect("valid theme");
        assert_eq!(parsed.id, "cherry-blossom-dark");
        assert_eq!(parsed.mode, ThemeMode::Dark);

        // Reject CSS injection / invalid color
        let bad_color = SAMPLE_TOML.replace("#f29cb8", "url(https://evil.example)");
        assert!(parse_theme(&bad_color).is_err());

        // Reject unknown field
        let extra_field = format!("customCss = \"body {{ display: none }}\"\n{SAMPLE_TOML}");
        assert!(parse_theme(&extra_field).is_err());

        // Reject reserved id
        let reserved = SAMPLE_TOML.replace("cherry-blossom-dark", "dark");
        assert!(parse_theme(&reserved).is_err());

        // Reject path traversal id
        let traversal = SAMPLE_TOML.replace("cherry-blossom-dark", "../evil");
        assert!(parse_theme(&traversal).is_err());
    }

    #[test]
    fn parses_install_targets_and_builds_safe_github_urls() {
        assert_eq!(
            parse_install_target("cherry-blossom-dark").unwrap(),
            InstallTarget::RegistryId("cherry-blossom-dark".into())
        );
        assert_eq!(
            parse_install_target("nescryo/shumora-theme-cherry-blossom").unwrap(),
            InstallTarget::GitHub {
                repository: "nescryo/shumora-theme-cherry-blossom".into(),
                reference: "main".into(),
                manifest: "shumora-theme.toml".into(),
            }
        );
        assert_eq!(
            parse_install_target(
                "nescryo/shumora-theme-cherry-blossom@v1.0.0:themes/cherry-blossom-light.toml"
            )
            .unwrap(),
            InstallTarget::GitHub {
                repository: "nescryo/shumora-theme-cherry-blossom".into(),
                reference: "v1.0.0".into(),
                manifest: "themes/cherry-blossom-light.toml".into(),
            }
        );
        assert_eq!(
            parse_install_target("./my-theme.toml").unwrap(),
            InstallTarget::LocalFile(PathBuf::from("./my-theme.toml"))
        );

        let url = github_raw_url(
            "nescryo/shumora-theme-cherry-blossom",
            "v1.0.0",
            "themes/cherry-blossom-dark.toml",
        )
        .unwrap();
        assert_eq!(
            url.as_str(),
            "https://raw.githubusercontent.com/nescryo/shumora-theme-cherry-blossom/v1.0.0/themes/cherry-blossom-dark.toml"
        );
        assert!(github_raw_url("nescryo/repo", "v1.0.0", "../secret.toml").is_err());
    }

    #[test]
    fn json_index_keeps_toml_manifests_and_omits_legacy_packages() {
        let entry = |id, manifest| serde_json::json!({
            "id": id, "name": id, "mode": "dark", "version": "1.0.0", "author": "Shumora",
            "repository": "owner/repo", "ref": "main", "manifest": manifest,
            "preview": {"surface":"#101010", "sidebar":"#101010", "canvas":"#101010", "accent":"#ffffff", "text":"#ffffff"}
        });
        let index = |themes| serde_json::json!({"schema": REGISTRY_SCHEMA, "themes": themes}).to_string();
        let parsed = parse_registry(&index(vec![
            entry("legacy", "themes/legacy.json"),
            entry("current", "themes/current.toml"),
        ])).unwrap();
        assert_eq!(parsed.themes.len(), 1);
        assert_eq!(parsed.themes[0].id, "current");
        assert!(parse_registry(&index(vec![entry("invalid", "../legacy.json")])).is_err());
        assert!(github_raw_url("owner/repo", "main", "theme.json").is_err());
        assert_eq!(github_file_url("owner/repo", "main", "registry.json").unwrap().path(), "/owner/repo/main/registry.json");
    }

    #[test]
    fn parses_cli_subcommands() {
        assert_eq!(parse_cli_args::<[&str; 0], &str>([]).unwrap(), None);
        assert_eq!(
            parse_cli_args(["install", "--package", "cherry-blossom-dark"]).unwrap(),
            Some(CliCommand::Install("cherry-blossom-dark".into()))
        );
        assert_eq!(
            parse_cli_args(["install", "--package=cherry-blossom-light"]).unwrap(),
            Some(CliCommand::Install("cherry-blossom-light".into()))
        );
        assert_eq!(
            parse_cli_args(["install", "nescryo/shumora-theme-cherry-blossom"]).unwrap(),
            Some(CliCommand::Install("nescryo/shumora-theme-cherry-blossom".into()))
        );
        assert_eq!(
            parse_cli_args(["remove", "--package", "cherry-blossom-dark"]).unwrap(),
            Some(CliCommand::Remove("cherry-blossom-dark".into()))
        );
        assert_eq!(parse_cli_args(["list"]).unwrap(), Some(CliCommand::List));
        assert!(parse_cli_args(["install"]).is_err());
    }

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn saves_lists_and_removes_themes_on_disk() {
        let dir = env::temp_dir().join(format!("shumora-themes-test-{}", uuid::Uuid::new_v4()));
        let theme = parse_theme(SAMPLE_TOML).unwrap();
        save_theme(&dir, &theme).unwrap();

        let listed = list_installed(&dir).unwrap();
        assert_eq!(listed, vec![theme]);

        assert!(remove_theme(&dir, "cherry-blossom-dark").unwrap());
        assert!(list_installed(&dir).unwrap().is_empty());
        assert!(!remove_theme(&dir, "cherry-blossom-dark").unwrap());

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn creates_and_updates_cli_shim_and_prepends_path() {
        let dir = env::temp_dir().join(format!("shumora-cli-bin-{}", uuid::Uuid::new_v4()));
        let first = Path::new("/opt/shumora-v1/shumora-tauri");
        let second = Path::new("/opt/shumora-v2/shumora-tauri");

        let link = ensure_cli_shim(&dir, first).unwrap();
        assert_eq!(fs::read_link(&link).unwrap(), first);

        let updated = ensure_cli_shim(&dir, second).unwrap();
        assert_eq!(updated, link);
        assert_eq!(fs::read_link(&updated).unwrap(), second);

        let joined = prepend_path(Some(OsStr::new("/usr/bin:/bin")), &dir);
        let entries: Vec<PathBuf> = env::split_paths(&joined).collect();
        assert_eq!(entries[0], dir);
        assert_eq!(entries[1], PathBuf::from("/usr/bin"));

        let _ = fs::remove_dir_all(&dir);
    }
}
