# Shumora

**A desktop workspace for terminal-based AI coding agents, with project terminals, split panes, and Git review in one app.**

[Download Shumora](https://www.shumora.my.id/) · [Documentation](https://www.shumora.my.id/docs) · [Source code](https://github.com/adnannpm/Shumora)

## What is Shumora?

Shumora gives your AI coding terminals a dedicated desktop workspace. Instead of switching between separate terminal windows, you can organize sessions into tabs, work on different project folders, and view multiple terminals side by side.

The coding agent still runs in a real terminal. Shumora provides the application around it: session management, layouts, tool setup, package browsing, Git review, and integrations. It does **not** replace the agent, provide an AI model of its own, or include a model subscription.

### How the pieces fit together

| Component | What it does |
| --- | --- |
| **Shumora** | The desktop workspace: terminals, project folders, layouts, settings, and integration controls. |
| **Pi / OpenCode** | The coding agent that reads your project, runs tools, and communicates with a model. Both are optional and can be launched from the terminal dropdown or typed in a shell. |
| **AI provider** | Supplies model access. Credentials, subscriptions, credits, and model capabilities depend on your provider and agent configuration. |
| **9router** | An optional local AI gateway for provider connections, model routing, and an OpenAI-compatible endpoint. Shumora can use a running local 9router instance to suggest Git commit messages. |

You do not need to clone or modify Pi's source code to use Shumora. Agent tools are separate installations; Install them separately; Shumora detects installed launchers.

## Download and documentation

**To use Shumora, start at [www.shumora.my.id](https://www.shumora.my.id/)** and choose an available download for your operating system. You do not need to clone this repository or run the development commands below just to use a packaged application.

For installation instructions, configuration, and usage guides, visit **[Shumora Docs](https://www.shumora.my.id/docs)**.

Shumora is under active development. Available installers and platform support can vary by release; consult the website and release notes rather than assuming every packaging target has been validated.

## Your first session

1. **Install and open Shumora.** Download it from the website, then follow the installation instructions for your platform.
2. **Create a Space.** Choose **New Space** in the Spaces sidebar and enter a name. Keep the suggested root folder or choose your project directory. Existing terminal tabs appear under **Default**.
3. **Open a terminal.** Use the workspace `+` button and choose **CLI** for a normal shell or an installed agent. New terminals and splits start in the Space’s root folder. The folder shortcut in the status bar lets you choose another directory.
4. **Organize your work.** Right-click a tab and choose **Move to** followed by the destination Space’s name. The tab joins its focused pane. Moving a tab or switching Spaces keeps the shell in its current directory. Configure model access in the agent itself.

Terminal panes use Ghostty Web. Inline terminal images are not supported.

Switching tabs or navigating to another page does not stop a running terminal. On Linux, choose **Close window** to leave terminals running or **Quit and stop terminals** to end them. Closing an individual tab ends its session.

## What you can do

### Organize coding sessions

- Create and switch between session tabs, rename terminals, and choose project folders.
- Arrange sessions in **up to four panes**, with horizontal or vertical splits and resizable dividers.
- Keep sessions running while you view another tab or page.
- Interrupt a command with Ctrl+C. Open a new tab with `+`, or close a terminal with `×`. Exited tabs keep their visible output until closed.
- Run an agent in your shell or select an installed launcher from `+`. Shumora detects Pi, OpenCode, Claude Code, Codex, Gemini CLI, and Aider. Reopening a window restores Spaces, their layouts, tab titles, and launch folders, and on Linux reconnects tabs to the same running shells and agents, including output produced while the window was closed.

### Review project work and browse tools

- Inspect diffs, stage and unstage changes, switch branches, commit and push from Git Review.
- Optionally use a running local 9router service for commit message suggestions.
- Browse Pi packages in Library and check whether they are installed. Install and manage tools outside Shumora.
- Use Settings for appearance, language, diagnostics, and importing tab titles and folders from an old Electron backup.

## Run from source on Linux

You'll need Node.js 22.19 or newer, Rust 1.92 or newer, a C toolchain, and a desktop session. On Ubuntu:

```bash
sudo apt install build-essential libgtk-3-dev libwebkit2gtk-4.1-dev libsqlite3-dev libssl-dev xdg-utils
npm ci
npm run dev
```

The app uses **Tauri, Rust, React, TypeScript, Ghostty Web, and SQLite**. Pi and OpenCode are optional. The dropdown finds executables on the application's PATH and common user bin directories.

## Development and validation

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build the renderer and launch Shumora in Tauri |
| `npm test` | Run renderer tests |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | Run native backend tests |
| `npm run typecheck` | Check TypeScript types |
| `npm run build` | Build the Linux desktop binary with bundled assets |
| `npm run dist` | Build the optimized Linux binary used by the release workflow |

See the [desktop guide](docs/tauri-preview.md) for backup import and [release guide](docs/releases.md) for publishing. This Tauri version targets Linux x64; Council, package installation, the full 9router dashboard, notifications, and automatic updates are not available.

## Important limitations

- After an explicit quit, runtime failure or reboot, previous processes cannot be reattached. Shumora restores saved tab titles and folders with fresh shells. Use the agent’s resume feature to recover a saved conversation.
- Explicit Quit stops managed PTYs. Cleanup of agent-created child processes after forced termination is not guaranteed; Shumora is not a production process supervisor.
- Up to **32 open sessions** are supported. Stopped sessions retain their tab until closed. Running many agents can consume substantial RAM and CPU even when their tabs are hidden.
- Terminal output replay is bounded to **512,000 UTF-16 code units per session**. It is not a conversation archive or a complete terminal-screen snapshot.
- The workspace supports up to four panes, not arbitrary freeform docking.
- Process liveness does not necessarily mean the AI is actively working.
- Model capabilities, clipboard-image support, and authentication depend on your agent, terminal integration, platform, and provider. Do not assume that every model accepts images.
- Provider-reported quotas can be unavailable or stale. Refresh failures do not mean your balance is zero.

## Security

Coding agents run with your user's filesystem permissions, credentials, tools, and extensions. They may read or modify files and execute commands. Tauri's WebView isolation does **not** sandbox the agent's work.

Review third-party packages and installation actions before approving them. A gallery listing is not a security endorsement. Review diagnostic reports before sharing them, even when common secrets and home paths are masked.

Shumora uses an isolated WebView and a limited native command API, but remains under active development. Do not treat it as production-hardened software or use it for sensitive work without an independent security review.

## Links

- **Downloads and website:** https://www.shumora.my.id/
- **Documentation:** https://www.shumora.my.id/docs
- **Source and issues:** https://github.com/adnannpm/Shumora
- **Pi Coding Agent:** https://pi.dev

## License

Licensed under the [MIT License](LICENSE).
