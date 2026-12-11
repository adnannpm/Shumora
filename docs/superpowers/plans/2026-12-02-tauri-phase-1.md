# Shumora Linux Tauri Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the existing Shumora terminal workspace on Linux under Tauri and Rust alongside the unchanged Electron build.

**Architecture:** Add a Vite/Tauri build path with an isolated app identifier. Install a TypeScript host adapter before mounting the existing React renderer. Rust owns PTY lifecycle and session state; a Tauri channel carries ordered events to the adapter.

**Tech Stack:** Tauri 2, Rust, `portable-pty`, `serde`, Vite, React, Ghostty Web, Vitest.

**Spec:** `docs/superpowers/plans/2026-12-02-tauri-migration-design.md`.

## Global constraints

- Work in a separate migration branch and checkout. Bring the reviewed, uncommitted resizable-sidebar diff into that checkout without editing the `v1.4` copy.
- Do not read from or write to the live Electron profile in the preview. Leave Electron's build and launch commands intact. No Node backend sidecar.
- Preserve `Session`, `Snapshot`, and `SessionEvent` wire shapes in `src/shared/types.ts`. Session limit 32; history cap 512,000 UTF-16 units (never split a Unicode scalar); input cap 65,536 UTF-16 code units; dimensions 1–1,000. Keep the existing generation/sequence behavior.
- Native permissions are scoped to the Shumora window and the IPC calls needed for the preview. No general shell execution, remote WebView navigation, renderer filesystem access, or blanket plugin permissions.
- Features outside the preview must be visibly marked unavailable or disabled. Do not return invented install, integration, or update states.

## Review focus

1. Bundled Ghostty WASM starts under Tauri's production custom protocol without CDN or policy weakening (Task 1 smoke).
2. Split UTF-8 sequences and early PTY output round-trip without corruption or replay duplicates (Task 2 and Task 3).
3. Restart/shutdown kills and reaps old processes; old generations cannot emit into the replacement pane (Task 2).
4. Pointer/keyboard resize, native window close confirmation and clipboard work on WebKitGTK without relying on Electron APIs (Task 3).
5. Preview profile remains separate, and invalid persisted records cause a clear error without modifying the input (Task 3).

### Task 1: Dual host boot and WASM

**Files:** Add `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/build.rs`, `src-tauri/src/main.rs`, `vite.tauri.config.ts`; add preview scripts in `package.json` (lockfile changes only as needed). Reuse `scripts/ghostty-web-lifecycle.ts` without editing its fixes.

- [ ] Capture Electron PSS baseline separately from the preview, following the design's workload and methodology. Record Rust/GTK/WebKitGTK versions.
- [ ] Create a smoke check which requires a visible terminal workspace shell in a native preview with no Electron preload. Run against the current app and record the expected missing preview build.
- [ ] Wire a separate preview identifier (`dev.piworkspace.desktop.tauri-preview`), frontend output folder, and native asset protocol. Resolve production WASM via Vite. Add a host bootstrap boundary before `createRoot`; only activate the new adapter inside Tauri. Use a named preview status and explicit feature gates until the relevant backend is ported.
- [ ] Run `npm run build`, `npm run tauri:build`, and the Linux boot smoke. Only accept a native window with no startup exceptions and successful local WASM initialization.

### Task 2: Rust session service

**Files:** Create `src-tauri/src/sessions.rs`, `src-tauri/src/terminal_history.rs` and Rust integration tests. Introduce Tauri commands in a thin layer over the service, not inside the PTY worker.

**Interface:** Implement `session_list`, `session_create`, `session_snapshot`, `session_input`, `session_resize`, `session_stop`, `session_close`, `session_restart`, `session_rename` and a `session_subscribe` channel. Serialize `Session`, `Snapshot`, and `SessionEvent` using the existing field names and discriminants.

- [ ] Add Rust integration tests that spawn a controlled fixture process: `é` split across reads stays `é`, stdout sequence is monotonic, dimensions from invalid inputs are rejected, history is bounded, rename validation matches Electron, first restart increases generation from `1` to `2`, and old output cannot appear after restart. Assert dropping/shutting down the service terminates and reaps the fixture process. Run the tests and confirm RED.
- [ ] Implement PTY spawn through direct argv (not shell command interpolation), incremental UTF-8 decoding and bounded history. Attach the reader before any caller can request a snapshot; update output and sequence under a shared state lock but do not hold it during blocking process or pipe work. Use generation checks and bounded lifecycle ownership to discard old output; preserve stop/exit semantics.
- [ ] Run `cargo test --manifest-path src-tauri/Cargo.toml` and confirm the real PTY integration tests pass.

### Task 3: Existing UI on the Rust PTY and parity gate

**Files:** Add `src/renderer/src/hosts/tauri.ts`, `tests/tauri-host.test.ts`, preview smoke script, and a short launch guide. Modify only the frontend bootstrap and narrowly scoped preview feature gates if the existing UI can remain intact.

- [ ] Write an adapter test: when a snapshot ends at sequence `2`, output with sequence `2` is not rendered twice, sequence `3` is rendered once, and unrelated generations are ignored across boot and stop/restart. Test unavailable integrations and preview-state file isolation. Confirm RED.
- [ ] Map supported methods to the Rust commands, retain `onEvent` unsubscribe behavior, and subscribe before snapshot replay. Add narrowly scoped native clipboard, folder selection and window operations. Preserve separate PTY state, theme/sidebar preferences and live resize. Reuse native close-confirmation behavior, without stopping agents on cancel.
- [ ] Smoke actual Pi and OpenCode in built Linux Tauri: type, paste, split into four panes, resize sidebar and panes, switch tabs, stop/restart, rename, close/cancel, and reopen the preview. Assert the Electron installation's data is untouched and its build still works. Keep incomplete integrations clearly labeled.
- [ ] Run `npm test`, Rust tests, and both builds. Compare PSS to the Electron baseline and document measured deltas, WebKit quirks, and deferred parity items before planning Phase 2.
