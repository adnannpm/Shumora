# Release process

Shumora publishes native desktop builds for five targets:

| Platform | Release asset | Runtime requirement |
| --- | --- | --- |
| Linux x64 | `Shumora-<version>-linux-x64.tar.gz`, `Shumora_<version>_amd64.AppImage` | GTK 3 and WebKitGTK 4.1 |
| Linux ARM64 | `Shumora-<version>-linux-arm64.tar.gz`, `Shumora_<version>_aarch64.AppImage` | GTK 3 and WebKitGTK 4.1 |
| Windows x64 | `Shumora-<version>-windows-x64.zip`, `Shumora_<version>_x64-setup.exe` | Microsoft Edge WebView2 Runtime |
| macOS Apple silicon | `Shumora-<version>-macos-arm64.zip` | macOS 13 or newer |
| macOS Intel | `Shumora-<version>-macos-x64.zip` | macOS 13 or newer |

Each Linux archive contains one optimized Tauri executable with the frontend embedded. Each Windows archive contains `shumora-tauri.exe`. Each macOS archive contains `Shumora.app`. There are no Electron installers and no updater metadata.

On Ubuntu 24.04, install the runtime dependencies, extract the matching archive, and start the app:

```bash
sudo apt install libgtk-3-0t64 libwebkit2gtk-4.1-0 libsqlite3-0 libssl3t64 xdg-utils
tar -xzf Shumora-<version>-linux-arm64.tar.gz  # use linux-x64 for x86_64
./shumora
```

On Windows, the Edge WebView2 runtime must be installed (Windows 11 and current Windows 10 builds include it). Extract the ZIP and run `shumora-tauri.exe`.

On macOS, extract the ZIP and move `Shumora.app` to Applications. The bundle is ad-hoc signed only, so Gatekeeper may refuse a downloaded copy; right-click the app and choose Open, or build locally.

Substitute the actual version in each asset name. Runtime package names can differ across distributions; the release build baseline is Ubuntu 24.04.

## Prepare and verify

From a clean branch, run `npm run release:prepare -- <version>` with a stable version higher than the current one. Edit `changelogs/<version>.md`, then run:

```bash
npm run release:check
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run build
```

The changelog is shared by the app's What's New dialog and GitHub Releases. Commit the version and notes together. PRs and pushes to `main` run every platform validation job: Linux x64 and ARM64 with a real-window PTY and Ghostty Web smoke test, a native Windows x64 build with an embedded-renderer launch check, and a native Apple silicon macOS build with bundle signing and Launch Services checks. Keep **CI / verify** required in the main ruleset; the CI workflow never publishes.

## Approve and publish

Once the approved commit is on `main`, the repository owner can run **GitHub Actions → Approve and build release** on `main`, entering the version and full SHA of that main head. The workflow checks out that immutable SHA for every build and for publishing, refuses existing tags or releases, and grants repository write access only to the publishing job.

The build matrix produces all five assets:

- Linux x64 on `ubuntu-24.04` and Linux ARM64 on `ubuntu-24.04-arm`, each smoke-tested by extracting the archive, checking the ELF architecture and shared libraries, and reconnecting a live terminal through the private socket.
- Windows x64 on `windows-2022`, smoke-tested by extracting the ZIP, checking the PE machine type, and launching the embedded renderer until it exposes its window.
- macOS Apple silicon on `macos-15` and macOS Intel on `macos-15-intel`, each smoke-tested by extracting the ZIP, verifying the ad-hoc signature, and launching the bundle through Launch Services.

The publishing job verifies every expected archive and its contents before creating a draft with the exact changelog, then publishes it. A missing or malformed asset fails the release instead of publishing a partial set. Review and clean up any failed draft or tag explicitly before retrying.

`npm run dist` builds the local optimized binary at `src-tauri/target/release/shumora-tauri`; it does not publish. Releases are unsigned apart from the macOS ad-hoc signature, do not install system dependencies, and only the platforms listed below install updates from inside the app.

## In-app updates

`tauri-plugin-updater` checks `https://github.com/adnannpm/Shumora/releases/latest/download/latest.json` on startup and from **Settings → Updates**, then verifies every download with the minisign public key in `src-tauri/tauri.conf.json`. Installation stops all managed terminals before the app restarts.

| Platform | Update package | Notes |
| --- | --- | --- |
| Linux AppImage | `Shumora_<version>_<arch>.AppImage` | Only AppImage installations can self-update; a `tar.gz` install must be replaced manually. |
| Windows x64 | `Shumora_<version>_x64-setup.exe` | The NSIS installer replaces the per-user installation. |
| macOS | — | Automatic installation needs a Developer ID signature and notarization, so the app reports manual installation instead. |

The publishing job writes `latest.json` from the `.sig` files next to each update artifact, so a release cannot ship an unsigned or mismatched package. Two repository secrets are required before the first release build:

```bash
npx tauri signer generate -w ~/.shumora/updater-signing.key
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.shumora/updater-signing.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --body ''
```

The public key in `src-tauri/tauri.conf.json` must match that private key. Rotating the key means shipping a release with the new public key; older installations keep trusting the old one. Keep the private key out of the repository: only the CI secrets should hold it.
