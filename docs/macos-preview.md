# macOS Apple silicon desktop preview

Use an Apple silicon Mac with macOS 13 or newer. Release assets are published as `Shumora-<version>-macos-arm64.zip` and `Shumora-<version>-macos-x64.zip`; extract either to get `Shumora.app`. The CI job also verifies each architecture on a native macOS runner and produces a `Shumora-preview-macos-arm64` artifact for testing the current branch. Bundles are ad-hoc signed, not notarized, and are not Gatekeeper-ready distribution.

For a local package, install Node.js 22.19+, Rust 1.92+ for `aarch64-apple-darwin`, and Xcode Command Line Tools. Run from the repository root:

```bash
npm ci
MACOSX_DEPLOYMENT_TARGET=13.0 npm run dist
bash scripts/macos-preview-bundle.sh
bash scripts/macos-preview-smoke.sh preview/Shumora-preview-macos-arm64.zip
open preview/Shumora.app
```

The package contains the native executable and embedded renderer; neither Node nor Rust is required to run it. CI checks the standard shell and working directory, terminal resize, native pasteboard, bundle signature and launch through Launch Services. Test Finder startup, the folder picker, terminal copy/paste and split panes on a physical Mac before treating the preview as a supported release.

## Finding executables when launched from Finder

Finder does not run shell startup files. Shumora searches the inherited PATH first, then `/opt/homebrew/bin`, `/usr/local/bin`, and common user-level bin directories (`~/.local/bin`, `~/.bun/bin`, `~/.opencode/bin`, `~/.cargo/bin`). Custom and built-in terminal launchers get those same additions on PATH, so a launcher can find a Homebrew interpreter. For an executable managed by a user-specific shell setup, configure a custom launcher profile with its absolute path and launch Shumora from that configured shell if the program needs other shell-only environment variables.

The **CLI** action opens the user's default shell. macOS sessions live inside the desktop process, so exiting stops them; layout and tab metadata restore with fresh shells. Splits use the saved launch folder; the Linux-specific runtime owner, live working-directory discovery, tool-cache cleanup, and trashing untracked Git files are not provided on macOS.

## Signing and distribution

The preview uses local ad-hoc signing; it does not have an Apple Developer ID signature, hardened-runtime review, notarization, or stapled ticket. Gatekeeper may decline downloaded preview ZIPs; use a local source build if so. For a public release, the repository owner must use a **Developer ID Application** identity with hardened runtime, submit the package to Apple with `xcrun notarytool`, staple the approved ticket, and verify the resulting bundle before distributing it. Keep signing credentials in the protected release environment, not in PR jobs. No public macOS release is produced by these changes.
