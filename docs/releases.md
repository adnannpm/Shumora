# Release process

Shumora's native release target is Linux x64 on Tauri. Releases contain an optimized executable with the frontend embedded, shipped as `Shumora-<version>-linux-x64.tar.gz`. There are no Electron installers or updater metadata. Linux users need the WebKitGTK, GTK, SQLite and OpenSSL runtime libraries.

## Prepare and verify

From a clean branch, run `npm run release:prepare -- <version>` with a stable version higher than the current one. Edit `changelogs/<version>.md`, then run:

```bash
npm run release:check
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run build
```

The changelog is shared by the app's What's New dialog and GitHub Releases. Commit the version and notes together. PRs and pushes to `main` run the Linux build and both test suites. Keep **CI / verify** required in the main ruleset; the CI workflow never publishes.

## Approve and publish

Once the approved commit is on `main`, the repository owner can run **GitHub Actions → Approve and build release** on `main`, entering the version and full SHA of that main head. The workflow checks out that immutable SHA for both build and publish, refuses existing tags/releases, and grants repository write access only to the publishing job. It checks the archive, creates a draft with the exact changelog, and then publishes it. Review and clean up any failed draft or tag explicitly before retrying.

`npm run dist` builds the local optimized binary at `src-tauri/target/release/shumora-tauri`; it does not publish. Releases are unsigned, do not install system dependencies, and do not auto-update.
