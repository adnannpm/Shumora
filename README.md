# Shumora

**A native desktop terminal workspace for Linux — with project Spaces, split panes, persistent sessions, Git review, theme extensions, and first-class support for CLI & AI coding harnesses.**

[Website & Downloads](https://www.shumora.my.id/) · [Documentation](https://www.shumora.my.id/docs) · [Source Code](https://github.com/adnannpm/Shumora)

---

## What is Shumora?

Shumora is a **desktop terminal workspace** built with **Tauri, Rust, React, TypeScript, and Ghostty Web**. Instead of juggling scattered terminal windows across projects, Shumora gives you a structured workspace to run real shells and terminal tools side by side:

- Organize projects into **Spaces** with dedicated root directories.
- Arrange up to **four resizable split panes** per Space, zoom any pane temporarily, and save reusable **layout presets**.
- Keep terminal sessions **alive across window closes on Linux** via a detached per-profile PTY runtime.
- Review changes, manage branches/worktrees, commit, and push from the built-in **Git Review** panel.
- Launch plain system shells, custom launcher profiles, or any installed **AI coding CLI** (**Pi, OpenCode, Claude Code, Codex, Antigravity, Aider**) from one launcher.

Shumora runs real terminals on your machine. It does **not** replace your shell or CLI tools, bundle an AI model, or require any AI provider subscription—AI coding harnesses and 9router are completely optional.

---

## Key Features

### Terminal Workspace & Spaces
- **Project Spaces:** Group tabs by project with a dedicated root folder per Space. New terminals and splits inherit the Space's root folder (or the focused terminal's live working directory).
- **Live Tab Moves:** Right-click any tab to rename, duplicate, or move it to another Space without stopping or restarting its shell.
- **Split Panes & Zoom:** Split horizontally or vertically up to **4 panes** with keyboard- and mouse-resizable dividers, plus one-click temporary pane zoom and restore.
- **Named Layout Presets:** Save your favorite split geometries and reapply them to any Space without restarting running processes.
- **In-Pane Output & Scrollback Search:** Search rendered output and scrollback history directly inside the focused terminal pane.
- **Keyboard Copy Mode:** Press `Ctrl`/`Cmd` + `Shift` + `Space` in the focused terminal to navigate a read-only pane snapshot. Use arrows to move, hold Shift to select across lines, or press `V` to select the current line. Press `Ctrl`/`Cmd` + `C` to copy or `Esc` to exit. The underlying process keeps running.
- **Quick Terminal Search:** Search across all open terminals by title or working directory from the sidebar.
- **Configurable Keyboard Shortcuts:** Customize `Ctrl`/`Cmd` + `Shift` shortcuts for switching tabs, moving focus across panes, splitting, and opening new tabs in Settings.

### Persistent Linux Runtime & Recovery
- **Keep Terminals Running on Close (Linux):** Closing the window leaves shells and running commands alive in a detached PTY owner process. Reopening Shumora reconnects to the exact same live sessions—including output produced while the window was closed and each shell's current directory. Choose **Quit and stop terminals** to terminate them explicitly.
- **Automatic Workspace Recovery:** Shumora stores bounded layout snapshots (up to 5 snapshots) so if a saved workspace file is ever corrupted, you can restore the latest backup or reset cleanly without losing control.

### Flexible Launchers & Agent Activity
- **Claude Code resume:** After restarting Shumora, choose Resume Claude Code in a tab created with the built-in Claude Code launcher, or open a regular shell. Shumora saves only the agent kind and session UUID; [Claude Code stores and loads its own conversation](https://code.claude.com/docs/en/how-claude-code-works#work-with-sessions). Nothing is launched or sent to Claude Code automatically.
- **System Shell & Auto-Detected Harnesses:** Open a standard shell (`CLI`) or launch auto-detected coding harnesses (**Pi, OpenCode, Claude Code, Codex, Antigravity, Aider**) directly from the `+` menu. [Antigravity CLI](https://antigravity.google/docs/cli/tutorial/) is detected as `agy` on your `PATH` or in `~/.local/bin`.
- **Custom Launcher Profiles:** Define reusable custom executables and arguments and launch them in any pane's working directory.
- **Structured Agent Activity:** Native terminal activity detection (`working`, `waiting`, `done`, `error`) with unread indicators on hidden tabs.

### Git Review, Themes & Extensibility
- **Built-in Git Review & Worktrees:** Inspect file diffs, stage/unstage hunks or files, switch branches, open Git worktrees in new terminals, commit, and push. Optionally connect a running local **9router** instance for commit message suggestions.
- **Themes & Theme Extensions:** Ships with **Catppuccin Latte**, **Tokyo Night**, **Default Terminal**, and **Auto** (system) themes, plus independent terminal typography and palette controls. Install community **UI Theme Extensions** from Library, import a [local `.toml` theme](docs/examples/shumora-theme.toml), or manage themes from the CLI (`shumora theme ...`).
- **Library & Settings:** Browse CLI packages and themes in Library; manage appearance, terminal typography, keyboard shortcuts, language (**English, Indonesian, Chinese**), diagnostics, tool cache cleanup, and legacy Electron backup imports in Settings.

---

## Getting Started

### Install a custom theme

In **Library → Themes**, choose **Import TOML**, or run `shumora theme install ./shumora-theme.toml`. Activate the theme after installing it. GitHub packages use `shumora-theme.toml` by default; the registry index may be JSON, but it must point to `.toml` theme manifests. Older JSON themes are not loaded or deleted. Convert their contents to TOML using the example above, then reimport them.

### Download a release
Download the latest release from **[www.shumora.my.id](https://www.shumora.my.id/)** or **[GitHub Releases](https://github.com/adnannpm/Shumora/releases)**. Assets are published for Linux x64, Linux ARM64, Windows x64, macOS Apple silicon, and macOS Intel; see the [installation instructions](docs/releases.md) and **[Shumora Docs](https://www.shumora.my.id/docs)**.

Windows builds need the Microsoft Edge WebView2 runtime. macOS builds require macOS 13 or newer and use an ad-hoc signature. See the [Windows](docs/windows-preview.md) and [macOS](docs/macos-preview.md) notes for platform-specific behavior.

### Your first session
1. **Create a Space:** Click **New Space** in the Spaces sidebar, give it a name, and pick your project's root folder (existing tabs start under **Default**).
2. **Open terminals:** Click `+` in the tab bar to open **CLI** (system shell), an installed coding harness, or a custom launcher profile. Use the status bar folder button to open a terminal in any other directory.
3. **Split, zoom, and organize:** Split panes horizontally or vertically, save split geometries as **Layout Presets**, or right-click tabs to rename, duplicate, or move them between Spaces.
4. **Close vs. Quit (Linux):** Switching Spaces, changing pages, or choosing **Close window** keeps your terminals running. Choose **Quit and stop terminals** when you want to stop all managed PTYs.

---

## Run from Source (Linux)

Requirements: **Node.js 22.19+**, **Rust 1.92+**, a C toolchain, and a Linux desktop session.

On Ubuntu/Debian:

```bash
sudo apt install build-essential libgtk-3-dev libwebkit2gtk-4.1-dev libsqlite3-dev libssl-dev xdg-utils
npm ci
npm run dev
```

### Architecture & Tech Stack
- **Desktop & Native Runtime:** Tauri 2, Rust, `portable-pty`, `rusqlite` (SQLite), Unix domain socket PTY owner on Linux
- **Renderer UI:** React 19, TypeScript, Ghostty Web (`ghostty-web`), WebTUI + Tailwind CSS, Lucide + Nerd Font glyphs

---

## Development & Validation

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build the renderer and launch Shumora in Tauri |
| `npm test` | Run renderer unit and UI tests (`vitest`) |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | Run Rust backend and runtime tests |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run build` | Build the Linux desktop binary with bundled assets |
| `npm run dist` | Build the optimized Linux release binary |

See [docs/tauri-preview.md](docs/tauri-preview.md) for desktop/runtime details and [docs/releases.md](docs/releases.md) for the release workflow.

---

## Known Limitations

- **Desktop targets:** Releases publish Linux x64 and ARM64 plus Windows x64 and macOS builds for Apple silicon and Intel. Windows and macOS use the in-process desktop lifecycle, so only Linux keeps sessions alive across a window close.
- **Unsigned builds:** Windows executables are unsigned and macOS bundles are ad-hoc signed only; neither platform has notarization. The Windows installer and the Linux AppImage install updates from inside the app; macOS, portable Windows ZIPs, and Linux `tar.gz` archives are replaced manually.
- **Explicit quit / reboot:** Choosing **Quit and stop terminals**, a runtime crash, or a system reboot ends live PTY processes; reopening restores Spaces, layouts, tab titles, and launch folders with fresh shells.
- **Session & scrollback bounds:** Up to **32 concurrent sessions** are supported, and scrollback replay is bounded to **512,000 UTF-16 code units per session**.
- **Pane limit:** Each Space supports up to **4 split panes** (not arbitrary freeform docking).
- **Terminal rendering:** Terminal panes use Ghostty Web; inline terminal images are not supported.

---

## Security

Terminals and CLI tools launched inside Shumora run with your normal OS user permissions, environment, credentials, and filesystem access. Tauri's WebView isolation does **not** sandbox shell commands or coding agents.

Review third-party packages, custom launcher profiles, and theme extensions before installing or running them, and inspect diagnostic reports before sharing.

---

## Links

- **Website & Downloads:** https://www.shumora.my.id/
- **Documentation:** https://www.shumora.my.id/docs
- **Source & Issues:** https://github.com/adnannpm/Shumora

## License

Licensed under the [MIT License](LICENSE).
