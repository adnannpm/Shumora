# Release process

Shumora's native Linux release targets are x64 (Intel/AMD) and ARM64 (AArch64). Download the archive matching `uname -m`:

| `uname -m` | Release asset |
| --- | --- |
| `x86_64` | `Shumora-<version>-linux-x64.tar.gz` |
| `aarch64` | `Shumora-<version>-linux-arm64.tar.gz` |

Each archive contains an optimized Tauri executable with the frontend embedded. There are no Electron installers or updater metadata. On Ubuntu 24.04, install the runtime dependencies, extract the matching archive and start the app:

```bash
sudo apt install libgtk-3-0t64 libwebkit2gtk-4.1-0 libsqlite3-0 libssl3t64 xdg-utils
tar -xzf Shumora-<version>-linux-arm64.tar.gz  # use linux-x64 for x86_64
./shumora
```

Substitute the actual version in the archive name. Runtime package names can differ across distributions; the release build baseline is Ubuntu 24.04.

## Prepare and verify

From a clean branch, run `npm run release:prepare -- <version>` with a stable version higher than the current one. Edit `changelogs/<version>.md`, then run:

```bash
npm run release:check
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run build
```

The changelog is shared by the app's What's New dialog and GitHub Releases. Commit the version and notes together. PRs and pushes to `main` run both native Linux builds and their test suites, including a real-window PTY and Ghostty Web smoke test on each architecture. Keep **CI / verify** required in the main ruleset; the CI workflow never publishes.

## Approve and publish

Once the approved commit is on `main`, the repository owner can run **GitHub Actions → Approve and build release** on `main`, entering the version and full SHA of that main head. The workflow checks out that immutable SHA for both build and publish, refuses existing tags/releases, and grants repository write access only to the publishing job. It launches each extracted archive on a matching native runner, requires both archives before publishing, creates a draft with the exact changelog, and then publishes it. Review and clean up any failed draft or tag explicitly before retrying.

`npm run dist` builds the local optimized binary at `src-tauri/target/release/shumora-tauri`; it does not publish. Releases are unsigned, do not install system dependencies, and do not auto-update.
