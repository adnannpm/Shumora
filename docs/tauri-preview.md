# Shumora on Linux

Shumora runs on Tauri with Ghostty Web and a native Rust PTY. There is no Node sidecar. New and cold-restored tabs open a regular shell; Pi and OpenCode are optional.

```sh
npm ci
CARGO_BUILD_JOBS=1 npm run dev
```

The desktop app needs Rust 1.92 or newer, a C linker, and the Tauri Linux development dependencies (including GTK 3, WebKitGTK 4.1 and SQLite 3 development headers). `tauri:build` produces a local executable with bundled frontend assets, not a distributable package. `npm run tauri:frontend` builds only the web assets. `cargo test --locked --manifest-path src-tauri/Cargo.toml` tests the Rust PTY and workspace storage without compiling the desktop framework.

To preserve existing installations, the native application identifier remains `dev.piworkspace.desktop.tauri-preview`. The Rust workspace file lives in its separate app-data directory, and WebView preferences use the existing Tauri WebView profile. Shumora never imports the active Electron profile automatically. To copy terminal metadata from a backup, first close the Tauri tabs, then choose **Settings → Workspace → Import Electron tabs** and reopen Shumora. Layout, settings, credentials and conversations are not imported. Use the dropdown next to **+** to choose Pi or OpenCode. Choose **Close window** to leave the private local PTY runtime running. Reopening reconnects running and exited tabs with their bounded output history. **Quit and stop terminals** ends the runtime. After a quit, runtime loss or reboot, the previous processes cannot be reattached. Saved tab titles and folders reopen with fresh shells.

Settings supports language, theme, terminal diagnostics, and allowlisted tool-cache cleanup. Source control supports repository status, staged and unstaged diffs, stage/unstage (selected or all), local manual commits, branch switching and creation with optional stash, and confirmed discard (untracked files go to the Linux system trash via `gio`). Git push uses configured Git/SSH credentials and supports the embedded Linux AskPass dialog; remembered SSH keys are cached only in memory. Git Review supports AI commit messages through a running local 9router service with an existing API key. The Git dialog can sign into 9router without saving the password; generating a message requires native confirmation before staged data is sent. Library can browse and filter the live Pi package catalog, show package details and previews, and check local Pi installation status. Council, in-app package installation and plugin management, the 9router dashboard and automatic updates are not available yet. For context, see the [historical migration design](superpowers/plans/2026-12-02-tauri-migration-design.md).

## Check terminal reconnection

1. Open a shell tab. Run `marker=kept; echo "shell $$"; sh -c 'echo "job $$"; sleep 10; echo "finished $$"; read answer'`.
2. While the job is sleeping, close the window and choose **Close window**. Wait ten seconds, then launch Shumora again.
3. The same tab should show the original job PID on both output lines. Press Enter to return to the shell, then run `echo "$$ $marker"`. Check for the original shell PID and `kept`.
4. Choose **Quit and stop terminals** and reopen. The saved tab should start a fresh shell. Its old output and shell variable should be gone.

## Terminal appearance

On Linux, Shumora follows supported Ghostty appearance settings at startup. It reads `config` and `config.ghostty` under `$XDG_CONFIG_HOME/ghostty` (usually `~/.config/ghostty`) and looks up named themes in Ghostty's user and system theme directories. It uses hex colors, the first 16 palette entries, font families, and font size. A light/dark theme pair follows the system preference at startup. Restart Shumora after editing the configuration. Unsupported settings (including config includes) fall back to Shumora's defaults; Ghostty need not be installed.

## First Linux smoke

The native custom-protocol build showed the existing renderer, and Ghostty Web rendered real Pi and OpenCode terminal output in separate panes. Sidebar, clipboard and window behavior still need systematic cross-WebView regression testing.

One exploratory Linux idle run (zero sessions, fresh profiles, median of three one-second samples) measured **342.35 MiB PSS for Electron** and **341.91 MiB for the Tauri debug preview**, including renderer/WebView descendants. This is within noise and is not evidence of a RAM reduction. The preview has fewer features, and the measurement is not the planned repeated release-build parity benchmark. Use `python3 scripts/linux-process-pss.py <app-pid>` for a process-tree sample.

While the Shumora window is open, desktop notifications alert you when an agent starts waiting for input in a terminal you are not viewing. Disable them in **Settings → Workspace**. The notification never displays the tab name, directory, prompt, or terminal output. Click it to focus the corresponding terminal on desktops that report notification clicks. The desktop notification service, system notification settings, and Do Not Disturb can affect delivery. No notifications are sent while the app window is closed.

Use **Settings → Workspace → Portable workspace preferences** to export a versioned JSON file or preview an import. Version 1 includes the app language, built-in theme fallback, terminal font and size, and workspace keyboard shortcuts only. Check the current and incoming values before applying; importing can replace the selected theme but never installs custom themes. Sessions, paths, named layouts, launcher profiles, output, and credentials are not part of this format.

**Previous terminal output:** In **Settings → Workspace**, you can opt in to saving recent plain-text terminal output locally. It is off by default and can contain secrets; the files are private to your account but not encrypted. Choose 32, 64 or 128 KiB per terminal. Shumora saves current output every few seconds and on an orderly quit, so recent output may be missing after a sudden shutdown. After the old runtime stops, restored tabs offer **Previous output** for that tab only. It is read-only text, not an interactive terminal or a restored process, and may differ from the original screen (for example, colors, image data and formatting controls are not replayed). Turning the setting off deletes saved output. **Clear saved output** removes the saved text without clearing your current terminal screens or disabling future capture.
