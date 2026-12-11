// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Session, SessionEvent, WorkspaceAPI } from '../src/shared/types'
import App from '../src/renderer/src/App'
import { Provider } from '../src/renderer/src/Provider'
import { notificationPreferenceKey } from '../src/renderer/src/agent-notification-policy'

vi.mock('../src/renderer/src/TerminalPane', () => ({
  TerminalPane: ({ session, focused }: { session: Session; focused: boolean }) =>
    <div data-testid={session.id} data-focused={focused} />
}))

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('localStorage', new JSDOM('', { url: 'https://shumora.test' }).window.localStorage)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function setup() {
  const sessions: Session[] = ['active', 'background', 'restored'].map(id => ({
    id,
    name: 'Private session name ' + id,
    cwd: '/private/secret',
    agent: 'pi',
    status: 'running',
    generation: 2,
    activity: id === 'restored' ? 'waiting' : undefined
  }))
  const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const notify = vi.fn(async () => {})
  let onEvent!: (event: SessionEvent) => void
  let onFocus!: Parameters<NonNullable<WorkspaceAPI['onAgentNotificationFocus']>>[0]
  window.workspace = {
    list: async () => sessions,
    folder: async () => '/tmp',
    onEvent: callback => { onEvent = callback; return () => {} },
    onAgentNotificationFocus: callback => { onFocus = callback; return () => {} },
    notifyAgentWaiting: notify,
    gitStatus: async () => ({ isRepo: false, changes: [] }),
  } as Partial<WorkspaceAPI> as WorkspaceAPI
  render(<Provider><App tauriPreview /></Provider>)
  await screen.findByRole('tab', { name: 'Private session name active' })
  const report = (id: string, activity: Session['activity'] | null, generation = 2) =>
    act(() => onEvent({ type: 'activity', id, activity: activity ?? null, generation }))
  return { notify, focused, report, focus: (id: string, generation = 2) => act(() => onFocus({ id, generation })) }
}

it('notifies just once per waiting transition of an unviewed session, without passing private text', async () => {
  const { notify, report, focused } = await setup()
  report('background', 'waiting', 1)
  report('restored', 'waiting')
  report('active', 'waiting')
  expect(notify).not.toHaveBeenCalled()

  report('background', 'waiting')
  report('background', 'waiting')
  expect(notify.mock.calls).toEqual([['background', 2, 'en']])
  report('background', 'done')
  report('background', 'error')
  expect(notify).toHaveBeenCalledTimes(1)
  report('background', 'waiting')
  expect(notify).toHaveBeenCalledTimes(2)

  focused.mockReturnValue(false)
  report('active', 'working')
  report('active', 'waiting')
  expect(notify.mock.calls.at(-1)).toEqual(['active', 2, 'en'])
})

it('persists the Workspace toggle and does not notify while disabled', async () => {
  const { notify, report } = await setup()
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Workspace' }))
  const setting = screen.getByRole('checkbox', { name: 'Agent notifications' })
  expect((setting as HTMLInputElement).checked).toBe(true)
  fireEvent.click(setting)
  await waitFor(() => expect(window.localStorage.getItem(notificationPreferenceKey)).toBe('false'))
  report('background', 'waiting')
  expect(notify).not.toHaveBeenCalled()
  fireEvent.click(setting)
  await waitFor(() => expect(window.localStorage.getItem(notificationPreferenceKey)).toBe('true'))
  report('background', 'waiting')
  expect(notify).not.toHaveBeenCalled()
  report('background', 'working')
  report('background', 'waiting')
  expect(notify).toHaveBeenCalledTimes(1)
})

it('routes clicks to the running terminal and ignores click targets from an older process', async () => {
  const { focus } = await setup()
  const target = screen.getByRole('tab', { name: 'Private session name background' })
  focus('background', 1)
  expect(target.getAttribute('aria-selected')).toBe('false')
  focus('background')
  expect(target.getAttribute('aria-selected')).toBe('true')
  expect(screen.getByTestId('background').getAttribute('data-focused')).toBe('true')
})
