# Ghostty Web Terminal Migration

**Goal:** Use Ghostty Web as the only renderer for Shumora terminal panes. User clarified that no xterm.js fallback or opt-out should remain.

**Scope:** Keep `node-pty`, IPC, and Pi/OpenCode launch behavior. Load Ghostty Web 0.4.0 and its bundled WASM locally, including the Electron `file://` build. Keep the existing CSP. Show a session error if initialization fails. Inline terminal images are not supported in this migration.

## Implementation and checks

- [x] Remove xterm.js, fit/image addons, renderer styles, and the temporary override. Keep `TERM=xterm-256color` as the existing compatibility identifier for CLI programs; it does not load xterm.js.
- [x] Integrate Ghostty in `src/renderer/src/terminal-engine.ts`. Preserve session replay, input guards, clipboard shortcuts, and single PTY resize notifications. Prevent background panes from taking focus during boot.
- [x] Patch the pinned Ghostty build to remove two document mouse listeners on disposal and avoid implicit clipboard writes on selection. Normalize line endings in both paste paths.
- [x] Test WASM/open failure, async cancellation, focused split panes, ordered snapshot/live output, resizing, history eviction, lifecycle, and clipboard shortcuts.
- [x] Production build and 28 focused tests passed. Linux Electron smoke verified local WASM, Pi keyboard input and redraw, OpenCode output, tab switching, split resize, and listener cleanup on close. Full-suite run reproduced one pre-existing failure in `tests/plugin-navigation.test.tsx` (Pi installation progress on return), also reproduced from a clean checkout.

Scroll history anchoring uses a bounded search when Ghostty reaches its history limit. Duplicate text or larger shifts are not guaranteed to retain the exact position.
