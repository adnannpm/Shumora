import { expect, it } from 'vitest'
import { PreferencesFileError, readWorkspacePreferences, writeWorkspacePreferences, type WorkspacePreferences } from '../src/renderer/src/workspace-preferences'
import { defaultWorkspaceShortcuts } from '../src/renderer/src/workspace-shortcuts'

const settings: WorkspacePreferences = {
  language: 'id', theme: 'dark', terminal: { font: 'Geist Mono', size: 18 },
  shortcuts: { ...defaultWorkspaceShortcuts, splitDown: null }
}

it('round-trips supported preferences without exporting extraneous private fields', () => {
  const actual = { ...settings, cwd: '/private/project', credentials: 'secret', output: 'old terminal text',
    terminal: { ...settings.terminal, profile: 'command' } }
  const raw = writeWorkspacePreferences(actual)
  expect(raw).not.toMatch(/private|secret|old terminal|command/)
  expect(readWorkspacePreferences(raw)).toEqual(settings)
  expect(JSON.parse(raw)).toMatchObject({ format: 'shumora.workspace-preferences', version: 1 })
})

it('rejects malformed, opaque, and unsupported data before returning any preferences', () => {
  expect(() => readWorkspacePreferences('{')).toThrow(new PreferencesFileError('invalid'))
  expect(() => readWorkspacePreferences('{}')).toThrow(new PreferencesFileError('invalid'))
  expect(() => readWorkspacePreferences(writeWorkspacePreferences(settings).replace('"version": 1', '"version": 2')))
    .toThrow(new PreferencesFileError('unsupported'))
  expect(() => readWorkspacePreferences(' '.repeat(16 * 1024 + 1))).toThrow(new PreferencesFileError('too-large'))
  const file = JSON.parse(writeWorkspacePreferences(settings))
  expect(() => readWorkspacePreferences(JSON.stringify({ ...file, preferences: { ...settings, command: 'never execute this' } })))
    .toThrow(new PreferencesFileError('invalid'))
  expect(() => readWorkspacePreferences(JSON.stringify({ ...file, preferences: { ...settings, terminal: { font: 'Geist Mono', size: 1000 } } })))
    .toThrow(new PreferencesFileError('invalid'))
})

it('rejects shortcut duplicates, unsafe keys, and unexpected actions', () => {
  const file = JSON.parse(writeWorkspacePreferences(settings))
  for (const value of [settings.shortcuts.nextPane, 'Ctrl+Shift+C', 'Ctrl+Shift+Escape']) {
    expect(() => readWorkspacePreferences(JSON.stringify({ ...file, preferences: {
      ...settings, shortcuts: { ...settings.shortcuts, nextTab: value }
    } }))).toThrow(new PreferencesFileError('invalid'))
  }
  expect(() => readWorkspacePreferences(JSON.stringify({ ...file, preferences: {
    ...settings, shortcuts: { ...settings.shortcuts, run: 'Ctrl+Shift+R' }
  } }))).toThrow(new PreferencesFileError('invalid'))
})
