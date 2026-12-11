import { useLanguage } from './Language'
import { useReleaseNotes } from './ReleaseNotes'
import { lazy, Suspense, useEffect, useEffectEvent, useReducer, useRef, useState, type CSSProperties } from 'react'
import { Button, Dialog, Menu, Portal, Stack, Text } from '@chakra-ui/react'
import { ArrowLeftRight, Columns2, Combine, FolderOpen, Maximize2, Minimize2, Plus, Rows2, X } from 'lucide-react'
import type { AgentActivity, Session, WorkspaceRecoveryChoice } from '../../shared/types'
import type { LauncherProfile } from '../../shared/launcher-profiles'
import { TERMINAL_AGENTS, TERMINAL_AGENT_LABELS, type LaunchHarness, type TerminalAgentState } from '../../shared/terminal-agent'
import { TerminalPane } from './TerminalPane'
import { WindowControls } from './WindowControls'
import { GitReviewButton } from './GitReview'
import { Sidebar, type Page } from './Sidebar'
import { TerminalSearch } from './TerminalSearch'
import { AgentInbox, buildAgentInbox } from './AgentInbox'
import { PageBoundary } from './PageBoundary'
import { DataSkeleton } from './DataSkeleton'
import { Settings } from './Settings'
import { SkillSuggestion } from './SkillSuggestion'
import { UpdateNotification } from './UpdateNotification'
const Library = lazy(() => import('./Library').then(module => ({ default: module.Library })))
import { GitAskPassModal } from './GitAskPassModal'
const RouterDashboard = lazy(() => import('./RouterDashboard').then(module => ({ default: module.RouterDashboard })))
import type { RouterPlugin } from '../../shared/plugins'
import { initialLayout, layoutRects, type Layout, type LayoutAction } from './layout'
import { initialSpaces, readLegacyWorkspace, spacesKey, spacesReducer } from './terminal-spaces'
import { SpaceSidebar } from './SpaceSidebar'
import { HarnessIcon } from './HarnessIcon'
import { LayoutPresets } from './LayoutPresets'
import { getWorkspaceShortcut, loadWorkspaceShortcuts, saveWorkspaceShortcuts, workspaceActions, workspaceShortcutTarget, type WorkspaceShortcuts } from './workspace-shortcuts'
import { LauncherProfilesDialog } from './LauncherProfilesDialog'
import { agentNotificationsEnabled, notifyWaitingTransition, viewingAgent } from './agent-notification-policy'

export default function App({ tauriPreview = false }: { tauriPreview?: boolean } = {}) {
  const { language, t } = useLanguage()
  const { workspaceReady } = useReleaseNotes()
  const [sessions, setSessions] = useState<Session[]>([])
  const [unread, setUnread] = useState<string[]>([])
  useEffect(() => {
    void window.workspace?.setNotificationsEnabled?.(agentNotificationsEnabled()).catch(() => {})
  }, [])
  const [page, setPage] = useState<Page>('workspace')
  const [shortcuts, setShortcuts] = useState(loadWorkspaceShortcuts)
  function changeShortcuts(bindings: WorkspaceShortcuts) {
    saveWorkspaceShortcuts(bindings)
    setShortcuts(bindings)
  }
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsReturnFocus = useRef<HTMLElement | null>(null)
  function openSettings() {
    if (!settingsOpen) settingsReturnFocus.current = document.activeElement as HTMLElement | null
    setSettingsOpen(true)
  }
  const [updatesRequest, setUpdatesRequest] = useState(0)
  const [findSkills, setFindSkills] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [routerInstalled, setRouterInstalled] = useState(false)
  function pluginStatus(plugin: RouterPlugin) {
    if (plugin.error?.startsWith('Cannot verify local')) return
    setRouterInstalled(plugin.installed)
    if (!plugin.installed) setPage(current => current === '9router' ? 'workspace' : current)
  }
  useEffect(() => {
    let alive = true
    const check = () => { void window.plugins?.status().then(plugin => { if (alive) pluginStatus(plugin) }).catch(() => {}) }
    check(); window.addEventListener('focus', check)
    return () => { alive = false; window.removeEventListener('focus', check) }
  }, [])
  const [spaceState, dispatchSpace] = useReducer(spacesReducer, initialSpaces)
  const activeSpace = spaceState.spaces.find(space => space.id === spaceState.active)
  const layout = activeSpace?.layout ?? initialLayout
  const inbox = buildAgentInbox(spaceState.spaces, sessions, unread)
  const inboxCount = inbox.waiting.length + inbox.error.length + inbox.done.length
  const spaceSessionCount = layout.groups.reduce((count, group) => count + group.ids.length, 0)
  const dispatch = (action: LayoutAction) => dispatchSpace({ type: 'layout', action })
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false)
  const [recovery, setRecovery] = useState<{ savedAt: number | null } | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [recoveryError, setRecoveryError] = useState('')
  const chooseRecovery = useRef<(choice: WorkspaceRecoveryChoice) => void>(() => {})
  const layoutSave = useRef(Promise.resolve())
  const sessionMetadata = JSON.stringify(sessions.map(({ id, name, cwd }) => [id, name, cwd]))
  useEffect(() => {
    if (!workspaceLoaded) return
    const save = window.workspace.saveWorkspaceLayout
    if (!save) {
      try { window.localStorage.setItem(spacesKey, JSON.stringify(spaceState)) } catch { /* Storage may be unavailable. */ }
      return
    }
    let cancelled = false
    // Keep native layout writes in render order and skip updates superseded while waiting.
    layoutSave.current = layoutSave.current.then(async () => {
      if (!cancelled) await save(spaceState)
    }).catch(error => { if (!cancelled) setError(String(error)) })
    return () => { cancelled = true }
  }, [spaceState, workspaceLoaded, sessionMetadata])
  const [zoomAnchor, setZoomAnchor] = useState<string | null>(null)
  const zoomed = page === 'workspace' && !settingsOpen && layout.groups.length > 1 && zoomAnchor !== null
    && layout.groups[layout.focused].ids.includes(zoomAnchor)
  useEffect(() => {
    if (!zoomed) setZoomAnchor(null)
  }, [zoomed])
  const visibleState = useRef({ page, layout, zoomed, settingsOpen, language })
  visibleState.current = { page, layout, zoomed, settingsOpen, language }
  useEffect(() => {
    if (page === 'workspace') setUnread(ids => ids.filter(id => !layout.groups.some((group, index) => group.active === id && (!zoomed || index === layout.focused))))
  }, [page, layout, zoomed])
  const [folder, setFolder] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [creatingGroup, setCreatingGroup] = useState<number | null>(null)
  const [closing, setClosing] = useState<string[]>([])
  const [closeTarget, setCloseTarget] = useState<Session | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [tabMenu, setTabMenu] = useState<{ id: string; group: number; x: number; y: number } | null>(null)
  const [launcherGroup, setLauncherGroup] = useState<number | null>(null)
  const [launcherPinned, setLauncherPinned] = useState(false)
  const [launcherStatus, setLauncherStatus] = useState<TerminalAgentState | null>(null)
  const launcherProfiles = window.launcherProfiles
  const [profiles, setProfiles] = useState<LauncherProfile[]>([])
  const [manageProfiles, setManageProfiles] = useState(false)
  const profileManagerLauncher = useRef<{ group: number; pinned: boolean } | null>(null)
  useEffect(() => {
    if (launcherGroup === null || !launcherProfiles) return
    let active = true
    void launcherProfiles.list().then(items => {
      if (active) setProfiles(items)
    }).catch(error => {
      if (active) setError(String(error))
    })
    return () => { active = false }
  }, [launcherGroup, launcherPinned, launcherProfiles])
  useEffect(() => {
    if (launcherGroup === null && launcherStatus !== null) return
    let alive = true
    void window.terminalAgent
      ?.status()
      .then(status => {
        if (alive) setLauncherStatus(status)
      })
      .catch(e => {
        if (alive) setError(String(e))
      })
    return () => {
      alive = false
    }
  }, [launcherGroup])
  useEffect(() => {
    setLauncherGroup(null)
  }, [page, layout.tree, spaceState.active])
  const tabMenuElement = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!tabMenu) return
    const menu = tabMenuElement.current!
    const rect = menu.getBoundingClientRect()
    menu.style.left = `${Math.max(8, Math.min(tabMenu.x, window.innerWidth - rect.width - 8))}px`
    menu.style.top = `${Math.max(8, Math.min(tabMenu.y, window.innerHeight - rect.height - 8))}px`
    menu.querySelector<HTMLButtonElement>('button')?.focus()
    function dismiss(event: Event) {
      const target = event.target as HTMLElement
      if (!menu.contains(target) && !target.closest('[role="tab"]')) setTabMenu(null)
    }
    const dismissOnBlur = () => setTabMenu(null)
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('click', dismiss)
    window.addEventListener('blur', dismissOnBlur)
    window.addEventListener('resize', dismissOnBlur)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('click', dismiss)
      window.removeEventListener('blur', dismissOnBlur)
      window.removeEventListener('resize', dismissOnBlur)
    }
  }, [tabMenu])
  useEffect(() => { setTabMenu(null) }, [page, layout.tree, spaceState.active])
  useEffect(() => {
    if (tabMenu && !sessions.some(session => session.id === tabMenu.id)) setTabMenu(null)
  }, [sessions, tabMenu])
  const renameDone = useRef(false)
  function finishRename(save: boolean, focusTab = false) {
    if (!renaming || renameDone.current) return
    renameDone.current = true
    const { id, name } = renaming
    setRenaming(null)
    if (focusTab) requestAnimationFrame(() => document.getElementById(`tab-${id}`)?.focus())
    if (!save || !name.trim()) return
    void window.workspace.rename(id, name.trim()).then(session => {
      setSessions(list => list.map(s => s.id === id ? { ...s, name: session.name } : s))
    }).catch(e => setError(String(e)))
  }
  const cancelClose = useRef<HTMLButtonElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const slide = useRef<{ id: string; group: number; startX: number; pointer: number; moved: boolean; element: HTMLDivElement } | null>(null)
  const [sliding, setSliding] = useState<{ id: string; offset: number } | null>(null)
  function slideTab(event: React.PointerEvent<HTMLDivElement>) {
    const current = slide.current
    if (!current || current.pointer !== event.pointerId) return
    const delta = event.clientX - current.startX
    if (!current.moved && Math.abs(delta) < 6) return
    if (!current.moved) {
      current.moved = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const list = event.currentTarget.parentElement!
    const rect = event.currentTarget.getBoundingClientRect()
    const bounds = list.getBoundingClientRect()
    setSliding({ id: current.id, offset: Math.max(bounds.left - (rect.left - (sliding?.offset || 0)), Math.min(delta, bounds.right - (rect.right - (sliding?.offset || 0)))) })
    const ids = layout.groups[current.group].ids
    const tabs = Array.from(list.querySelectorAll<HTMLElement>('.session-tab'))
    const target = tabs.find(tab => {
      if (tab.dataset.sessionId === current.id) return false
      const box = tab.getBoundingClientRect()
      return event.clientX >= box.left && event.clientX <= box.right
    })
    if (!target) return
    const box = target.getBoundingClientRect()
    const targetId = target.dataset.sessionId!
    const sourceIndex = ids.indexOf(current.id), targetIndex = ids.indexOf(targetId)
    if (targetIndex > sourceIndex && event.clientX > box.left + box.width / 2) {
      dispatch({ type: 'drop', id: current.id, group: current.group, before: ids[targetIndex + 1] })
    } else if (targetIndex < sourceIndex && event.clientX < box.left + box.width / 2) {
      dispatch({ type: 'drop', id: current.id, group: current.group, before: targetId })
    } else return
    current.startX = event.clientX
    setSliding({ id: current.id, offset: 0 })
  }
  function endSlide() {
    const current = slide.current
    slide.current = null; setSliding(null)
    if (current?.moved && current.element.hasPointerCapture?.(current.pointer)) current.element.releasePointerCapture(current.pointer)
  }
  useEffect(() => {
    window.addEventListener('blur', endSlide)
    return () => { window.removeEventListener('blur', endSlide) }
  }, [])
  useEffect(() => { endSlide() }, [page, spaceState.active])
  const split = layout.groups.length > 1
  useEffect(() => {
    let disposed = false
    let loaded = false
    const pending: import('../../shared/types').SessionEvent[] = []
    const generations = new Map<string, number>()
    const activities = new Map<string, AgentActivity | null | undefined>()
    function apply(event: import('../../shared/types').SessionEvent) {
      if (event.type === 'data') return
      if (event.type === 'activity') {
        if (generations.get(event.id) !== event.generation) return
        setSessions(list => list.map(session => session.id === event.id && session.generation === event.generation ? { ...session, activity: event.activity ?? undefined } : session))
        const view = visibleState.current
        const previous = activities.get(event.id)
        activities.set(event.id, event.activity)
        if (notifyWaitingTransition(previous, event.activity, agentNotificationsEnabled(),
          viewingAgent(event.id, view, document.visibilityState === 'visible' && document.hasFocus()))) {
          // No session name, working directory, or terminal bytes cross the notification boundary.
          void window.workspace.notifyAgentWaiting?.(event.id, event.generation, view.language).catch(() => {})
        }
        if ((event.activity === 'done' || event.activity === 'error') && (view.page !== 'workspace' || !view.layout.groups.some((group, index) => group.active === event.id && (!view.zoomed || index === view.layout.focused)))) {
          setUnread(ids => ids.includes(event.id) ? ids : [...ids, event.id])
        }
        return
      }
      if (event.type === 'removed') {
        generations.delete(event.id)
        setUnread(ids => ids.filter(id => id !== event.id))
      }
      else {
        if ((generations.get(event.session.id) ?? 0) > event.session.generation) return
        if (generations.get(event.session.id) !== event.session.generation) {
          setUnread(ids => ids.filter(id => id !== event.session.id))
        }
        generations.set(event.session.id, event.session.generation)
        activities.set(event.session.id, event.session.activity)
      }
      if (event.type === 'opened') {
        setSessions(list => list.some(s => s.id === event.session.id) ? list : [...list, event.session])
        dispatch({ type: 'add', id: event.session.id, group: 0 })
        dispatchSpace({ type: 'locate', id: event.session.id })
        setPage('workspace')
        return
      }
      if (event.type === 'removed') {
        activities.delete(event.id)
        setSessions(list => list.filter(s => s.id !== event.id)); dispatch({ type: 'remove', id: event.id })
      } else setSessions(list => list.some(s => s.id === event.session.id) ? list.map(s => s.id === event.session.id ? event.session : s) : [...list, event.session])
    }
    const unsubscribe = window.workspace.onEvent(event => { if (!loaded) pending.push(event); else apply(event) })
    const unsubscribeNotification = window.workspace.onAgentNotificationFocus?.(({ id, generation }) => {
      if (generations.get(id) !== generation) return
      setSettingsOpen(false)
      setZoomAnchor(null)
      setPage('workspace')
      dispatchSpace({ type: 'locate', id })
    })
    function finish(list: Session[], cwd: string, legacy: unknown, saved: unknown) {
      for (const session of list) {
        generations.set(session.id, session.generation)
        activities.set(session.id, session.activity)
      }
      setSessions(list); setFolder(cwd)
      dispatchSpace({ type: 'restore', ids: list.map(s => s.id), legacy, saved })
      loaded = true; pending.forEach(apply); pending.length = 0
      setRecovery(null); setWorkspaceLoaded(true)
      workspaceReady()
    }
    const openWorkspace = window.workspace.openWorkspace
    let opening = false
    async function open(choice?: WorkspaceRecoveryChoice) {
      if (opening) return
      opening = true
      try {
        let legacy: ReturnType<typeof readLegacyWorkspace> = { invalid: false }
        try { legacy = readLegacyWorkspace(window.localStorage) } catch { /* Storage may be unavailable. */ }
        if (openWorkspace) {
          const [result, cwd] = await Promise.all([openWorkspace(legacy.invalid, choice), window.workspace.folder()])
          if (disposed) return
          if (result.status === 'recovery') setRecovery({ savedAt: result.savedAt })
          else finish(result.sessions, cwd, result.useLegacy ? legacy.legacy : undefined, result.useLegacy ? legacy.saved : result.layout)
        } else {
          const [list, cwd] = await Promise.all([window.workspace.list(), window.workspace.folder()])
          if (!disposed) finish(list, cwd, legacy.legacy, legacy.saved)
        }
      } catch (error) {
        if (!disposed) {
          if (choice) setRecoveryError(String(error))
          else setError(String(error))
        }
      } finally {
        opening = false
        if (choice && !disposed) setRecovering(false)
      }
    }
    chooseRecovery.current = choice => {
      if (opening) return
      setRecoveryError('')
      setRecovering(true)
      void open(choice)
    }
    void open()
    return () => { disposed = true; unsubscribe(); unsubscribeNotification?.() }
  }, [])
  function selectTerminal(id: string) {
    setPage('workspace')
    dispatchSpace({ type: 'locate', id })
  }
  function groupActiveSession(group: number) {
    return sessions.find(s => s.id === layout.groups[group]?.active)
  }
  function groupFolder(group: number) {
    return activeSpace?.rootFolder || groupActiveSession(group)?.cwd || folder
  }
  function requestSession(group = layout.focused, orientation?: Layout['orientation'], chooseFolder = false) {
    void createSession({ group, orientation, chooseFolder })
  }
  interface CreateSessionOptions {
    group?: number
    orientation?: Layout['orientation']
    chooseFolder?: boolean
    duplicate?: boolean
    selectedFolder?: string
    reportToModal?: boolean
    agent?: LaunchHarness
    profileId?: string
  }
  async function createSession({
    group = layout.focused,
    orientation,
    chooseFolder = false,
    duplicate = false,
    selectedFolder,
    reportToModal = false,
    agent,
    profileId
  }: CreateSessionOptions = {}) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const source = groupActiveSession(group)
      let cwd: string | null = selectedFolder ?? activeSpace?.rootFolder ?? folder
      if (selectedFolder === undefined) {
        if (chooseFolder) cwd = await window.workspace.chooseFolder(groupFolder(group))
        else if (source && (duplicate || !activeSpace?.rootFolder)) cwd = await window.workspace.creationFolder(source.id)
      }
      if (cwd === null) return
      setCreatingGroup(group)
      const launch = profileId !== undefined
        ? launcherProfiles?.launch(profileId, cwd || undefined)
        : agent === undefined ? await window.workspace.create(cwd) : await window.workspace.create(cwd, agent)
      if (!launch) throw new Error('Launcher profiles are unavailable.')
      const session = await launch
      setSessions(list => (list.some(s => s.id === session.id) ? list.map(s => (s.id === session.id ? session : s)) : [...list, session]))
      if (session.status === 'error') setError(session.error || 'Could not start the terminal session')
      if (orientation) {
        dispatchSpace({ type: 'layout', spaceId: activeSpace?.id, action: { type: 'split', orientation, group, newId: session.id } })
      } else {
        dispatchSpace({ type: 'layout', spaceId: activeSpace?.id, action: { type: 'add', id: session.id, group } })
      }
    } catch (e) {
      if (reportToModal) throw e
      setError(String(e))
    } finally {
      setBusy(false)
      setCreatingGroup(null)
    }
  }
  async function close(id: string) {
    if (closing.includes(id)) return
    setClosing(ids => [...ids, id])
    try {
      if (await window.workspace.close(id)) {
        setSessions(list => list.filter(s => s.id !== id)); dispatch({ type: 'remove', id })
        setCloseTarget(null)
      }
    } catch (e) { setError(String(e)) } finally { setClosing(ids => ids.filter(i => i !== id)) }
  }
  async function closeSpace(id: string) {
    const space = spaceState.spaces.find(item => item.id === id)
    if (!space) return
    for (const terminal of space.layout.groups.flatMap(group => group.ids)) await close(terminal)
    dispatchSpace({ type: 'close-space', id })
  }
  function doSplit(orientation: Layout['orientation']) {
    if (layout.groups.length >= 4) return
    if (layout.groups[layout.focused].ids.length === 1) { requestSession(layout.focused, orientation); return }
    dispatch({ type: 'split', orientation })
  }
  const onWorkspaceShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (page !== 'workspace' || settingsOpen || !workspaceLoaded || !activeSpace || tabMenu || launcherGroup !== null || renaming || event.defaultPrevented) return
    const shortcut = getWorkspaceShortcut(event)
    const action = shortcut && workspaceActions.find(candidate => shortcuts[candidate] === shortcut)
    if (!action || !workspaceShortcutTarget(event)) return

    // Capture before Ghostty can forward the key to the PTY.
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    const group = layout.focused
    switch (action) {
      case 'nextTab':
      case 'previousTab': {
        const { ids, active } = layout.groups[group]
        if (ids.length < 2) return
        const offset = action === 'nextTab' ? 1 : -1
        const id = ids[(ids.indexOf(active) + offset + ids.length) % ids.length]
        dispatch({ type: 'select', group, id })
        break
      }
      case 'nextPane':
      case 'previousPane': {
        const count = layout.groups.length
        if (count < 2) return
        const offset = action === 'nextPane' ? 1 : -1
        dispatch({ type: 'focus', group: (group + offset + count) % count })
        break
      }
      case 'newTab':
        if (!busy) requestSession()
        break
      case 'splitRight':
      case 'splitDown':
        if (!busy) doSplit(action === 'splitRight' ? 'right' : 'down')
        break
    }
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onWorkspaceShortcut(event)
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
  const { panes, separators } = layoutRects(zoomed ? layout.focused : layout.tree)
  function position(index: number, row: number): CSSProperties {
    const rect = panes[index] || panes[layout.focused]
    const leftGap = rect.left > 0 ? 3 : 0, topGap = rect.top > 0 ? 3 : 0
    const horizontalGap = leftGap + (rect.left + rect.width < 99.99 ? 3 : 0)
    const verticalGap = topGap + (rect.top + rect.height < 99.99 ? 3 : 0)
    const chromeGap = row === 1 && rect.top === 0 && rect.left + rect.width >= 99.99 ? (window.shumoraWindow ? 160 : 46) : 0
    return { position: 'absolute', left: `calc(${rect.left}% + ${leftGap}px)`, width: `calc(${rect.width}% - ${horizontalGap + chromeGap}px)`, top: `calc(${rect.top}% + ${topGap + (row === 2 ? 42 : 0)}px)`, height: row === 1 ? 42 : `calc(${rect.height}% - ${verticalGap + 42}px)` }
  }
  function resize(separator: typeof separators[number], clientX: number, clientY: number) {
    const rect = area.current?.getBoundingClientRect()
    if (!rect) return
    const bounds = separator.bounds, right = separator.orientation === 'right'
    const point = right ? (clientX - rect.left) / rect.width * 100 : (clientY - rect.top) / rect.height * 100
    const value = (point - (right ? bounds.left : bounds.top)) / (right ? bounds.width : bounds.height) * 100
    dispatch({ type: 'resize', path: separator.path, ratio: Math.round(value) })
  }
  const needsPartner = layout.groups[layout.focused].ids.length === 1
  const focusedSession = sessions.find(s => s.id === layout.groups[layout.focused]?.active)
  const windowControls = window.shumoraWindow
  function launcher(index: number, pinned = false) {
    return (
      <div className={`session-launcher${pinned ? ' pinned-launcher' : ''}`}>
        <Menu.Root
          open={launcherGroup === index && launcherPinned === pinned}
          onOpenChange={({ open }) => {
            if (open) {
              setTabMenu(null)
              setLauncherPinned(pinned)
              setLauncherGroup(index)
            } else {
              setLauncherGroup(current => (current === index && launcherPinned === pinned ? null : current))
            }
          }}
          positioning={{ placement: 'bottom-end' }}
          onExitComplete={() => {
            const pending = profileManagerLauncher.current
            if (pending?.group === index && pending.pinned === pinned) {
              profileManagerLauncher.current = null
              setManageProfiles(true)
            }
          }}
          onSelect={({ value }) => {
            if (value === 'manage-profiles') profileManagerLauncher.current = { group: index, pinned }
            else if (value.startsWith('profile:')) void createSession({ group: index, profileId: value.slice('profile:'.length) })
            else void createSession({ group: index, agent: value === 'shell' ? undefined : value as LaunchHarness })
          }}
        >
          <Menu.Trigger asChild>
            <button type="button" className="layout-icon-button" disabled={busy} aria-label={pinned && split ? t("New session options in focused pane") : t("New session options in group {number}", { number: index + 1 })}>
              <Plus size={17} aria-hidden="true" />
            </button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content className="launcher-menu">
                <Menu.Item value="shell" disabled={busy}><HarnessIcon agent="shell" /><span>CLI</span></Menu.Item>
                <Menu.ItemGroup>
                  <Menu.ItemGroupLabel>{t('Start an agent')}</Menu.ItemGroupLabel>
                  {(launcherStatus?.launchers ?? TERMINAL_AGENTS).map(agent => (
                    <Menu.Item key={agent} value={agent} disabled={busy || (!launcherStatus?.launchers && !launcherStatus?.installed[agent as keyof TerminalAgentState['installed']])}>
                      <HarnessIcon agent={agent} /><span>{TERMINAL_AGENT_LABELS[agent]}</span>
                    </Menu.Item>
                  ))}
                </Menu.ItemGroup>
                {launcherProfiles && <>
                  <Menu.Separator />
                  {profiles.map(profile => <Menu.Item key={profile.id} value={`profile:${profile.id}`} disabled={busy || !!profile.unavailableReason}>
                    <HarnessIcon agent="custom" />
                    <Stack gap="0" maxW="280px" overflowWrap="anywhere">
                      <Text>{profile.name}</Text>
                      <Text fontSize="xs">{profile.unavailableReason ?? profile.executable}</Text>
                    </Stack>
                  </Menu.Item>)}
                  <Menu.Item value="manage-profiles">{t('Manage launcher profiles…')}</Menu.Item>
                </>}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      </div>
    )
  }
  return <div className={`workspace flex h-dvh overflow-hidden${windowControls ? ' custom-window-chrome' : ''}${page === 'workspace' ? ' terminal-window' : ''}`}>
    {windowControls && <WindowControls controls={windowControls} />}
    {page === 'workspace' && activeSpace && launcher(layout.focused, true)}
    <Sidebar routerInstalled={routerInstalled} page={page} inboxCount={inboxCount}
      onPage={value => { if (value === 'settings') { openSettings(); return } setFindSkills(false); setPage(value) }}
      collapsed={sidebarCollapsed} onCollapsedChange={setSidebarCollapsed} search={<TerminalSearch sessions={sessions} onSelect={selectTerminal} />}
      agents={<SpaceSidebar spaces={spaceState.spaces} active={spaceState.active} sessions={sessions} collapsed={sidebarCollapsed}
        defaultFolder={folder} onCreate={(name, rootFolder) => dispatchSpace({ type: 'create-space', id: crypto.randomUUID(), name, rootFolder })}
        onEdit={(id, name, rootFolder) => dispatchSpace({ type: 'edit-space', id, name, rootFolder })} onClose={closeSpace}
        onSpace={id => dispatchSpace({ type: 'select-space', id })} onTerminal={selectTerminal} />} />
    <main className="flex min-w-0 flex-1 flex-col" style={{ display: page === 'workspace' ? 'flex' : 'none' }}>
      <div className="tab-workspace" ref={area}>
        <div className="terminal-titlebar-background" onMouseDown={event => { if (event.button === 0) void windowControls?.startDragging?.().catch(error => setError(String(error))) }} />
        {creatingGroup !== null && <div className="terminal-create-loading" style={position(creatingGroup, 1)}><span className="terminal-loading-spinner" role="progressbar" aria-label={t('Loading terminal')} /></div>}
        {activeSpace && layout.groups.map((group, index) => panes[index] && <div key={`group-${index}`} className={`tab-group-bar ${layout.focused === index ? 'active-group' : ''}`} style={position(index, 1)} onMouseDown={event => { if (panes[index]?.top === 0 && event.button === 0 && event.target === event.currentTarget) void windowControls?.startDragging?.().catch(error => setError(String(error))) }} onPointerDown={() => dispatch({ type: 'focus', group: index })}>
          <div className="session-tablist" role="tablist" aria-label={t("Session group {number}", { number: index + 1 })} onKeyDown={event => {
            if ((event.target as HTMLElement).tagName === 'INPUT') return
            const current = group.ids.indexOf(group.active)
            const next = event.key === 'ArrowRight' ? (current + 1) % group.ids.length : event.key === 'ArrowLeft' ? (current - 1 + group.ids.length) % group.ids.length : event.key === 'Home' ? 0 : event.key === 'End' ? group.ids.length - 1 : -1
            if (next < 0) return
            event.preventDefault(); dispatch({ type: 'select', group: index, id: group.ids[next] })
            document.getElementById(`tab-${group.ids[next]}`)?.focus()
          }}>
            {group.ids.map(id => { const s = sessions.find(s => s.id === id); if (!s) return null
              return <div className={`session-tab ${group.active === id ? 'selected' : ''} ${sliding?.id === id ? 'sliding' : ''}`} key={id} data-session-id={id} style={sliding?.id === id ? { transform: `translateX(${sliding.offset}px)` } : undefined} onDragStart={event => event.preventDefault()} onPointerDown={event => {
                if (event.button !== 0 || (event.target as HTMLElement).closest('.close-tab, input')) return
                setTabMenu(null)
                slide.current = { id, group: index, startX: event.clientX, pointer: event.pointerId, moved: false, element: event.currentTarget }
              }} onPointerMove={slideTab} onPointerUp={event => { if (slide.current?.pointer === event.pointerId) { dispatch({ type: 'select', group: index, id }); endSlide() } }} onPointerCancel={endSlide} onLostPointerCapture={endSlide}>
                {renaming?.id === id ? <input className="tab-rename-input" aria-label={t("Rename terminal")} value={renaming.name} maxLength={120} autoFocus
                  onFocus={event => event.currentTarget.select()}
                  onChange={event => setRenaming({ id, name: event.target.value })}
                  onBlur={() => finishRename(true)}
                  onKeyDown={event => {
                    event.stopPropagation()
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Enter' || event.key === 'Escape') {
                      event.preventDefault(); finishRename(event.key === 'Enter', true)
                    }
                  }} /> : <button role="tab" id={`tab-${id}`} aria-selected={group.active === id} aria-controls={`panel-${id}`} aria-label={s.name} title={s.name} tabIndex={group.active === id ? 0 : -1} aria-haspopup="menu" aria-expanded={tabMenu?.id === id} onClick={() => {
                  setTabMenu(null); dispatch({ type: 'select', group: index, id })
                }} onContextMenu={event => {
                  event.preventDefault()
                  endSlide(); dispatch({ type: 'select', group: index, id })
                  setTabMenu({ id, group: index, x: event.clientX, y: event.clientY })
                }} onDoubleClick={() => {
                  setTabMenu(null); endSlide(); dispatch({ type: 'select', group: index, id }); renameDone.current = false; setRenaming({ id, name: s.name })
                }}><span className={`status-dot ${s.status}`} aria-hidden="true" /><HarnessIcon agent={s.agent} /><span className="session-tab-name">{s.name}</span>{s.status === 'running' && s.activity && <span className={`agent-tab-status agent-${s.activity}`}>{t(({ working: 'Working', waiting: 'Waiting for input', done: 'Done', error: 'Agent error', disconnected: 'Status unavailable' })[s.activity])}</span>}{unread.includes(id) && <span className="agent-unread" aria-label={t('Unread agent update')}>●</span>}</button>}
                <button className="close-tab" aria-label={t("Close {name}", { name: s.name })} title={t("Close {name}", { name: s.name })} disabled={closing.includes(id)} onClick={() => { if (s.status === 'running') setCloseTarget(s); else void close(id) }}><X size={14} aria-hidden="true" /></button>
              </div>
            })}
          </div>
          {split && launcher(index)}
          {split && <Button size="xs" variant="ghost" flexShrink="0" aria-label={t("Move active tab from group {number} to other group", { number: index + 1 })} title={t("Move active tab to other group")} disabled={busy} onClick={() => dispatch({ type: 'move', group: index })}><ArrowLeftRight size={14} aria-hidden="true" /></Button>}
        </div>)}
        {sessions.map(session => {
          const index = layout.groups.findIndex(g => g.ids.includes(session.id))
          const visible = !!panes[index] && layout.groups[index].active === session.id
          return <div key={session.id} id={`panel-${session.id}`} role="tabpanel" aria-labelledby={`tab-${session.id}`} className="session-panel" style={{ ...position(Math.max(0, index), 2), display: visible ? 'flex' : 'none' }}>
            <TerminalPane zoomed={visible && zoomed} session={session} visible={visible && page === 'workspace'} focused={visible && page === 'workspace' && layout.focused === index} autoFocusBlocked={settingsOpen || tabMenu !== null || launcherGroup !== null || renaming !== null || manageProfiles} onFocus={() => dispatch({ type: 'focus', group: index })} />
          </div>
        })}
        {separators.map(separator => <div key={separator.path} className={`group-separator separator-${separator.orientation}`} role="separator" tabIndex={0} aria-label={t("Resize terminal groups")} aria-orientation={separator.orientation === 'right' ? "vertical" : "horizontal"} aria-valuemin={25} aria-valuemax={75} aria-valuenow={separator.ratio} style={{ position: 'absolute', left: separator.orientation === 'right' ? `calc(${separator.left}% - 3px)` : `${separator.left}%`, top: separator.orientation === 'down' ? `calc(${separator.top}% - 3px)` : `${separator.top}%`, width: separator.orientation === 'right' ? 6 : `${separator.width}%`, height: separator.orientation === 'down' ? 6 : `${separator.height}%` }}
          onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId) }}
          onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(separator, event.clientX, event.clientY) }}
          onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId) }}
          onDoubleClick={() => dispatch({ type: 'resize', path: separator.path, ratio: 50 })}
          onKeyDown={event => {
            const less = separator.orientation === 'right' ? 'ArrowLeft' : 'ArrowUp'
            const more = separator.orientation === 'right' ? 'ArrowRight' : 'ArrowDown'
            if (![less, more, 'Home', 'End'].includes(event.key)) return
            event.preventDefault(); dispatch({ type: 'resize', path: separator.path, ratio: event.key === 'Home' ? 25 : event.key === 'End' ? 75 : separator.ratio + (event.key === more ? 5 : -5) })
          }} />)}
        {!spaceSessionCount && <div className="empty-state" style={position(0, 2)}><div><h2>{t(activeSpace ? 'No open sessions' : 'No spaces yet')}</h2><p>{t(activeSpace ? 'Use + to add a terminal to this Space.' : 'Create a Space to get started.')}</p></div></div>}
      </div>
      {error && <div className="global-error" role="alert">{t(error)}<Button size="xs" variant="ghost" colorPalette="red" onClick={() => setError('')}>{t("Dismiss")}</Button></div>}
      <footer className="statusbar terminal-statusbar">
        <span>{sessions.filter(s => s.status === 'running').length} {t("processes running")}</span>
        {activeSpace && <div className="terminal-secondary-actions">
          <button type="button" className="layout-icon-button" title={groupFolder(layout.focused)} aria-label={t("New terminal in folder…")} disabled={busy} onClick={() => requestSession(layout.focused, undefined, true)}><FolderOpen size={16} aria-hidden="true" /></button>
          {focusedSession && <GitReviewButton onOpenWorktree={selectedFolder => createSession({ selectedFolder, reportToModal: true })} key={focusedSession.id} sessionId={focusedSession.id} sessionName={focusedSession.name} sessions={sessions} visible={page === 'workspace'} />}
          <div className="layout-switch" role="group" aria-label={t("Terminal layout")}>
          {split && <button type="button" className="layout-icon-button" title={t(zoomed ? 'Restore panes' : 'Zoom active pane')} aria-label={t(zoomed ? 'Restore panes' : 'Zoom active pane')} onClick={() => setZoomAnchor(zoomed ? null : layout.groups[layout.focused].active)}>
            {zoomed ? <Minimize2 size={17} aria-hidden="true" /> : <Maximize2 size={17} aria-hidden="true" />}
          </button>}
          <button type="button" className="layout-icon-button" disabled={busy || !spaceSessionCount || layout.groups.length >= 4} aria-label={needsPartner ? t("New session in split right") : t("Split right")} title={needsPartner ? t("New session in split right") : t("Split right")} onClick={() => doSplit('right')}>
            <Columns2 size={17} aria-hidden="true" />
          </button>
          <button type="button" className="layout-icon-button" disabled={busy || !spaceSessionCount || layout.groups.length >= 4} aria-label={needsPartner ? t("New session in split down") : t("Split down")} title={needsPartner ? t("New session in split down") : t("Split down")} onClick={() => doSplit('down')}>
            <Rows2 size={17} aria-hidden="true" />
          </button>
          {split && <><span className="layout-switch-divider" aria-hidden="true" /><button type="button" className="layout-icon-button" aria-label={t("Merge groups")} title={t("Merge groups")} onClick={() => dispatch({ type: 'merge' })}>
            <Combine size={17} aria-hidden="true" />
          </button></>}
          <span className="layout-switch-divider" aria-hidden="true" />
          <LayoutPresets tree={layout.tree} hasTabs={spaceSessionCount > 0} busy={busy} onApply={tree => {
            setZoomAnchor(null)
            dispatch({ type: 'apply-preset', tree })
          }} />
        </div>
        </div>}
      </footer>
    </main>
    {page === 'inbox' && <AgentInbox entries={inbox} select={id => { setZoomAnchor(null); selectTerminal(id) }} />}
    <UpdateNotification onView={() => { setUpdatesRequest(value => value + 1); openSettings() }} />
    <Dialog.Root open={settingsOpen} onOpenChange={({ open }) => setSettingsOpen(open)} placement="center" lazyMount unmountOnExit
      finalFocusEl={() => settingsReturnFocus.current?.isConnected ? settingsReturnFocus.current : null}>
      <Portal><Dialog.Backdrop /><Dialog.Positioner><Dialog.Content className="settings-dialog">
        <Dialog.Header className="settings-dialog-header"><Dialog.Title>{t('Settings')}</Dialog.Title>
          <Dialog.CloseTrigger asChild><Button size="xs" variant="ghost" aria-label={t('Close settings')}><X size={14} aria-hidden="true" /></Button></Dialog.CloseTrigger>
        </Dialog.Header>
        <Settings embedded updatesRequest={updatesRequest} tauriPreview={tauriPreview} workspaceShortcuts={{ bindings: shortcuts, onChange: changeShortcuts }} />
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
    <SkillSuggestion onFind={() => { setFindSkills(true); setPage('library') }} />
    <PageBoundary key={page}><Suspense fallback={<main className="library-page page-skeleton flex min-w-0 flex-1 flex-col" aria-busy="true">
      <header className="toolbar"><h1>{t(page === '9router' ? '9router' : 'Library')}</h1></header>
      <div className="library-content">
        <DataSkeleton label={t('Loading…')} shape="button" />
        <DataSkeleton label={t('Loading…')} shape="providers" />
      </div>
    </main>}>
      {page === 'library' && <Library browseOnly={tauriPreview} initialType={findSkills ? 'skill' : ''} key={findSkills ? 'skills' : 'catalog'} onPluginStatus={pluginStatus} />}
      {page === '9router' && routerInstalled && <RouterDashboard />}
    </Suspense></PageBoundary>
    <GitAskPassModal />
    {manageProfiles && launcherProfiles && <LauncherProfilesDialog api={launcherProfiles} onClose={() => {
      setManageProfiles(false)
      setProfiles([])
    }} />}
    {tabMenu && <Portal><div ref={tabMenuElement} className="terminal-tab-menu" role="menu" aria-labelledby={`tab-${tabMenu.id}`} style={{ left: tabMenu.x, top: tabMenu.y }} onKeyDown={event => {
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault()
        const tab = document.getElementById(`tab-${tabMenu.id}`)
        if (event.key === 'Escape' || event.shiftKey) tab?.focus()
        else tab?.parentElement?.querySelector<HTMLButtonElement>('.close-tab')?.focus()
        setTabMenu(null)
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
      }
    }}>
      <button type="button" role="menuitem" onClick={() => {
        const session = sessions.find(s => s.id === tabMenu.id)
        setTabMenu(null)
        if (session) { renameDone.current = false; setRenaming({ id: session.id, name: session.name }) }
      }}>{t('Rename')}</button>
      <button type="button" role="menuitem" disabled={busy} onClick={() => { const group = tabMenu.group; setTabMenu(null); void createSession({ group, duplicate: true }) }}>{t('Duplicate')}</button>
      {spaceState.spaces.filter(space => space.id !== activeSpace?.id).map(space =>
        <button type="button" role="menuitem" key={space.id} onClick={() => {
          setZoomAnchor(null)
          dispatchSpace({ type: 'move-tab', id: tabMenu.id, destination: space.id })
          setTabMenu(null)
        }}>{t('Move to {name}', { name: space.name })}</button>
      )}
    </div></Portal>}
    <Dialog.Root role="alertdialog" open={recovery !== null} placement="center" size="sm" closeOnEscape={false} closeOnInteractOutside={false}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header><Dialog.Title>{t('Recover workspace')}</Dialog.Title></Dialog.Header>
            <Dialog.Body>
              <Dialog.Description>{recovery?.savedAt != null
                ? t('The saved workspace could not be read. You can restore the latest backup from {date} or use the default layout.', { date: new Date(recovery.savedAt).toLocaleString() })
                : t('The saved workspace could not be read and no valid backup is available. You can use the default layout.')}</Dialog.Description>
              {recoveryError && <p role="alert">{t(recoveryError)}</p>}
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" disabled={recovering} onClick={() => chooseRecovery.current('reset')}>{t('Use default layout')}</Button>
              {recovery?.savedAt != null && <Button colorPalette="brand" disabled={recovering} onClick={() => chooseRecovery.current('restore')}>{t('Restore latest backup')}</Button>}
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
    <Dialog.Root role="alertdialog" open={closeTarget !== null} placement="center" size="sm" initialFocusEl={() => cancelClose.current} closeOnInteractOutside={false} onOpenChange={({ open }) => { if (!open && !closing.length) setCloseTarget(null) }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header><Dialog.Title>{t("Close {name}?", { name: closeTarget?.name || "" })}</Dialog.Title></Dialog.Header>
            <Dialog.Body><Dialog.Description>{t("Closing this terminal ends its session and can interrupt running commands.")}</Dialog.Description></Dialog.Body>
            <Dialog.Footer>
              <Button ref={cancelClose} variant="outline" disabled={closing.length > 0} onClick={() => setCloseTarget(null)}>{t("Cancel")}</Button>
              <Button colorPalette="red" loading={closing.length > 0} loadingText={t("Closing…")} disabled={closing.length > 0} onClick={() => { if (closeTarget) void close(closeTarget.id) }}>{t("Close")}</Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  </div>
}
