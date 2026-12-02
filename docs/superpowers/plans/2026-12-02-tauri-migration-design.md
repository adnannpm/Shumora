# Shumora Tauri + Rust migration

## Goal and scope

Replace Electron and Shumora's Node backend with Tauri 2 and Rust, while preserving the current React/CSS/Ghostty Web interface and app behavior. Start on Linux, then qualify the existing Windows and macOS release targets. Pi, OpenCode and 9router remain their own tools; this does not rewrite them or forbid app installations from launching them. Shumora itself will not use a Node backend sidecar at cutover. Frontend builds can still use Node.

Keep the Electron build runnable throughout migration. Start from the current Shumora baseline **including the uncommitted resizable-sidebar changes**. Use a separate migration branch/checkout; do not commit, stash, or overwrite those changes in `v1.4` just to create the baseline. Copy only the reviewed sidebar diff into the isolated checkout and verify it before porting.

## Phases

1. **Linux terminal milestone:** separate Tauri app identity/profile, reuse the renderer through a typed host adapter, and implement Rust PTY streaming and session lifecycle. Exercise the existing UI with both Pi and OpenCode. Unsupported Electron features at this stage must be visibly unavailable rather than silently faked. See the [phase 1 plan](2026-12-02-tauri-phase-1.md).
2. **Product parity:** port SQLite-backed settings, agent detection/launch, Council/meeting bridge, Git/AskPass, Library/package managers, 9router, diagnostics, notifications and updater. Keep per-feature parity checklists and existing user-facing behavior. Do not treat packaging as equivalent to runtime parity.
3. **Data and release cutover:** validate importing copies of real Electron profiles, including validated terminal records plus renderer-origin layout/theme/sidebar preferences. Never point the preview at the live Electron profile or overwrite its state. Plan signed Tauri update artifacts and how existing Electron installations transition. Qualify Linux, then Windows and macOS against the repo's existing release matrix before removing Electron support.

## Success criteria

- Same terminal workspace interactions, look and feel: tabs and splits, resize, sidebar, clipboard, theme, window controls and close confirmation. Same settings, integrations, and restore behavior by cutover.
- Test custom-protocol WASM and clipboard on Linux WebKitGTK, and repeat on WebView2/WKWebView before those targets ship. Existing code is not proof of WebView compatibility.
- Compare Linux proportional set size (PSS) for complete app process trees (including WebView children) in comparable release builds. Measure desktop idle without tabs, one Pi session, and four equal splits; record app-only and app-plus-agent figures where process ownership can be verified. Use identical options and test data, three trials after a fixed warm-up, and compare medians. Report both absolute MiB and percentage change. Do not claim a RAM reduction until it is measured; if the Tauri median is not lower, profile before cutover.

## Alternatives

- **Big-bang replacement:** fewer parallel build paths, but increases regression risk and removes the known-good RAM/behavior baseline too early.
- **Rust-native UI rewrite:** could remove the WebView, but recreating the React interface and replacing Ghostty Web would increase scope and threaten parity. Not selected.

Primary references: [Tauri process model](https://v2.tauri.app/concept/process-model/), [Tauri frontend channels](https://v2.tauri.app/develop/calling-frontend/), [portable-pty](https://docs.rs/portable-pty/).
