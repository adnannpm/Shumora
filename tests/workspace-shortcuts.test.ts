// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultWorkspaceShortcuts, getWorkspaceShortcut, loadWorkspaceShortcuts, saveWorkspaceShortcuts } from '../src/renderer/src/workspace-shortcuts'

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, String(value)) },
    removeItem: (key: string) => { store.delete(key) },
    clear: () => { store.clear() }
  })
})

afterEach(() => vi.unstubAllGlobals())

it('recognizes Shift chords while preserving ordinary terminal input and composition', () => {
  const key = (init: KeyboardEventInit) => getWorkspaceShortcut(new KeyboardEvent('keydown', init))
  expect(key({ key: 'C', ctrlKey: true })).toBeNull()
  expect(key({ key: 'T', ctrlKey: true, shiftKey: true, isComposing: true })).toBeNull()
  expect(key({ key: 'T', ctrlKey: true, shiftKey: true, altKey: true })).toBeNull()
  expect(key({ key: 'T', ctrlKey: true, shiftKey: true, metaKey: true })).toBeNull()
  expect(key({ key: 'PageDown', ctrlKey: true, shiftKey: true })).toBe('Ctrl+Shift+PageDown')
  expect(key({ key: 'z', metaKey: true, shiftKey: true })).toBe('Meta+Shift+Z')
  expect(key({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true })).toBe('Ctrl+Shift+1')
})

it('restores saved preferences and safely resolves invalid or conflicting stored values', () => {
  expect(loadWorkspaceShortcuts()).toEqual(defaultWorkspaceShortcuts)
  const custom = { ...defaultWorkspaceShortcuts, nextTab: 'Meta+Shift+1' as const, newTab: null }
  saveWorkspaceShortcuts(custom)
  expect(loadWorkspaceShortcuts()).toEqual(custom)

  localStorage.setItem('shumora.workspace-shortcuts', JSON.stringify({
    nextPane: 'Ctrl+Shift+T',
    previousPane: 'Ctrl+Shift+T',
    splitRight: 'Ctrl+Shift+C',
    splitDown: 'Ctrl+D'
  }))
  expect(loadWorkspaceShortcuts()).toEqual({ ...defaultWorkspaceShortcuts, nextPane: 'Ctrl+Shift+T', newTab: null })
  localStorage.setItem('shumora.workspace-shortcuts', 'broken')
  expect(loadWorkspaceShortcuts()).toEqual(defaultWorkspaceShortcuts)
})
