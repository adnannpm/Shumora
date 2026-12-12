// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Session, WorkspaceAPI } from '../src/shared/types'
import type { LauncherProfile } from '../src/shared/launcher-profiles'
vi.mock('../src/renderer/src/TerminalPane', () => ({ TerminalPane: ({ session, visible, focused, autoFocusBlocked, onFocus }: { session: Session; visible: boolean; focused: boolean; autoFocusBlocked: boolean; onFocus: () => void }) => <div data-testid={session.id} data-visible={visible} data-focused={focused && !autoFocusBlocked} onClick={onFocus}>{session.error}</div> }))
import App from '../src/renderer/src/App'
import { Provider } from '../src/renderer/src/Provider'
import { layoutPresetsKey } from '../src/renderer/src/layout-presets'
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('localStorage', { getItem: () => 'true', setItem() {} })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function setup(count = 1, approved = true, defaultAgent: Session['agent'] = 'pi') {
  let sessions: Session[] = Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    name: `Pi ${i + 1}`,
    cwd: '/tmp',
    agent: 'pi',
    status: 'running',
    generation: 1
  }))
  let counter = count
  const api: WorkspaceAPI = {
    gitStatus: vi.fn(async () => ({ isRepo: false, changes: [] })),
    gitDiff: vi.fn(),
    gitStage: vi.fn(),
    gitUnstage: vi.fn(),
    gitStageAll: vi.fn(),
    gitUnstageAll: vi.fn(),
    gitDiscard: vi.fn(),
    gitCommit: vi.fn(),
    gitPush: vi.fn(),
    gitPushInfo: vi.fn(async () => ({ branch: 'main', hasUpstream: true, ahead: 0, behind: 0, commits: [] })),
    gitCommitModels: vi.fn(),
    gitGenerateMessage: vi.fn(),
    gitBranches: vi.fn(),
    gitCreateWorktree: vi.fn(),
    gitSwitch: vi.fn(),
    list: vi.fn(async () => sessions),
    creationFolder: vi.fn(async id => sessions.find(s => s.id === id)!.cwd),
    create: vi.fn(async (cwd = '/tmp', agent: Session['agent'] = defaultAgent) => {
      const n = ++counter
      const s: Session = {
        id: String(n),
        name: agent === 'shell' ? 'new CLI' : `${agent === 'pi' ? 'Pi' : 'OpenCode'} ${n}`,
        cwd,
        agent,
        status: 'running',
        generation: 1
      }
      sessions = [...sessions, s]
      return s
    }),
    rename: vi.fn(async (id, name) => {
      const session = { ...sessions.find(s => s.id === id)!, name }
      sessions = sessions.map(s => (s.id === id ? session : s))
      return session
    }),
    close: vi.fn(async () => approved),
    folder: async () => '/tmp',
    chooseFolder: vi.fn(async () => '/project'),
    onEvent: vi.fn(() => () => {}),
    snapshot: vi.fn(),
    input: vi.fn(),
    resize: vi.fn(),
    stop: vi.fn(),
    restart: vi.fn()
  }
  window.terminalAgent = {
    status: vi.fn(async () => ({ active: 'opencode' as const, canChange: true, installed: { pi: true, opencode: true } })),
    select: vi.fn()
  }
  window.piPlugin = { status: async () => ({ installed: true }) } as any
  window.plugins = { status: async () => ({ id: '9router', installed: true }) } as any
  window.workspace = api
  render(
    <Provider>
      <App />
    </Provider>
  )
  return api
}
async function launchCli(group: number) {
  const trigger = screen.getByRole('button', { name: `New session options in group ${group}` })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  const menu = await waitFor(() => {
    const element = document.getElementById(trigger.getAttribute('aria-controls')!)
    expect(element?.getAttribute('data-state')).toBe('open')
    expect(document.activeElement).toBe(element)
    return element!
  })
  fireEvent.keyDown(menu, { key: 'Home' })
  await waitFor(() => expect(menu.querySelector('[data-value="shell"]')?.hasAttribute('data-highlighted')).toBe(true))
  fireEvent.keyDown(menu, { key: 'Enter' })
}

it('saves, reapplies and deletes named layouts from the terminal toolbar', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  const api = setup(3)
  await screen.findByRole('tab', { name: 'Pi 1' })

  async function openPresets() {
    fireEvent.click(await screen.findByRole('button', { name: 'Layout presets' }))
    const dialog = await screen.findByRole('dialog', { name: 'Layout presets' })
    await flushAnimationFrames()
    return within(dialog)
  }
  function savePreset(dialog: ReturnType<typeof within>, name: string) {
    fireEvent.change(dialog.getByRole('textbox', { name: 'Preset name' }), { target: { value: name } })
    const save = dialog.getByRole('button', { name: 'Save current layout' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
    fireEvent.submit(save.form!)
  }

  let dialog = await openPresets()
  savePreset(dialog, 'One pane')
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Split down' }))
  let separator = screen.getByRole('separator', { name: 'Resize terminal groups' })
  fireEvent.keyDown(separator, { key: 'ArrowDown' })
  fireEvent.keyDown(separator, { key: 'ArrowDown' })
  dialog = await openPresets()
  savePreset(dialog, 'Stacked')
  expect(JSON.parse(storage.get(layoutPresetsKey)!)).toEqual([
    { name: 'One pane', tree: 0 },
    { name: 'Stacked', tree: { orientation: 'down', ratio: 60, first: 0, second: 1 } },
  ])

  fireEvent.click(dialog.getByRole('button', { name: 'Apply preset One pane' }))
  await screen.findByRole('button', { name: 'Layout presets' })
  expect(screen.queryByRole('separator', { name: 'Resize terminal groups' })).toBeNull()
  expect(screen.getAllByRole('tab')).toHaveLength(3)

  dialog = await openPresets()
  fireEvent.click(dialog.getByRole('button', { name: 'Apply preset Stacked' }))
  separator = await screen.findByRole('separator', { name: 'Resize terminal groups' })
  expect(separator.getAttribute('aria-orientation')).toBe('horizontal')
  expect(separator.getAttribute('aria-valuenow')).toBe('60')
  expect(screen.getAllByRole('tab')).toHaveLength(3)
  expect(screen.getByTestId('1').getAttribute('data-focused')).toBe('true')
  expect(api.close).not.toHaveBeenCalled()
  expect(api.create).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Zoom active pane' }))
  expect(screen.queryByRole('separator', { name: 'Resize terminal groups' })).toBeNull()
  dialog = await openPresets()
  fireEvent.click(dialog.getByRole('button', { name: 'Apply preset Stacked' }))
  await screen.findByRole('separator', { name: 'Resize terminal groups' })

  dialog = await openPresets()
  fireEvent.click(dialog.getByRole('button', { name: 'Delete preset One pane' }))
  expect(dialog.queryByRole('button', { name: 'Apply preset One pane' })).toBeNull()
  expect(JSON.parse(storage.get(layoutPresetsKey)!)).toHaveLength(1)
})

it('drags the native window only from empty title bar space, never from launcher items', async () => {
  setup()
  const startDragging = vi.fn(async () => {})
  window.shumoraWindow = { startDragging, minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {}, isMaximized: async () => false, onMaximizedChange: () => () => {} }
  try {
    const tab = await screen.findByRole('tab', { name: 'Pi 1' })
    const titlebar = tab.closest('.tab-group-bar')!
    fireEvent.mouseDown(titlebar, { button: 0 })
    expect(startDragging).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(tab, { button: 0 })
    const launcher = screen.getByRole('button', { name: 'New session options in group 1' })
    expect(launcher.closest('.pinned-launcher')).toBeTruthy()
    expect(titlebar.contains(launcher)).toBe(false)
    launcher.focus()
    fireEvent.keyDown(launcher, { key: 'ArrowDown' })
    fireEvent.mouseDown(await screen.findByRole('menuitem', { name: 'CLI' }), { button: 0 })
    expect(startDragging).toHaveBeenCalledTimes(1)
  } finally { delete window.shumoraWindow }
})

it('creates a named empty Space and keeps the existing terminal in Default', async () => {
  const api = setup(1, true, 'shell')
  await screen.findByRole('tab', { name: 'Pi 1' })
  expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-current')).toBe('page')
  expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull()
  const spaces = screen.getByRole('region', { name: 'Spaces' })
  expect(spaces.contains(screen.getByRole('button', { name: 'New Space' }))).toBe(true)
  const dock = screen.getByRole('group', { name: 'Default' })
  const toggle = screen.getByRole('button', { name: 'Toggle Default' })
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(dock.querySelector('[aria-current="true"]')?.textContent).toContain('Pi 1')
  expect(dock.contains(document.getElementById(toggle.getAttribute('aria-controls')!))).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'New Space' }))
  fireEvent.change(await screen.findByRole('textbox', { name: 'Space name' }), { target: { value: 'Frontend' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create Space' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Frontend' }).getAttribute('aria-pressed')).toBe('true'))
  expect(screen.queryByRole('tab', { name: 'Pi 1' })).toBeNull()
  expect(api.create).not.toHaveBeenCalled()
  await launchCli(1)
  expect(await screen.findByRole('tab', { name: 'new CLI' })).toBeTruthy()
  const firstToggle = screen.getByRole('button', { name: 'Toggle Default' })
  const secondToggle = screen.getByRole('button', { name: 'Toggle Frontend' })
  expect(firstToggle.getAttribute('aria-expanded')).toBe('true')
  expect(secondToggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(firstToggle)
  expect(firstToggle.getAttribute('aria-expanded')).toBe('false')
  expect(secondToggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Default' }))
  expect(screen.getByRole('tab', { name: 'Pi 1' })).toBeTruthy()
  expect(screen.queryByRole('tab', { name: 'new CLI' })).toBeNull()
  expect(api.close).not.toHaveBeenCalled()
})

it('opens project terminals at their root, moves the mounted tab and restores its membership', async () => {
  const saved = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value)
  })
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  const pane = screen.getByTestId('1')
  fireEvent.click(screen.getByRole('button', { name: 'New Space' }))
  fireEvent.change(await screen.findByRole('textbox', { name: 'Space name' }), { target: { value: 'Project' } })
  fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }))
  await screen.findByText('/project')
  fireEvent.click(screen.getByRole('button', { name: 'Create Space' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Default' }))
  fireEvent.contextMenu(await screen.findByRole('tab', { name: 'Pi 1' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Move to Project' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Project' }).getAttribute('aria-pressed')).toBe('true'))
  expect(screen.getByTestId('1')).toBe(pane)
  expect(api.create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Default' }))
  expect(screen.queryByRole('tab')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Project' }))
  await launchCli(1)
  await waitFor(() => expect(api.create).toHaveBeenCalledWith('/project'))
  await screen.findByRole('tab', { name: 'Pi 2' })
  fireEvent.click(screen.getByRole('button', { name: 'Split down' }))
  await screen.findByRole('separator', { name: 'Resize terminal groups' })
  expect(api.input).not.toHaveBeenCalled()
  expect(api.close).not.toHaveBeenCalled()
  expect(api.stop).not.toHaveBeenCalled()
  expect(api.restart).not.toHaveBeenCalled()

  cleanup()
  render(<Provider><App /></Provider>)
  await screen.findByRole('tab', { name: 'Pi 2' })
  expect(screen.getByRole('tablist', { name: 'Session group 1' }).contains(screen.getByRole('tab', { name: 'Pi 1' }))).toBe(true)
  expect(screen.getByRole('tablist', { name: 'Session group 2' }).contains(screen.getByRole('tab', { name: 'Pi 2' }))).toBe(true)
  expect(screen.getByRole('button', { name: 'Project' }).title).toBe('/project')
  fireEvent.click(screen.getByRole('button', { name: 'Default' }))
  expect(screen.queryByRole('tab')).toBeNull()
})

it('renames and closes a Space from its left-click actions menu', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'Actions for Default' }))
  await selectMenuItem(await screen.findByRole('menuitem', { name: 'Edit Space' }))
  fireEvent.change(await screen.findByRole('textbox', { name: 'Space name' }), { target: { value: 'Backend' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  const actions = await screen.findByRole('button', { name: 'Actions for Backend' })
  expect(screen.getByRole('tab', { name: 'Pi 1' })).toBeTruthy()
  fireEvent.click(actions)
  await selectMenuItem(await screen.findByRole('menuitem', { name: 'Close Space' }))
  await screen.findByRole('alertdialog', { name: 'Close Backend?' })
  expect(api.close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Close Space' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Actions for Backend' })).toBeNull())
  expect(api.close).toHaveBeenCalledWith('1')
})

it('starts with empty Agents and launches a detected harness only after selecting a Space', async () => {
  const api = setup(0)
  await screen.findByRole('region', { name: 'Spaces' })
  expect(screen.queryByRole('button', { name: 'New session options in group 1' })).toBeNull()
  expect(api.create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'New Space' }))
  fireEvent.change(await screen.findByRole('textbox', { name: 'Space name' }), { target: { value: 'Local' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create Space' }))
  await screen.findByRole('button', { name: 'Local' })
  vi.mocked(window.terminalAgent!.status).mockResolvedValue({ active: 'pi', canChange: true, installed: { pi: false, opencode: false }, launchers: ['codex'] })
  fireEvent.click(screen.getByRole('button', { name: 'New session options in group 1' }))
  const codex = await screen.findByRole('menuitem', { name: 'Codex' })
  expect(codex.querySelector('[data-harness="codex"]')?.getAttribute('aria-hidden')).toBe('true')
  expect(screen.queryByRole('menuitem', { name: 'Pi' })).toBeNull()
  await selectMenuItem(codex)
  await waitFor(() => expect(api.create).toHaveBeenCalledWith('/tmp', 'codex'))
})

it('offers the detected Antigravity launcher and launches it in the selected directory', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  vi.mocked(api.creationFolder).mockResolvedValue('/workspace/selected group')
  vi.mocked(window.terminalAgent!.status).mockResolvedValue({ active: 'pi', canChange: true, installed: { pi: false, opencode: false }, launchers: ['antigravity'] })
  // The launcher menu mounts asynchronously; scope the query to this trigger's
  // menu so parallel test load cannot make an unrelated menu or a late mount win.
  const trigger = screen.getByRole('button', { name: 'New session options in group 1' })
  fireEvent.click(trigger)
  const menu = await waitForMenu(trigger)
  const antigravity = await menu.findByRole('menuitem', { name: 'Antigravity' }, { timeout: 5000 })
  expect(antigravity.querySelector('[data-harness="antigravity"]')?.getAttribute('aria-hidden')).toBe('true')
  expect(menu.queryByRole('menuitem', { name: 'Gemini CLI' })).toBeNull()
  await selectMenuItem(antigravity)
  await waitFor(() => expect(api.create).toHaveBeenCalledExactlyOnceWith('/workspace/selected group', 'antigravity'))
})

it('hides Search on manual collapse, then finds a terminal by title or folder after expanding', async () => {
  const api = setup()
  const first = await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'New terminal in folder…' }))
  await screen.findByRole('tab', { name: 'Pi 2' })
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))
  fireEvent.click(first)
  fireEvent.click(screen.getByRole('button', { name: 'Library' }))
  fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
  expect(screen.queryByRole('button', { name: 'Search terminals' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
  expect(screen.getByRole('button', { name: 'All' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Search terminals' }))
  const results = within(await screen.findByRole('dialog', { name: 'Search terminals' }))
  const search = results.getByRole('searchbox', { name: 'Tab title or folder' })
  fireEvent.change(search, { target: { value: 'not a terminal' } })
  expect(screen.getByText('No matching terminals.')).toBeTruthy()
  fireEvent.change(search, { target: { value: 'PI 1' } })
  expect(results.getByRole('button', { name: /Pi 1/ })).toBeTruthy()
  expect(results.queryByRole('button', { name: /Pi 2/ })).toBeNull()
  fireEvent.change(search, { target: { value: '/PROJECT' } })
  expect(results.getByRole('button', { name: /Pi 2.*project/ })).toBeTruthy()
  fireEvent.keyDown(search, { key: 'Enter' })
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search terminals' })).toBeNull())
  expect(screen.getByTestId('2').getAttribute('data-focused')).toBe('true')
  expect(screen.getByRole('tab', { name: 'Pi 2' }).closest('[role="tablist"]')).toBe(screen.getByRole('tablist', { name: 'Session group 2' }))
  expect(api.create).toHaveBeenCalledTimes(1)
})

it('checks on startup and opens About & Updates from the in-app update notification without stopping sessions', async () => {
  let listener = (_: import('../src/shared/updates').UpdateState) => {}
  window.updates = {
    status: async () => ({ status: 'idle', currentVersion: '1.0.0' }),
    onState: cb => { listener = cb; return () => {} },
    check: vi.fn(async () => { listener({ status: 'available', currentVersion: '1.0.0', version: '1.1.0' }) }),
    download: vi.fn(async () => {}), install: vi.fn(async () => {})
  }
  const api = setup()
  try {
    const viewUpdate = await screen.findByRole('button', { name: 'View update' })
    expect(screen.getByRole('status').textContent).toContain('1.1.0')
    expect(window.updates.check).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(viewUpdate)
    expect(await screen.findByRole('heading', { name: 'About & Updates' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Check for updates' })).toBeTruthy()
    expect(window.updates.download).not.toHaveBeenCalled()
    expect(window.updates.install).not.toHaveBeenCalled()
    expect(api.stop).not.toHaveBeenCalled()
  } finally { delete (window as any).updates }
})

it('opens a shell from the plus button even when the active tab was launched with Pi', async () => {
  const api = setup(1, true, 'shell')
  await screen.findByRole('tab', { name: 'Pi 1' })
  await launchCli(1)
  await screen.findByRole('tab', { name: 'new CLI' })
  expect(api.create).toHaveBeenCalledTimes(1)
  expect(api.create).toHaveBeenCalledWith('/tmp')
  expect(window.terminalAgent!.select).not.toHaveBeenCalled()
  expect(screen.queryByRole('heading', { name: 'Set up your Terminals' })).toBeNull()
})

async function openTabMenu(tab: HTMLElement) {
  // A layout change committed with the opening click tears the menu down again, and on a
  // loaded runner that lands between the context menu event and the frame it renders in.
  // Re-dispatch until the menu survives instead of trusting a single event.
  await waitFor(() => {
    fireEvent.contextMenu(tab)
    expect(screen.queryByRole('menu')).not.toBeNull()
  })
  return within(screen.getByRole('menu'))
}

function flushAnimationFrames() {
  return act(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
}

it('manages profiles from the plus menu and only launches explicitly in the chosen group’s live directory', async () => {
  let profiles: LauncherProfile[] = [{
    id: 'missing',
    name: 'Missing CLI',
    executable: '/missing',
    args: [],
    unavailableReason: '/missing was not found or is not executable.'
  }]
  const launcher = {
    list: vi.fn(async () => profiles),
    save: vi.fn(async (input: Omit<LauncherProfile, 'id' | 'unavailableReason'>, id = 'custom') => {
      const profile = { ...input, id, unavailableReason: null }
      profiles = [...profiles.filter(item => item.id !== id), profile]
      return profile
    }),
    remove: vi.fn(async (id: string) => { profiles = profiles.filter(item => item.id !== id) }),
    launch: vi.fn(async (_id: string, cwd?: string): Promise<Session> => ({
      id: 'launched', name: 'Local tool', cwd: cwd!, agent: 'custom', status: 'running', generation: 1
    }))
  }
  vi.stubGlobal('launcherProfiles', launcher)
  const workspace = setup()
  vi.mocked(workspace.creationFolder).mockResolvedValue('/project/live directory')
  await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'New terminal in folder…' }))
  await screen.findByRole('tab', { name: 'Pi 2' })
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))

  async function openLauncher(name = 'New session options in group 2') {
    const trigger = screen.getByRole('button', { name })
    fireEvent.click(trigger)
    return waitFor(() => {
      const menu = document.getElementById(trigger.getAttribute('data-controls') ?? '')
      expect(menu).not.toBeNull()
      expect(document.activeElement).toBe(menu)
      return within(menu!)
    })
  }
  async function manageProfiles(name?: string) {
    const menu = await openLauncher(name)
    await selectMenuItem(menu.getByRole('menuitem', { name: 'Manage launcher profiles…' }))
    await screen.findByRole('dialog', { name: 'Launcher profiles' })
  }
  await manageProfiles()
  await screen.findByText('/missing was not found or is not executable.')
  fireEvent.click(screen.getByRole('button', { name: 'New profile' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Profile name' }), { target: { value: 'Local tool' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Executable' }), { target: { value: '/opt/my tool' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add argument' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Argument 1' }), { target: { value: 'two words; $(literal)' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add argument' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
  await screen.findByText('Executable available')
  expect(launcher.save).toHaveBeenCalledWith({
    name: 'Local tool', executable: '/opt/my tool', args: ['two words; $(literal)', '']
  }, undefined)
  expect(launcher.launch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  const menu = await openLauncher()
  const missing = await menu.findByRole('menuitem', { name: /Missing CLI/ })
  expect(missing.getAttribute('aria-disabled')).toBe('true')
  expect(missing.textContent).toContain('was not found or is not executable')
  expect(menu.getByRole('menuitem', { name: 'CLI' })).toBeTruthy()
  expect(menu.getByRole('menuitem', { name: 'OpenCode' })).toBeTruthy()
  await selectMenuItem(menu.getByRole('menuitem', { name: /Local tool/ }))
  const tab = await screen.findByRole('tab', { name: 'Local tool' })
  expect(workspace.creationFolder).toHaveBeenCalledExactlyOnceWith('2')
  expect(launcher.launch).toHaveBeenCalledExactlyOnceWith('custom', '/project/live directory')
  expect(tab.closest('[role="tablist"]')).toBe(screen.getByRole('tablist', { name: 'Session group 2' }))
  expect(workspace.create).toHaveBeenCalledTimes(1)

  await manageProfiles('New session options in focused pane')
  fireEvent.click(await screen.findByRole('button', { name: 'Edit profile Local tool' }))
  expect((screen.getByRole('textbox', { name: 'Argument 1' }) as HTMLInputElement).value).toBe('two words; $(literal)')
  fireEvent.change(screen.getByRole('textbox', { name: 'Profile name' }), { target: { value: 'Renamed tool' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Delete profile Renamed tool' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete profile Renamed tool' })).toBeNull())
  expect(launcher.remove).toHaveBeenCalledExactlyOnceWith('custom')
  expect(launcher.launch).toHaveBeenCalledTimes(1)
  expect(tab.isConnected).toBe(true)
})

// Chakra renders the menu into a portal and flips its state asynchronously, so
// wait for this trigger's menu to be open before querying its items.
function waitForMenu(trigger: HTMLElement) {
  return waitFor(() => {
    const id = trigger.getAttribute('data-controls') ?? trigger.getAttribute('aria-controls') ?? ''
    const menu = document.getElementById(id)
    expect(menu?.getAttribute('data-state')).toBe('open')
    return within(menu!)
  })
}

async function openSessionMenu(name = 'New session options in group 1') {
  const trigger = screen.getByRole('button', { name })
  fireEvent.click(trigger)
  return waitForMenu(trigger)
}

async function selectMenuItem(item: HTMLElement) {
  fireEvent.pointerDown(item, { pointerType: 'mouse', button: 0 })
  await waitFor(() => expect(item.hasAttribute('data-highlighted')).toBe(true))
  fireEvent.pointerUp(item, { pointerType: 'mouse', button: 0 })
  fireEvent.click(item)
}

it('offers CLI and available harnesses and creates in the clicked group folder without changing Settings', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'New terminal in folder…' }))
  await screen.findByRole('tab', { name: 'Pi 2' })
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 1' }))

  const menu = await openSessionMenu('New session options in group 2')
  const code = await menu.findByRole('menuitem', { name: 'OpenCode' })
  await waitFor(() => expect(code.hasAttribute('data-disabled')).toBe(false))
  expect(menu.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['CLI', 'Pi', 'OpenCode'])
  const agents = menu.getByRole('group', { name: 'Start an agent' })
  expect(agents.contains(code)).toBe(true)
  expect(agents.contains(menu.getByRole('menuitem', { name: 'CLI' }))).toBe(false)
  for (const item of menu.getAllByRole('menuitem')) expect(item.querySelector('[data-harness][aria-hidden="true"]')).toBeTruthy()
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('menu')))

  await selectMenuItem(code)
  await waitFor(() => expect(api.create).toHaveBeenLastCalledWith('/project', 'opencode'))

  const tab = await screen.findByRole('tab', { name: 'OpenCode 3' })
  expect(tab.closest('[role="tablist"]')).toBe(screen.getByRole('tablist', { name: 'Session group 2' }))

  // The clicked group supplies the folder, not the program.
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 1' }))
  await launchCli(2)
  const nextShell = await screen.findByRole('tab', { name: 'Pi 4' })
  expect(api.create).toHaveBeenLastCalledWith('/project')
  expect(nextShell.closest('[role="tablist"]')).toBe(screen.getByRole('tablist', { name: 'Session group 2' }))

  fireEvent.click(screen.getByRole('tab', { name: 'Pi 2' }))
  await launchCli(2)
  await screen.findByRole('tab', { name: 'Pi 5' })
  expect(api.create).toHaveBeenLastCalledWith('/project')
  expect(window.terminalAgent!.select).not.toHaveBeenCalled()
  expect(api.stop).not.toHaveBeenCalled()
  expect(api.restart).not.toHaveBeenCalled()
})

it('switches directly between group launchers without a late dismissal closing the new menu', async () => {
  setup(2)
  await screen.findByRole('tab', { name: 'Pi 2' })
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))

  const first = screen.getByRole('button', { name: 'New session options in group 1' })
  const second = screen.getByRole('button', { name: 'New session options in group 2' })

  fireEvent.click(first)
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('menu')))
  await flushAnimationFrames()

  fireEvent.pointerDown(second, { button: 0 })
  fireEvent.pointerUp(second, { button: 0 })
  fireEvent.click(second)
  await flushAnimationFrames()

  await waitFor(() => expect(second.getAttribute('aria-expanded')).toBe('true'))
  await waitFor(() => expect(first.getAttribute('aria-expanded')).toBe('false'))
  await waitFor(() => expect(screen.getAllByRole('menu')).toHaveLength(1))
})
it('refreshes installation status on opening and supports keyboard dismissal with focus return', async () => {
  setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  const status = vi.mocked(window.terminalAgent!.status)
  status.mockResolvedValue({ active: 'pi', canChange: true, installed: { pi: true, opencode: false } })
  const trigger = screen.getByRole('button', { name: 'New session options in group 1' })
  let menu = await openSessionMenu()
  const code = await menu.findByRole('menuitem', { name: 'OpenCode' })
  await waitFor(() => expect(status).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(code.getAttribute('data-disabled')).not.toBeNull())
  expect(code.getAttribute('data-disabled')).not.toBeNull()
  expect(screen.getByTestId('1').getAttribute('data-focused')).toBe('false')
  fireEvent.keyDown(code, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(trigger))
  status.mockResolvedValue({ active: 'pi', canChange: true, installed: { pi: true, opencode: true } })
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  menu = await waitForMenu(trigger)
  const enabledCode = await menu.findByRole('menuitem', { name: 'OpenCode' })
  await waitFor(() => expect(enabledCode.hasAttribute('data-disabled')).toBe(false))
  expect(status).toHaveBeenCalledTimes(3)
  fireEvent.keyDown(enabledCode, { key: 'Escape' })
})
it('keeps the last installation result clickable during a slow menu refresh', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  const status = vi.mocked(window.terminalAgent!.status)
  await waitFor(() => expect(status).toHaveBeenCalledTimes(1))
  let finish!: (value: Awaited<ReturnType<typeof status>>) => void
  status.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const menu = await openSessionMenu()
  const pi = await menu.findByRole('menuitem', { name: 'Pi' })
  expect(pi.hasAttribute('data-disabled')).toBe(false)
  expect(menu.getByRole('menuitem', { name: 'OpenCode' }).hasAttribute('data-disabled')).toBe(false)
  await act(async () => { finish({ active: 'pi', canChange: true, installed: { pi: true, opencode: false } }) })
  await waitFor(() => expect(screen.getByRole('menuitem', { name: 'OpenCode' }).hasAttribute('data-disabled')).toBe(true))
  fireEvent.pointerDown(pi, { button: 0 })
  await waitFor(() => expect(pi.hasAttribute('data-highlighted')).toBe(true))
  fireEvent.click(pi)
  await screen.findByRole('tab', { name: 'Pi 2' })
  expect(api.create).toHaveBeenLastCalledWith('/tmp', 'pi')
})
it('focuses an Explorer-opened terminal and switches back from Settings', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  const listener = vi.mocked(api.onEvent).mock.calls[0][0]
  act(() => listener({ type: 'opened', session: { id: 'explorer', name: 'Pi 2', cwd: 'C:\\Projects', agent: 'pi', status: 'running', generation: 1 } }))
  expect((await screen.findByRole('tab', { name: 'Pi 2' })).getAttribute('aria-selected')).toBe('true')
  expect(screen.getByTestId('explorer').getAttribute('data-visible')).toBe('true')
  expect(api.create).not.toHaveBeenCalled()
})
it('shows activity and an unread badge for a hidden agent, clearing it when selected', async () => {
  const api = setup(2)
  await screen.findByRole('tab', { name: 'Pi 2' })
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 1' }))
  const listener = vi.mocked(api.onEvent).mock.calls[0][0]
  act(() => listener({ type: 'activity', id: '2', generation: 0, activity: 'error' }))
  expect(screen.queryByLabelText('Unread agent update')).toBeNull()
  expect(screen.getByRole('tab', { name: 'Pi 2' }).textContent).not.toContain('Agent error')
  act(() => listener({ type: 'activity', id: '2', generation: 1, activity: 'working' }))
  expect(screen.getByRole('tab', { name: 'Pi 2' }).textContent).toContain('Working')
  act(() => listener({ type: 'activity', id: '2', generation: 1, activity: 'done' }))
  expect(screen.getByLabelText('Unread agent update')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 2' }))
  await waitFor(() => expect(screen.queryByLabelText('Unread agent update')).toBeNull())
})
it('keeps full names available on hover without a terminal dropdown', async () => {
  setup(20)
  const tab = await screen.findByRole('tab', { name: 'Pi 20' })
  expect(tab.title).toBe('Pi 20')
  expect(screen.queryByRole('button', { name: 'List terminals in group 1' })).toBeNull()
})
it('slides tabs horizontally without browser dragging or restarting Pi', async () => {
  vi.stubGlobal('PointerEvent', MouseEvent)
  const api = setup(3); await screen.findByRole('tab', { name: 'Pi 3' })
  const tabs = screen.getAllByRole('tab').map(tab => tab.parentElement!)
  tabs.forEach((tab, i) => { tab.getBoundingClientRect = () => ({ left: i * 100, right: (i + 1) * 100, width: 100 } as DOMRect); tab.setPointerCapture = vi.fn() })
  screen.getByRole('tablist', { name: 'Session group 1' }).getBoundingClientRect = () => ({ left: 0, right: 300, width: 300 } as DOMRect)
  expect(tabs[2].getAttribute('draggable')).toBeNull()
  fireEvent.pointerDown(tabs[2], { clientX: 250, button: 0 })
  fireEvent.pointerMove(tabs[2], { clientX: 20, clientY: 500, buttons: 1 })
  fireEvent.pointerUp(tabs[2], { clientX: 20 })
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 3' }))
  expect(screen.queryByRole('menu')).toBeNull()
  // The reorder renders after the dispatch, which can trail the event on a loaded runner.
  await waitFor(() => expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Pi 3', 'Pi 1', 'Pi 2']))
  expect(api.create).not.toHaveBeenCalled(); expect(api.stop).not.toHaveBeenCalled(); expect(api.restart).not.toHaveBeenCalled()
})
it('does not capture normal clicks and releases capture after sliding before selecting another tab', async () => {
  vi.stubGlobal('PointerEvent', MouseEvent)
  setup(2); await screen.findByRole('tab', { name: 'Pi 2' })
  const first = screen.getByRole('tab', { name: 'Pi 1' }).parentElement!
  const capture = vi.fn(), release = vi.fn()
  first.setPointerCapture = capture; first.releasePointerCapture = release; first.hasPointerCapture = () => true
  fireEvent.pointerDown(first, { clientX: 50, button: 0 })
  expect(capture).not.toHaveBeenCalled()
  fireEvent.pointerUp(first, { clientX: 50 })
  expect(screen.getByRole('tab', { name: 'Pi 1' }).getAttribute('aria-selected')).toBe('true')
  fireEvent.pointerDown(first, { clientX: 50, button: 0 })
  fireEvent.pointerMove(first, { clientX: 70, buttons: 1 })
  fireEvent.pointerUp(first, { clientX: 70 })
  expect(release).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 2' }))
  expect(screen.getByRole('tab', { name: 'Pi 2' }).getAttribute('aria-selected')).toBe('true')
})
it('shows startup as a tab with workspace navigation and creates in the active group', async () => {
  const api = setup(); await screen.findByRole('tab', { name: 'Pi 1' })
  expect(screen.getByRole('complementary', { name: 'Main sidebar' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Library' }).nextElementSibling).toBe(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.queryByRole('heading', { name: 'Council' })).toBeNull()
  expect(screen.getByRole('navigation', { name: 'Main navigation' }).contains(screen.getByRole('button', { name: 'Settings' }))).toBe(true)
  expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-current')).toBe('page')
  expect(api.create).not.toHaveBeenCalled()
  await launchCli(1)
  await screen.findByRole('tab', { name: 'Pi 2' })
  expect(screen.getByTestId('1').getAttribute('data-visible')).toBe('false')
  expect(screen.getByTestId('2').getAttribute('data-visible')).toBe('true')
})
it('opens settings and collapses navigation without stopping or recreating sessions', async () => {
  const api = setup(); await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy()
  expect(screen.getByTestId('1').getAttribute('data-visible')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
  expect(screen.getByRole('tab', { name: 'Pi 1' })).toBeTruthy()
  expect(screen.getByTestId('1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
  expect(screen.getByRole('button', { name: 'Expand sidebar' }).getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByRole('button', { name: 'All' })).toBeNull()
  expect(screen.getByRole('tab', { name: 'Pi 1' })).toBeTruthy()
  expect(api.create).not.toHaveBeenCalled(); expect(api.stop).not.toHaveBeenCalled()
})
it('opens 9router and Library without recreating or stopping terminal sessions', async () => {
  const api = setup(); await screen.findByRole('tab', { name: 'Pi 1' })
  await screen.findByRole('button', { name: '9router' })
  for (const name of ['9router', 'Library']) {
    fireEvent.click(screen.getByRole('button', { name }))
    expect(await screen.findByRole('heading', { name, level: 1 })).toBeTruthy()
    expect(screen.getByRole('button', { name }).getAttribute('aria-current')).toBe('page')
    expect(screen.queryByRole('tab', { name: 'Pi 1' })).toBeNull()
    expect(screen.getByTestId('1')).toBeTruthy()
  }
  fireEvent.click(screen.getByRole('button', { name: 'All' }))
  expect(screen.getByRole('tab', { name: 'Pi 1' })).toBeTruthy()
  expect(api.create).not.toHaveBeenCalled(); expect(api.stop).not.toHaveBeenCalled()
})
it('honors close cancellation and leaves an empty state after closing the last tab', async () => {
  const api = setup(); await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'Close Pi 1' }))
  await screen.findByRole('alertdialog', { name: 'Close Pi 1?' })
  expect(api.close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'Close Pi 1' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Close' }))
  await screen.findByText('No open sessions')
  expect(api.create).not.toHaveBeenCalled()
})
it('moves the active tab into a split, supports both orientations and keyboard resizing', async () => {
  const api = setup(3); await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 2' }))
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))
  expect(screen.getAllByRole('tablist')).toHaveLength(2)
  expect(screen.getByTestId('2').getAttribute('data-visible')).toBe('true')
  expect(api.create).not.toHaveBeenCalled(); expect(api.stop).not.toHaveBeenCalled()
  const divider = screen.getByRole('separator', { name: 'Resize terminal groups' })
  fireEvent.keyDown(divider, { key: 'ArrowRight' }); expect(divider.getAttribute('aria-valuenow')).toBe('55')
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Split down' }))
  expect(screen.getAllByRole('separator', { name: 'Resize terminal groups' }).map(separator => separator.getAttribute('aria-orientation'))).toEqual(['vertical', 'horizontal'])
  fireEvent.click(screen.getByRole('button', { name: 'Merge groups' }))
  expect(screen.getAllByRole('tablist')).toHaveLength(1)
})
it('collapses a group after its last tab closes without closing the remaining process', async () => {
  const api = setup(2); await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))
  fireEvent.click(screen.getByRole('button', { name: 'Close Pi 1' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.getAllByRole('tablist')).toHaveLength(1))
  expect(screen.getByRole('tab', { name: 'Pi 2' })).toBeTruthy()
  expect(api.close).toHaveBeenCalledWith('1'); expect(api.stop).not.toHaveBeenCalled()
})
it('explicitly creates a split partner when only one tab exists', async () => {
  const api = setup(); await screen.findByRole('tab', { name: 'Pi 1' })
  vi.mocked(api.creationFolder).mockImplementation(async id => id === '1' ? '/left pane' : '/right pane')
  fireEvent.click(screen.getByRole('button', { name: 'New session in split right' }))
  await screen.findByRole('tab', { name: 'Pi 2' })
  expect(api.create).toHaveBeenLastCalledWith('/left pane')
  await launchCli(2)
  await screen.findByRole('tab', { name: 'Pi 3' })
  expect(api.create).toHaveBeenLastCalledWith('/right pane')
  expect(screen.getAllByRole('tablist')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'New terminal in folder…' }))
  await screen.findByRole('tab', { name: 'Pi 3' })
  await waitFor(() => expect(api.create).toHaveBeenLastCalledWith('/project'))
  expect(api.creationFolder).toHaveBeenCalledTimes(2)
})
it('opens only rename and duplicate on right click and renames the selected tab', async () => {
  const api = setup(2)
  const tab = await screen.findByRole('tab', { name: 'Pi 1' })
  await flushAnimationFrames()
  const menu = await openTabMenu(tab)
  expect(tab.getAttribute('aria-selected')).toBe('true')
  expect(menu.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Rename', 'Duplicate'])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
  expect(screen.queryByRole('menu')).toBeNull()
  const input = screen.getByRole('textbox', { name: 'Rename terminal' })
  fireEvent.change(input, { target: { value: 'Backend' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  await screen.findByRole('tab', { name: 'Backend' })
  expect(api.rename).toHaveBeenCalledWith('1', 'Backend')
  expect(api.restart).not.toHaveBeenCalled()
})
it('duplicates into the source group and folder without copying or restarting its process', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'New terminal in folder…' }))
  await screen.findByRole('tab', { name: 'Pi 2' })
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))
  const menu = await openTabMenu(screen.getByRole('tab', { name: 'Pi 2' }))
  fireEvent.click(menu.getByRole('menuitem', { name: 'Duplicate' }))
  const duplicate = await screen.findByRole('tab', { name: 'Pi 3' })
  expect(api.create).toHaveBeenLastCalledWith('/project')
  expect(duplicate.closest('[role="tablist"]')).toBe(screen.getByRole('tab', { name: 'Pi 2' }).closest('[role="tablist"]'))
  expect(duplicate.getAttribute('aria-selected')).toBe('true')
  expect(screen.queryByRole('menu')).toBeNull()
  expect(api.restart).not.toHaveBeenCalled(); expect(api.stop).not.toHaveBeenCalled()
})
it('dismisses the tab menu outside and with Escape, supports keyboard navigation and ignores left click', async () => {
  setup()
  const tab = await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(tab)
  expect(screen.queryByRole('menu')).toBeNull()
  const menu = await openTabMenu(tab)
  expect(document.activeElement).toBe(menu.getByRole('menuitem', { name: 'Rename' }))
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(menu.getByRole('menuitem', { name: 'Duplicate' }))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(tab)
  fireEvent.contextMenu(tab)
  fireEvent.pointerDown(document.body)
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  fireEvent.contextMenu(tab)
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
})
it('shows a text-free spinner immediately while creating a session', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  let complete!: (session: Session) => void
  vi.mocked(api.create).mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  await launchCli(1)
  await waitFor(() => expect(screen.getByLabelText('Loading terminal', { selector: '[role="progressbar"]', exact: true }).textContent).toBe(''))
  await act(async () => complete({ id: 'new', name: 'New terminal', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }))
  await screen.findByRole('tab', { name: 'New terminal' })
  expect(screen.queryByRole('progressbar')).toBeNull()
})
it('suspends terminal autofocus while the context menu or rename editor is open', async () => {
  setup(2)
  const menu = await openTabMenu(await screen.findByRole('tab', { name: 'Pi 2' }))
  expect(screen.getByTestId('2').getAttribute('data-focused')).toBe('false')
  fireEvent.click(menu.getByRole('menuitem', { name: 'Rename' }))
  expect(screen.getByTestId('2').getAttribute('data-focused')).toBe('false')
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Rename terminal' }), { key: 'Escape' })
  expect(screen.getByTestId('2').getAttribute('data-focused')).toBe('true')
})
it('exits the menu with Tab near its source and dismisses it on resize or source removal', async () => {
  const api = setup(2)
  const tab = await screen.findByRole('tab', { name: 'Pi 2' })
  const menu = await openTabMenu(tab)
  fireEvent.keyDown(menu.getByRole('menuitem', { name: 'Rename' }), { key: 'Tab' })
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close Pi 2' }))
  fireEvent.contextMenu(tab)
  fireEvent(window, new Event('resize'))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  fireEvent.contextMenu(tab)
  act(() => vi.mocked(api.onEvent).mock.calls[0][0]({ type: 'removed', id: '2' }))
  expect(screen.queryByRole('menu')).toBeNull()
})
it('renames a tab inline on Enter without restarting its process', async () => {
  const api = setup(2)
  fireEvent.doubleClick(await screen.findByRole('tab', { name: 'Pi 1' }))
  const input = screen.getByRole('textbox', { name: 'Rename terminal' })
  expect(document.activeElement).toBe(input)
  fireEvent.change(input, { target: { value: '  Backend  ' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  await screen.findByRole('tab', { name: 'Backend' })
  expect(api.rename).toHaveBeenCalledWith('1', 'Backend')
  expect(screen.getByRole('tab', { name: 'Pi 2' })).toBeTruthy()
  expect(api.restart).not.toHaveBeenCalled()
})
it('cancels rename with Escape, ignores blanks and saves on blur', async () => {
  const api = setup()
  const edit = async (name: string) => {
    fireEvent.doubleClick(await screen.findByRole('tab', { name: 'Pi 1' }))
    const input = screen.getByRole('textbox', { name: 'Rename terminal' })
    fireEvent.change(input, { target: { value: name } })
    return input
  }
  fireEvent.keyDown(await edit('Cancelled'), { key: 'Escape' })
  expect(api.rename).not.toHaveBeenCalled()
  fireEvent.keyDown(await edit('   '), { key: 'Enter' })
  expect(api.rename).not.toHaveBeenCalled()
  const input = await edit('Frontend')
  fireEvent.keyDown(input, { key: 'ArrowLeft' })
  expect(document.activeElement).toBe(input)
  fireEvent.blur(input)
  await screen.findByRole('tab', { name: 'Frontend' })
})
it('keeps folders per session and inherits the active session folder', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  expect(screen.getByRole('button', { name: 'New session options in group 1' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'New terminal in folder…' }))
  await screen.findByRole('tab', { name: 'Pi 2' })
  expect(api.chooseFolder).toHaveBeenCalledWith('/tmp')
  expect(api.create).toHaveBeenLastCalledWith('/project')
  expect(screen.getByTitle('/project')).toBeTruthy()
  await launchCli(1)
  await screen.findByRole('tab', { name: 'Pi 3' })
  expect(api.create).toHaveBeenLastCalledWith('/project')
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 1' }))
  expect(screen.getByTitle('/tmp')).toBeTruthy()
  await launchCli(1)
  await screen.findByRole('tab', { name: 'Pi 4' })
  expect(api.create).toHaveBeenLastCalledWith('/tmp')
  expect(api.restart).not.toHaveBeenCalled(); expect(api.stop).not.toHaveBeenCalled()
})
it('does not create a session when folder selection is cancelled', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  vi.mocked(api.chooseFolder).mockResolvedValueOnce(null)
  fireEvent.click(screen.getByRole('button', { name: 'New terminal in folder…' }))
  await waitFor(() => expect(api.chooseFolder).toHaveBeenCalled())
  expect(api.create).not.toHaveBeenCalled()
  expect(screen.getByTitle('/tmp')).toBeTruthy()
})

it('creates up to four panes from the focused session and disables further splits', async () => {
  const api = setup()
  await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'New session in split right' }))
  await screen.findByRole('tab', { name: 'Pi 2' })
  fireEvent.click(screen.getByRole('button', { name: 'New session in split down' }))
  await screen.findByRole('tab', { name: 'Pi 3' })
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 1' }))
  fireEvent.click(screen.getByRole('button', { name: 'New session in split down' }))
  await screen.findByRole('tab', { name: 'Pi 4' })
  expect(screen.getAllByRole('tablist')).toHaveLength(4)
  expect(screen.getAllByRole('separator', { name: 'Resize terminal groups' })).toHaveLength(3)
  expect(screen.getByRole('button', { name: 'New session in split right' }).hasAttribute('disabled')).toBe(true)
  expect(api.create).toHaveBeenCalledTimes(3)
  expect(api.restart).not.toHaveBeenCalled(); expect(api.stop).not.toHaveBeenCalled()
})

it('zooms one of three panes and restores its focus and split geometry', async () => {
  const api = setup(3)
  await screen.findByRole('tab', { name: 'Pi 1' })
  fireEvent.click(screen.getByRole('button', { name: 'Split right' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Pi 2' }))
  fireEvent.click(screen.getByRole('button', { name: 'Split down' }))
  fireEvent.keyDown(screen.getAllByRole('separator', { name: 'Resize terminal groups' })[0], { key: 'ArrowRight' })
  const terminals = ['1', '2', '3'].map(id => screen.getByTestId(id))
  const geometry = () => terminals.map(node => node.parentElement!.style.cssText)
  const original = geometry()
  const zoom = () => fireEvent.click(screen.getByRole('button', { name: 'Zoom active pane' }))
  zoom()
  expect(screen.getAllByRole('tabpanel')).toEqual([terminals[1].parentElement])
  expect(screen.queryByRole('separator', { name: 'Resize terminal groups' })).toBeNull()
  expect(geometry()[1]).not.toBe(original[1])
  fireEvent.click(screen.getByRole('button', { name: 'Restore panes' }))
  expect(geometry()).toEqual(original)
  expect(terminals[1].dataset.focused).toBe('true')
  zoom()
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Close settings' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
  expect(geometry()).toEqual(original)
  zoom()
  fireEvent.click(screen.getByRole('button', { name: 'Close Pi 2' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.getAllByRole('tabpanel')).toHaveLength(2))
  expect(screen.getByTestId('1')).toBe(terminals[0])
  expect(screen.getByTestId('3')).toBe(terminals[2])
  expect(api.close).toHaveBeenCalledTimes(1)
  expect(api.stop).not.toHaveBeenCalled()
  expect(api.restart).not.toHaveBeenCalled()
})

it('groups live activity across Spaces and hidden split groups without restarting a session', async () => {
  const saved = new Map<string, string>([
    ['shumora.terminal-spaces', JSON.stringify({ active: 'default', spaces: [
      { id: 'default', name: 'Default', layout: {
        groups: [{ ids: ['1', '3'], active: '1' }, { ids: ['2'], active: '2' }],
        focused: 0, orientation: 'right', tree: { orientation: 'right', ratio: 50, first: 0, second: 1 }
      } },
      { id: 'other', name: 'Other', layout: {
        groups: [{ ids: ['4'], active: '4' }], focused: 0, orientation: 'right', tree: 0
      } }
    ] })]
  ])
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) })
  const api = setup(4)
  await screen.findByRole('tab', { name: 'Pi 1' })
  const pane = screen.getByTestId('2')
  fireEvent.click(screen.getByRole('button', { name: 'Zoom active pane' }))
  expect(pane.getAttribute('data-visible')).toBe('false')
  const listener = vi.mocked(api.onEvent).mock.calls[0][0]
  act(() => {
    listener({ type: 'activity', id: '2', generation: 1, activity: 'waiting' })
    listener({ type: 'activity', id: '4', generation: 1, activity: 'error' })
    listener({ type: 'activity', id: '3', generation: 1, activity: 'done' })
    listener({ type: 'activity', id: '1', generation: 0, activity: 'waiting' })
  })
  const inbox = screen.getByRole('button', { name: 'Agent Inbox' })
  expect(inbox.getAttribute('aria-description')).toBe('Sessions needing attention: 3')
  fireEvent.click(inbox)
  const page = screen.getByRole('main', { name: 'Agent Inbox' })
  expect(within(page).getAllByRole('region').map(section => section.querySelector('h2')?.textContent))
    .toEqual(['Waiting for input', 'Agent error', 'Recently completed'])
  expect(within(page).queryByRole('button', { name: /Pi 1/ })).toBeNull()
  expect(within(page).getByRole('button', { name: /Pi 4.*Other/ })).toBeTruthy()
  fireEvent.click(within(page).getByRole('button', { name: /Pi 2.*Session group 2/ }))
  expect(screen.getByTestId('2')).toBe(pane)
  expect(pane.getAttribute('data-visible')).toBe('true')
  expect(pane.getAttribute('data-focused')).toBe('true')

  fireEvent.click(inbox)
  fireEvent.click(screen.getByRole('button', { name: /Pi 4.*Other/ }))
  expect(screen.getByRole('tab', { name: 'Pi 4' }).getAttribute('aria-selected')).toBe('true')
  fireEvent.click(inbox)
  fireEvent.click(screen.getByRole('button', { name: /Pi 3.*Default/ }))
  expect(screen.getByRole('tab', { name: 'Pi 3' }).getAttribute('aria-selected')).toBe('true')
  fireEvent.click(inbox)
  expect(screen.queryByRole('region', { name: 'Recently completed' })).toBeNull()

  act(() => {
    listener({ type: 'activity', id: '2', generation: 1, activity: 'working' })
    listener({ type: 'removed', id: '4' })
  })
  expect(screen.getByRole('heading', { name: 'No agents need attention' })).toBeTruthy()
  expect(api.create).not.toHaveBeenCalled()
  expect(api.close).not.toHaveBeenCalled()
  expect(api.stop).not.toHaveBeenCalled()
  expect(api.restart).not.toHaveBeenCalled()
  expect(api.input).not.toHaveBeenCalled()
})
