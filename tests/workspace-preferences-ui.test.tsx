// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from '../src/renderer/src/Provider'
import { WorkspacePreferencesSettings } from '../src/renderer/src/WorkspacePreferencesSettings'
import { defaultWorkspaceShortcuts } from '../src/renderer/src/workspace-shortcuts'
import { readWorkspacePreferences, writeWorkspacePreferences } from '../src/renderer/src/workspace-preferences'
import { setTerminalPreferences, terminalDefaults } from '../src/renderer/src/theme'
import type { WorkspaceAPI } from '../src/shared/types'

beforeEach(() => {
  const storage = new JSDOM('', { url: 'https://shumora.test' }).window.localStorage
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })
  setTerminalPreferences(terminalDefaults)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function setup() {
  const onChange = vi.fn()
  const save = vi.fn(async () => true)
  vi.stubGlobal('workspace', { exportWorkspacePreferences: save } as unknown as WorkspaceAPI)
  render(<Provider><WorkspacePreferencesSettings bindings={defaultWorkspaceShortcuts} onChange={onChange} /></Provider>)
  return { onChange, save }
}

function selectFile(raw: string) {
  fireEvent.change(screen.getByLabelText('Workspace preference file'), {
    target: { files: [{ size: new TextEncoder().encode(raw).length, text: async () => raw }] }
  })
}

it('stages conflicting preferences, preserves settings on cancel, and only changes them on Apply', async () => {
  const { onChange } = setup()
  const shortcut = { ...defaultWorkspaceShortcuts, nextTab: null }
  const raw = writeWorkspacePreferences({ language: 'en', theme: 'dark', terminal: terminalDefaults, shortcuts: shortcut })
  selectFile(raw)
  expect(await screen.findByText('Catppuccin → Tokyo Night')).toBeTruthy()
  expect(screen.getByText('Ctrl+Shift+PageDown → Unassigned')).toBeTruthy()
  expect(document.documentElement.dataset.webtuiTheme).toBe('catppuccin-latte')
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByText('Import preview')).toBeNull()
  expect(window.localStorage.getItem('shumora.theme')).toBe('light')
  selectFile(raw)
  fireEvent.click(await screen.findByRole('button', { name: 'Apply preferences' }))
  expect(onChange).toHaveBeenCalledWith(shortcut)
  expect(window.localStorage.getItem('shumora.theme')).toBe('dark')
  expect(screen.getByRole('status').textContent).toBe('Workspace preferences imported.')
})

it('does not apply malformed input and exports exactly the allowed set to the native Save dialog', async () => {
  const { onChange, save } = setup()
  window.localStorage.setItem('shumora.private', '/private/session token output')
  selectFile('{ broken')
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Apply preferences' })).toBeNull()
  expect(onChange).not.toHaveBeenCalled()
  expect(window.localStorage.getItem('shumora.theme')).toBe('light')
  fireEvent.click(screen.getByRole('button', { name: 'Export preferences' }))
  await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith(expect.any(String)))
  const [raw] = save.mock.calls[0] as unknown as [string]
  expect(raw).not.toMatch(/private|token|output/)
  expect(readWorkspacePreferences(raw)).toEqual({
    language: 'en', theme: 'light', terminal: terminalDefaults, shortcuts: defaultWorkspaceShortcuts
  })
})
