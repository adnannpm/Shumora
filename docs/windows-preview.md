# Windows x64 desktop preview

Use Windows 10 (1809+) or Windows 11 on x64, with [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Release assets are published as `Shumora-<version>-windows-x64.zip`; extract it and run `shumora-tauri.exe`. A successful Windows CI job also produces a `Shumora-preview-windows-x64` artifact for testing the current branch. The build is unsigned and does not auto-update.

For a local source build, install Node.js 22.19+, Rust 1.92+ for `x86_64-pc-windows-msvc`, and Microsoft C++ Build Tools with a Windows SDK. In a PowerShell terminal:

```powershell
npm ci
npm run tauri:build
.\src-tauri\target\debug\shumora-tauri.exe
```

- **CLI** launches the system command interpreter (normally `cmd.exe`). A custom launcher profile can point to the full path of `powershell.exe` or `pwsh.exe`; pass each argument separately. Executable discovery supports `.exe` and `.com` on PATH, not npm `.cmd` or `.bat` wrappers.
- Windows runs terminal PTYs inside the desktop process. Quitting stops them; reopening saved tabs creates fresh shells. Terminal splits use the launch directory rather than inferring a process's live working directory.
- Git push uses configured Git credentials or an SSH agent rather than Shumora's local AskPass dialog. Linux tool-cache cleanup and moving untracked files to system trash are unavailable. Untracked files are not deleted as a fallback.
- The Windows runner checks command prompt, PowerShell, resize, a path with spaces, the Windows-app WebView origin, text clipboard, and startup from the extracted preview ZIP. Use a real Windows desktop to check the folder picker, a CLI tab, split resize, copy/paste, and close/reopen manually before declaring the preview qualified.
