import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { buildUpdateManifest, platformKeys } from '../scripts/update-manifest.mjs'

const signature = Buffer.from('untrusted comment: signature from tauri secret key\nRWQ+exampleSignaturePayload09=\n', 'utf8').toString('base64')
const asset = 'Shumora_2.0.0_amd64.AppImage'
const url = `https://github.com/adnannpm/Shumora/releases/download/v2.0.0/${asset}`
const notes = '# Shumora 2.0.0\n\n- Initial release.\n'

it('builds a manifest for the platforms the release actually signs', () => {
  const manifest = buildUpdateManifest({
    version: '2.0.0',
    notes,
    pubDate: '2026-12-11T12:00:00Z',
    platforms: { 'linux-x86_64': { url, signature } }
  })
  expect(manifest.version).toBe('2.0.0')
  expect(manifest.pub_date).toBe('2026-12-11T12:00:00.000Z')
  expect(manifest.notes).toBe(notes)
  expect(Object.keys(manifest.platforms)).toEqual(['linux-x86_64'])
  expect(manifest.platforms['linux-x86_64'].url).toBe(url)
  expect(platformKeys).toContain('linux-aarch64')
  expect(platformKeys).toContain('windows-x86_64')
})

it('rejects a manifest that could not be verified or installed', () => {
  const base = { version: '2.0.0', notes, pubDate: '2026-12-11T12:00:00Z' }
  expect(() => buildUpdateManifest({ ...base, version: 'v2.0.0', platforms: { 'linux-x86_64': { url, signature } } })).toThrow(/stable version/)
  expect(() => buildUpdateManifest({ ...base, notes: '  ', platforms: { 'linux-x86_64': { url, signature } } })).toThrow(/notes/)
  expect(() => buildUpdateManifest({ ...base, platforms: {} })).toThrow(/platform/)
  expect(() => buildUpdateManifest({ ...base, platforms: { 'linux-arm64': { url, signature } } })).toThrow(/Unknown updater platform/)
  expect(() => buildUpdateManifest({ ...base, platforms: { 'linux-x86_64': { url: 'http://example.test/a.AppImage', signature } } })).toThrow(/https/)
  expect(() => buildUpdateManifest({ ...base, platforms: { 'linux-x86_64': { url, signature: 'not-a-signature' } } })).toThrow(/base64/)
  expect(() => buildUpdateManifest({ ...base, platforms: { 'linux-x86_64': { url: 'https://example.test/signed%20name.AppImage', signature } } })).toThrow(/invalid asset name|not encoded|encoded/)
  expect(() => buildUpdateManifest({ ...base, pubDate: 'not a date', platforms: { 'linux-x86_64': { url, signature } } })).toThrow(/ISO/)
})

it('writes the manifest from signature files on disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shumora-manifest-'))
  writeFileSync(join(dir, 'app.AppImage.sig'), signature)
  writeFileSync(join(dir, 'notes.md'), notes)
  writeFileSync(join(dir, 'platforms.json'), JSON.stringify({ 'linux-x86_64': { url, signature: join(dir, 'app.AppImage.sig') } }))
  execFileSync(process.execPath, [
    'scripts/update-manifest.mjs', '2.0.0', join(dir, 'latest.json'), join(dir, 'notes.md'), join(dir, 'platforms.json'), '2026-12-11T12:00:00Z'
  ])
  const written = JSON.parse(execFileSync(process.execPath, ['-e', `process.stdout.write(require("fs").readFileSync(${JSON.stringify(join(dir, 'latest.json'))},"utf8"))`], { encoding: 'utf8' }))
  expect(written.platforms['linux-x86_64'].signature).toBe(signature.trim())
  expect(written.pub_date).toBe('2026-12-11T12:00:00.000Z')
})
