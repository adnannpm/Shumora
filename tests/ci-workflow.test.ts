import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'

const workflow = (name: string) => parse(readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8'))
it('validates the same Tauri Linux target that the release workflow builds', () => {
  const ci = workflow('ci')
  const release = workflow('release')
  expect(ci.jobs.platform.strategy.matrix.include).toEqual([
    { os: 'ubuntu-24.04', platform: 'linux', arch: 'x64' },
    { os: 'ubuntu-24.04-arm', platform: 'linux', arch: 'arm64' }
  ])
  const releaseTargets = release.jobs['build-linux'].strategy.matrix.include.map((target: { os: string; arch: string }) => ({ os: target.os, arch: target.arch }))
  expect(ci.jobs.platform.strategy.matrix.include.map((target: { os: string; arch: string }) => ({ os: target.os, arch: target.arch }))).toEqual(releaseTargets)
  expect(ci.jobs.platform.strategy['fail-fast']).toBe(false)
  const commands = ci.jobs.platform.steps.map((step: { run?: string }) => step.run || '').join('\n')
  expect(commands).toContain('npm ci')
  expect(commands).toContain('npm test')
  expect(commands).toContain('npm run build')
  expect(commands).toContain('cargo test --locked --manifest-path src-tauri/Cargo.toml')
  const releaseCommands = release.jobs['build-linux'].steps.map((step: { run?: string }) => step.run || '').join('\n')
  expect(releaseCommands).toContain('npm run dist')
  expect(releaseCommands).toContain('src-tauri/target/release/shumora-tauri')
  for (const steps of [commands, releaseCommands]) {
    expect(steps).toContain('uname -m')
    expect(steps).toContain('pkg-config --modversion gtk+-3.0 webkit2gtk-4.1')
  }
  expect(commands + releaseCommands).not.toMatch(/electron-builder|electron-vite/)
  expect(ci.jobs.platform.steps.some((step: { 'continue-on-error'?: boolean }) => step['continue-on-error'])).toBe(false)
})
it('keeps a stable verify gate that fails if any platform fails or is cancelled', () => {
  const gate = workflow('ci').jobs.verify
  expect(gate.needs).toContain('platform')
  expect(gate.if).toBe('always()')
  expect(gate.steps[0].env.RESULT).toBe('${{ needs.platform.result }}')
  expect(gate.needs).toContain('windows-preview')
  expect(gate.steps[0].env.WINDOWS_RESULT).toBe('${{ needs.windows-preview.result }}')
  expect(gate.needs).toContain('macos-preview')
  expect(gate.steps[0].env.MACOS_RESULT).toBe('${{ needs.macos-preview.result }}')
  for (const result of ['RESULT', 'MACOS_RESULT', 'WINDOWS_RESULT']) {
    expect(gate.steps[0].run).toContain('test "$' + result + '" = success')
  }
})

it('qualifies the Windows x64 preview before uploading the package', () => {
  const job = workflow('ci').jobs['windows-preview']
  expect(job['runs-on']).toBe('windows-2022')
  const steps = job.steps.map((step: { run?: string }) => step.run || '').join('\n')
  expect(steps).toContain('PROCESSOR_ARCHITECTURE')
  expect(steps).toContain('cargo test --locked')
  expect(steps).toContain('windows_clipboard_round_trip')
  expect(steps).toContain('npm run dist')
  expect(steps).toContain('windows-window-smoke.ps1 -Binary packaged-desktop/shumora-tauri.exe')
  expect(job.steps.at(-1).with.name).toBe('Shumora-preview-windows-x64')

})

it('bundles and signs the updater artifacts the in-app updater installs', () => {
  const ci = workflow('ci')
  const linux = ci.jobs.platform.steps.map((step: { name?: string; run?: string }) => step.run || '').join('\n')
  expect(linux).toContain('npx tauri build --features desktop --bundles appimage')
  expect(linux).toContain('--bundles appimage --config src-tauri/tauri.updater.conf.json')
  const updaterConfig = JSON.parse(readFileSync('src-tauri/tauri.updater.conf.json', 'utf8'))
  expect(updaterConfig.bundle.createUpdaterArtifacts).toBe(true)
  expect(linux).toContain('$appimage.sig')
  const windows = ci.jobs['windows-preview'].steps.map((step: { name?: string; run?: string }) => step.run || '').join('\n')
  expect(windows).toContain('npx tauri build --features desktop --bundles nsis')
  expect(windows).toContain('-setup.exe')
  const release = workflow('release')
  const releaseLinux = JSON.stringify(release.jobs['build-linux'])
  expect(releaseLinux).toContain('--bundles appimage')
  expect(releaseLinux).toContain('TAURI_SIGNING_PRIVATE_KEY')
  const publish = release.jobs.publish.steps.at(-1).run
  expect(publish).toContain('scripts/update-manifest.mjs')
  expect(publish).toContain('latest.json')
})

it('uploads every signed asset the release publish job verifies', () => {
  const release = workflow('release')
  const uploaded = (job: string) => [release.jobs[job].steps.at(-1).with.path].flat().join('\n')
  // build-windows copies the signed NSIS installer next to the archive; without it in the
  // upload pattern the publish job dies on `ls artifacts/*-setup.exe` after every build passed.
  expect(uploaded('build-windows')).toContain('release/*.zip')
  expect(uploaded('build-windows')).toContain('release/*-setup.exe')
  expect(uploaded('build-windows')).toContain('release/*-setup.exe.sig')
  expect(uploaded('build-linux')).toContain('release/*.AppImage')
  expect(uploaded('build-linux')).toContain('release/*.AppImage.sig')
  expect(uploaded('build-macos')).toContain('release/*.zip')
  const publish = release.jobs.publish.steps.at(-1).run
  for (const required of ['artifacts/*-setup.exe', 'artifacts/*amd64.AppImage', 'artifacts/*aarch64.AppImage']) {
    expect(publish).toContain(required)
  }
})

it('qualifies and packages the Apple silicon macOS preview', () => {
  const job = workflow('ci').jobs['macos-preview']
  expect(job['runs-on']).toBe('macos-15')
  const steps = job.steps.map((step: { run?: string }) => step.run || '').join('\n')
  expect(steps).toContain('test "$(uname -m)" = arm64')
  expect(steps).toContain('cargo test --locked')
  expect(steps).toContain('macos_clipboard_round_trip')
  expect(steps).toContain('npm run dist')
  expect(steps).toContain('macos-preview-smoke.sh preview/Shumora-preview-macos-arm64.zip')
  expect(job.steps.at(-1).with.name).toBe('Shumora-preview-macos-arm64')
})

it('smoke-tests each architecture archive and does not publish a partial release', () => {
  const release = workflow('release')
  const build = release.jobs['build-linux'].steps
  const archive = build.find((step: { name?: string }) => step.name === 'Archive the approved Linux build')
  const smoke = build.find((step: { name?: string }) => step.name === 'Smoke-test the extracted release archive')
  expect(archive.run).toContain('Shumora-$VERSION-linux-$ARCH.tar.gz')
  expect(smoke.env.ARCH).toBe('${{ matrix.arch }}')
  expect(smoke.run).toContain('scripts/linux-window-reconnect.py "$extracted/shumora"')
  expect(build.indexOf(smoke)).toBeLessThan(build.findIndex((step: { uses?: string }) => step.uses?.startsWith('actions/upload-artifact@')))
  expect(release.jobs.publish.needs).toContain('build-linux')
  expect(release.jobs.publish.needs).toContain('build-windows')
  expect(release.jobs.publish.needs).toContain('build-macos')
  const publish = release.jobs.publish.steps.at(-1).run
  expect(publish).toContain('for arch in x64 arm64')
  expect(publish).toContain('test -s "$asset"')
  expect(publish).toContain('gh release create "v$VERSION" "${assets[@]}"')
})
