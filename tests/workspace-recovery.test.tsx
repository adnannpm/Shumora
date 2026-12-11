// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../src/renderer/src/App'
import { Provider } from '../src/renderer/src/Provider'
import { ReleaseNotesProvider } from '../src/renderer/src/ReleaseNotes'
import { createTauriWorkspace } from '../src/renderer/src/hosts/tauri'
import { spacesKey } from '../src/renderer/src/terminal-spaces'

vi.mock('../src/renderer/src/TerminalPane', () => ({ TerminalPane: () => null }))

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, String(value)) },
    removeItem: (key: string) => { store.delete(key) },
    clear: () => { store.clear() }
  })
})
// Chakra restores focus on a timer after a dialog closes. Let that timer run
// while jsdom still exists, otherwise it throws once the environment is torn down.
afterEach(async () => {
  cleanup()
  await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)) })
  vi.unstubAllGlobals()
})

const session = { id: 'saved-tab', name: 'Saved tab', cwd: '/tmp', agent: 'shell', status: 'exited', generation: 1 }
const layout = {
  active: 'work',
  spaces: [{
    id: 'work', name: 'Work',
    layout: { groups: [{ ids: [session.id], active: session.id }], focused: 0, orientation: 'right', tree: 0 }
  }]
}

function start(savedAt: number | null) {
  const invoke = vi.fn(async (command: string, args?: { choice?: string }) => {
    if (command === 'workspace_folder') return '/tmp'
    if (command === 'workspace_save_layout') return
    if (command === 'workspace_open') {
      if (args?.choice === 'restore') return { status: 'ready', sessions: [session], layout, useLegacy: false }
      if (args?.choice === 'reset') return { status: 'ready', sessions: [], layout: null, useLegacy: false }
      return { status: 'recovery', savedAt }
    }
    throw new Error(`Unexpected command: ${command}`)
  })
  window.workspace = createTauriWorkspace(invoke as never).workspace
  render(<Provider><ReleaseNotesProvider deferStartup><App tauriPreview /></ReleaseNotesProvider></Provider>)
  return invoke
}

it('preserves truncated legacy layout and waits for an explicit restore through the Tauri bridge', async () => {
  const invalid = '{"spaces":['
  localStorage.setItem(spacesKey, invalid)
  const invoke = start(123456)
  const restore = await screen.findByRole('button', { name: 'Restore latest backup' })
  expect(screen.getByRole('alertdialog', { name: 'Recover workspace' })).toBeTruthy()
  expect(screen.queryByRole('dialog', { name: /new in Shumora/ })).toBeNull()
  expect(invoke).toHaveBeenCalledWith('workspace_open', { legacyInvalid: true, choice: undefined })
  expect(invoke.mock.calls.some(([command]) => command === 'workspace_save_layout')).toBe(false)
  expect(localStorage.getItem(spacesKey)).toBe(invalid)
  fireEvent.click(restore)
  fireEvent.click(await screen.findByRole('button', { name: 'Got it' }))
  expect(await screen.findByRole('tab', { name: 'Saved tab' })).toBeTruthy()
  expect(invoke).toHaveBeenCalledWith('workspace_open', { legacyInvalid: true, choice: 'restore' })
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('workspace_save_layout', { layout }))
  expect(localStorage.getItem(spacesKey)).toBe(invalid)
})

it('offers the default layout when no valid backup is available', async () => {
  localStorage.setItem(spacesKey, '{"spaces":[],"active":"missing"}')
  const invoke = start(null)
  const reset = await screen.findByRole('button', { name: 'Use default layout' })
  expect(screen.queryByRole('button', { name: 'Restore latest backup' })).toBeNull()
  expect(invoke.mock.calls.some(([command]) => command === 'workspace_save_layout')).toBe(false)
  fireEvent.click(reset)
  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Recover workspace' })).toBeNull())
  expect(invoke).toHaveBeenCalledWith('workspace_open', { legacyInvalid: true, choice: 'reset' })
  expect(screen.queryByRole('tab', { name: 'Saved tab' })).toBeNull()
})
