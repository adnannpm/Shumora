// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from '../src/renderer/src/Provider'
import { SavedTerminalOutputSettings } from '../src/renderer/src/SavedTerminalOutputSettings'
import type { WorkspaceAPI } from '../src/shared/types'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('warns about secrets, starts off, and only clears after explicit confirmation', async () => {
  const configure = vi.fn(async () => {})
  const clear = vi.fn(async () => {})
  vi.stubGlobal('workspace', {
    terminalOutputSettings: async () => ({ enabled: false, limitKib: 64 }),
    configureTerminalOutput: configure,
    clearSavedTerminalOutput: clear
  } as unknown as WorkspaceAPI)
  render(<Provider><SavedTerminalOutputSettings /></Provider>)
  const checkbox = screen.getByRole('checkbox', { name: 'Save terminal output' }) as HTMLInputElement
  expect(screen.getByText(/Output can contain secrets and is not encrypted/)).toBeTruthy()
  expect(checkbox.checked).toBe(false)
  await waitFor(() => expect(checkbox.disabled).toBe(false))
  fireEvent.click(checkbox)
  await waitFor(() => expect(configure).toHaveBeenCalledWith({ enabled: true, limitKib: 64 }))
  await waitFor(() => expect(checkbox.checked).toBe(true))
  fireEvent.click(screen.getByRole('button', { name: 'Clear saved output' }))
  expect(clear).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Delete saved output' }))
  expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Saved terminal output cleared.')
  expect(clear).toHaveBeenCalledTimes(1)
})
