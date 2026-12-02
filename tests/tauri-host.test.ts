import { expect, it, vi } from 'vitest'
import { createTauriWorkspace } from '../src/renderer/src/hosts/tauri'
import type { SessionEvent } from '../src/shared/types'

it('maps terminal requests and delivers ordered events only to subscribed panes', async () => {
  const invoke = vi.fn(async () => undefined)
  const host = createTauriWorkspace(invoke as never)
  await host.workspace.resize('my-session', 91, 30)
  expect(invoke).toHaveBeenCalledWith('session_resize', { id: 'my-session', cols: 91, rows: 30 })
  const listener = vi.fn()
  const stop = host.workspace.onEvent(listener)
  const output: SessionEvent = { type: 'data', id: 'my-session', generation: 2, seq: 1, data: 'Hi' }
  host.dispatch(output)
  stop()
  host.dispatch({ ...output, seq: 2 })
  expect(listener).toHaveBeenCalledExactlyOnceWith(output)
  await expect(host.workspace.gitStatus('my-session')).rejects.toThrow('not available in the Tauri preview')
})
