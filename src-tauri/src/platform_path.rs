//! Finder does not source shell startup files. Keep PATH order intact,
//! then add conventional locations without running the user's shell.
use std::{
    env,
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
};

pub fn with_macos_gui_bins(path: Option<&OsStr>, home: Option<&Path>) -> OsString {
    let mut entries: Vec<PathBuf> = path.into_iter().flat_map(env::split_paths).collect();
    let conventional = [
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ];
    let user = home
        .filter(|path| path.is_absolute())
        .into_iter()
        .flat_map(|home| {
            [".local/bin", ".bun/bin", ".opencode/bin", ".cargo/bin"].map(|dir| home.join(dir))
        });
    for directory in conventional.into_iter().chain(user) {
        if !entries.contains(&directory) {
            entries.push(directory);
        }
    }
    env::join_paths(entries).unwrap_or_else(|_| path.unwrap_or_default().to_owned())
}

#[cfg(target_os = "macos")]
pub fn macos_path() -> OsString {
    let path = env::var_os("PATH");
    let home = env::var_os("HOME").map(PathBuf::from);
    with_macos_gui_bins(path.as_deref(), home.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_explicit_path_and_adds_finder_locations_once() {
        let source = OsStr::new("/custom/bin:/opt/homebrew/bin:/usr/bin");
        let path = with_macos_gui_bins(Some(source), Some(Path::new("/Users/test account")));
        let directories: Vec<_> = env::split_paths(&path).collect();
        assert_eq!(directories[0], Path::new("/custom/bin"));
        assert_eq!(directories[1], Path::new("/opt/homebrew/bin"));
        assert_eq!(directories[2], Path::new("/usr/bin"));
        assert_eq!(directories[3], Path::new("/usr/local/bin"));
        assert!(directories.contains(&PathBuf::from("/Users/test account/.local/bin")));
        assert_eq!(
            directories
                .iter()
                .filter(|p| **p == Path::new("/opt/homebrew/bin"))
                .count(),
            1
        );
    }
}
