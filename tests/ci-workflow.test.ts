import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'

const workflow = (name: string) => parse(readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8'))
it('validates the same Tauri Linux target that the release workflow builds', () => {
  const ci = workflow('ci')
  const release = workflow('release')
  expect(ci.jobs.platform.strategy.matrix.include).toEqual(release.jobs.build.strategy.matrix.include)
  expect(ci.jobs.platform.strategy['fail-fast']).toBe(false)
  const commands = ci.jobs.platform.steps.map((step: { run?: string }) => step.run || '').join('\n')
  expect(commands).toContain('npm ci')
  expect(commands).toContain('npm test')
  expect(commands).toContain('npm run build')
  expect(commands).toContain('cargo test --locked --manifest-path src-tauri/Cargo.toml')
  const releaseCommands = release.jobs.build.steps.map((step: { run?: string }) => step.run || '').join('\n')
  expect(releaseCommands).toContain('npm run dist')
  expect(releaseCommands).toContain('src-tauri/target/release/shumora-tauri')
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
  expect(gate.steps[0].run).toContain('test "$RESULT" = success && test "$WINDOWS_RESULT" = success')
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
