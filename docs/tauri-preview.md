# Linux Tauri terminal preview

This is an opt-in Linux build, not a replacement for the Electron release. It reuses Shumora's React UI and Ghostty Web, and launches Pi/OpenCode from a Rust PTY. It does not launch a Node backend sidecar. Pi and OpenCode still need to be installed normally.

```sh
npm ci
CARGO_BUILD_JOBS=1 npm run tauri:build
npm run tauri:preview
```

The preview needs Rust 1.92 or newer, a C linker, and the Tauri Linux development dependencies (including GTK 3 and WebKitGTK 4.1). `tauri:build` produces a local executable with bundled frontend assets, not a distributable package. `npm run tauri:frontend` builds only the web assets. `cargo test --locked --manifest-path src-tauri/Cargo.toml` tests the Rust PTY and workspace storage without compiling the desktop framework.

The native preview identifier is `dev.piworkspace.desktop.tauri-preview`. The Rust workspace file lives in its separate app-data directory, and WebView preferences use the preview WebView profile. The preview does not import the current Electron profile. Use the dropdown next to **+** to choose Pi or OpenCode. Restoring saved tabs starts fresh processes, not previous conversations.

Git/AskPass, Council, Library/package installs, 9router, settings, diagnostics, notifications and updates are not available in the preview. Keep using `npm run dev` for the existing Electron build. See the [migration design](superpowers/plans/2026-12-02-tauri-migration-design.md) for the parity and RAM measurement gates.

## First Linux smoke

The native custom-protocol build showed the existing renderer, and Ghostty Web rendered real Pi and OpenCode terminal output in separate panes. Sidebar, clipboard and window behavior still need systematic cross-WebView regression testing.

One exploratory Linux idle run (zero sessions, fresh profiles, median of three one-second samples) measured **342.35 MiB PSS for Electron** and **341.91 MiB for the Tauri debug preview**, including renderer/WebView descendants. This is within noise and is not evidence of a RAM reduction. The preview has fewer features, and the measurement is not the planned repeated release-build parity benchmark. Use `python3 scripts/linux-process-pss.py <app-pid>` for a process-tree sample.
