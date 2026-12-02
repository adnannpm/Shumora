import { app, BrowserWindow, clipboard, dialog, ipcMain, shell, nativeTheme, Notification } from 'electron'
import { homedir } from 'node:os'
import { ToolCache } from './tool-cache'
import { TerminalAgentSettings } from './terminal-agent'
import { openFolderArgument } from './open-folder'
import { collectDiagnostics } from './diagnostics'
import { join } from 'node:path'
import { statSync } from 'node:fs'
import * as pty from 'node-pty'
import { SessionManager } from './sessions'
import { loadTerminals, TerminalStateWriter } from './workspace-state'
import { MeetingBridge } from './meeting-bridge'
import { meetingExtensionPath } from './meeting-extension-path'
import { MeetingManager } from './meetings'
import type { MeetingInput } from '../shared/meetings'
import { resolveLaunch, enrichedPath } from './launch'
import { autoUpdater } from 'electron-updater'
import { UpdateManager } from './updates'
import { openDatabase } from './database'
import { PackageService } from './packages'
import { packageStatus, configuredPackageNames } from './package-status'
import { checkLibraryUpdates } from './library-updates'
import { fetchPackagePage } from './package-fetch'
import { PluginService, piDefinition, opencodeDefinition, managerDefinitions } from './plugins'
import { pluginHost, piPluginHost, routerHost, runPiPackage, opencodePluginHost, resolveOpenCodeLaunch, detectNode, managerPluginHosts, isTerminalAgentAvailable } from './plugin-host'
import { routerLogin, routerLogout, routerAuthStatus } from './router-auth'
import { routerQuota } from './router-quota'
import { RouterCatalog } from './router-catalog'
import { RouterService } from './router-service'
import { routerKeys, routerCreateKey } from './router-keys'
import { routerHealth } from './router-health'
import type { ManagerPluginId, PackageManager, PluginAction } from '../shared/plugins'
import { assertTerminalAgent, TERMINAL_AGENT_LABELS, type TerminalAgent } from '../shared/terminal-agent'
import type { GitPushOptions, GitAskPassResponse } from '../shared/types'
import { GitService } from './git'
import { AskPassService } from './askpass-service'
import { generateCommitMessage, routerChatModels } from './commit-message'

process.env.PATH = enrichedPath(process.platform, process.env)

let window: BrowserWindow | undefined
let folder = homedir()
let closing = false
let rendererReady = false
const terminalStateWriter = new TerminalStateWriter()
let terminalStatePath: string | undefined
let restoringTerminals = false
const pendingFolders: string[] = []
const primaryInstance = app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()
app.on('second-instance', (_event, argv) => {
  const target = openFolderArgument(argv)
  if (target) { pendingFolders.push(target); if (rendererReady) flushFolders() }
  if (window?.isMinimized()) window.restore()
  window?.show(); window?.focus()
})
function flushFolders() {
  while (pendingFolders.length) {
    const target = pendingFolders.shift()!
    try {
      const agent = terminalAgent!.active()
      assertCanStartSession(agent)
      if (sessions.list().length >= 32) throw new Error('Workspace supports up to 32 sessions.')
      const session = sessions.create(target, undefined, agent)
      window?.webContents.send('sessions:event', { type: 'opened', session })
    } catch (error) { void dialog.showMessageBox({ type: 'error', title: 'Open in Shumora', message: String(error) }) }
  }
}
let database: ReturnType<typeof openDatabase> | undefined
let agentNotifications = true
const bridge = new MeetingBridge(() => publishMeeting(), 180000, (id, generation, activity) => {
  if (!sessions.setActivity(id, generation, activity)) return
  if (!agentNotifications || !['done', 'error'].includes(activity) || !window || window.isFocused() || !Notification.isSupported()) return
  const session = sessions.list().find(s => s.id === id)
  if (!session) return
  const notification = new Notification({ title: session.name, body: activity === 'done' ? 'Agent finished' : 'Agent encountered an error' })
  notification.on('click', () => {
    const current = sessions.list().find(s => s.id === id)
    if (!current || !window || window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show(); window.focus()
    window.webContents.send('sessions:event', { type: 'opened', session: current })
  })
  notification.show()
})
const meetings = new MeetingManager(bridge, () => publishMeeting())
function meetingSnapshot() {
  return { state: meetings.snapshot(), agents: Object.fromEntries(sessions.list().map(s => [s.id, s.status === 'running' ? bridge.status(s.id) : 'disconnected'])) }
}
function publishMeeting() {
  if (window && !window.isDestroyed()) window.webContents.send('skills:change', bridge.skillCounts())
  if (window && !window.isDestroyed()) window.webContents.send('meetings:change', meetingSnapshot())
}
let terminalAgent: TerminalAgentSettings | undefined
const sessions = new SessionManager((cwd, id, generation, agent) => {
  if (!statSync(cwd).isDirectory()) throw new Error('Working directory is not a folder')
  const openCode = agent === 'opencode'
  const launch = openCode ? resolveOpenCodeLaunch() : resolveLaunch(process.platform, process.env, process.env.PATH || process.env.Path || '')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => value !== undefined && key !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>
  if (openCode) return pty.spawn(launch.file, launch.args, { name: 'xterm-256color', cols: 100, rows: 30, cwd, env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } })
  const token = bridge.register(id, generation)
  const extension = meetingExtensionPath(app.isPackaged, process.resourcesPath, __dirname)
  try {
    return pty.spawn(launch.file, [...launch.args, '--extension', extension], { name: 'xterm-256color', cols: 100, rows: 30, cwd, env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', SHUMORA_MEETING_PORT: String(bridge.port), SHUMORA_MEETING_TOKEN: token } })
  } catch (error) { bridge.remove(id); throw error }
}, (event) => {
  if (event.type === 'removed' || (event.type === 'state' && event.session.status !== 'running')) bridge.remove(event.type === 'removed' ? event.id : event.session.id)
  if (window && !window.isDestroyed()) window.webContents.send('sessions:event', event)
  if (event.type !== 'data') publishMeeting()
  if (!restoringTerminals && terminalStatePath && (event.type === 'state' || event.type === 'removed')) {
    try { terminalStateWriter.save(terminalStatePath, sessions.list()) } catch (error) { console.error('Could not save workspace terminals', error) }
  }
})

let updates: UpdateManager
const packages = new PackageService(
  fetchPackagePage,
  runPiPackage,
  () => {
    if (piPlugin?.operation().status === 'running') {
      throw new Error('Wait for the Pi installation operation to finish.')
    }
  },
  operation => {
    if (window && !window.isDestroyed()) window.webContents.send('packages:operation', operation)
  },
  packageStatus,
  sessions
)
let plugins: PluginService
let piPlugin: PluginService<'pi'>
let opencodePlugin: PluginService<'opencode'>

function assertCanStartSession(agent: TerminalAgent) {
  assertTerminalAgent(agent)
  if (agent === 'pi' && packages.operation().status === 'running') {
    throw new Error('Wait for the package operation to finish before starting sessions.')
  }
  const runtime = agent === 'pi' ? piPlugin : opencodePlugin
  if (runtime?.operation().status === 'running') {
    throw new Error('Wait for the runtime installation operation to finish before starting sessions.')
  }
}

function assertCanMutateRuntime(agent: TerminalAgent) {
  if (agent === 'pi' && packages.operation().status === 'running') {
    throw new Error('Wait for the Pi package operation to finish.')
  }
  const hasRunningSession = sessions.list().some(s => s.agent === agent && s.status === 'running')
  if (hasRunningSession) {
    throw new Error(`Stop running ${TERMINAL_AGENT_LABELS[agent]} sessions before changing ${TERMINAL_AGENT_LABELS[agent]}.`)
  }
}
const managerPlugins = new Map<ManagerPluginId, PluginService<ManagerPluginId>>()
function managerPlugin(id: unknown) {
  const service = managerPlugins.get(id as ManagerPluginId)
  if (!service) throw new Error('Unknown package manager plugin')
  return service
}
const router = new RouterService(routerHost)
const catalog = new RouterCatalog()
const askPass = new AskPassService()
const git = new GitService((file) => shell.trashItem(file), undefined, askPass)
// Git calls take a session id; the working directory always comes from the main process.
function sessionCwd(id: unknown) {
  const session = sessions.list().find((s) => s.id === id)
  if (!session) throw new Error('Unknown session')
  return session.cwd
}
function registerIPC() {
  const toolCache = new ToolCache(homedir(), process.env.XDG_CACHE_HOME || join(homedir(), '.cache'))
  const handlers: Record<string, (...args: any[]) => unknown> = {
    'window:minimize': () => { window?.minimize() },
    'window:toggle-maximize': () => {
      if (window?.isMaximized()) window.unmaximize()
      else window?.maximize()
    },
    'window:close': () => { window?.close() },
    'window:is-maximized': () => window?.isMaximized() ?? false,
    'terminal-agent:status': () => terminalAgent!.status(),
    'terminal-agent:select': agent => terminalAgent!.select(agent),
    'tool-cache:scan': () => toolCache.scan(),
    'tool-cache:clear': () => {
      if (sessions.list().some(session => session.status === 'running') || plugins.operation().status === 'running' || piPlugin.operation().status === 'running' || opencodePlugin.operation().status === 'running') throw new Error('Stop running terminals and installation operations before cleaning cache.')
      return toolCache.clear()
    },
    'clipboard:read-text': () => {
      const text = clipboard.readText()
      if (text.length > 1_000_000) throw new Error('Clipboard text is too large')
      return text
    },
    'clipboard:write-text': (text: unknown) => {
      if (typeof text !== 'string' || text.length > 1_000_000) throw new Error('Invalid clipboard text')
      clipboard.writeText(text)
    },
    'skills:status': () => bridge.skillCounts(),
    'agents:notifications': () => agentNotifications,
    'agents:set-notifications': (enabled: unknown) => {
      if (typeof enabled !== 'boolean') throw new Error('Invalid notification setting')
      agentNotifications = enabled
    },
    'appearance:system-dark': () => nativeTheme.shouldUseDarkColors,
    'diagnostics:run': () => collectDiagnostics(),
    'meetings:snapshot': () => meetingSnapshot(),
    'meetings:start': (input: MeetingInput) => {
      if (!input || !Array.isArray(input.participants)) throw new Error('Invalid meeting setup')
      const list = sessions.list()
      const participants = input.participants.map(p => {
        const session = list.find(s => s.id === p?.id && s.status === 'running')
        if (!session) throw new Error('Meeting agent is not ready')
        return { id: session.id, name: session.name, role: p.role }
      })
      meetings.start({ ...input, participants })
    },
    'meetings:pause': () => meetings.pause(),
    'meetings:resume': () => meetings.resume(),
    'meetings:stop': () => meetings.stop(),
    'meetings:take-over': () => meetings.takeOver(),
    'meetings:direction': text => meetings.direction(text),
    'packages:updates': scope => checkLibraryUpdates({ names: configuredPackageNames, status: packageStatus, latest: async name => (await packages.detail(name)).version, plugins: [{ id: 'pi', check: () => piPlugin.status(true) }, { id: '9router', check: () => plugins.status(true) }, { id: 'opencode', check: () => opencodePlugin.status(true) }] }, scope),
    'packages:detail': name => packages.detail(name),
    'packages:status': name => packages.status(name),
    'packages:mutate': (action, name, version) => packages.mutate(action, name, version),
    'packages:catalog': query => packages.catalog(query),
    'packages:install': (name, version) => packages.install(name, version),
    'packages:operation': () => packages.operation(),
    'pi-plugin:status': (refresh) => { if (refresh !== undefined && typeof refresh !== 'boolean') throw new Error('Invalid refresh flag'); return piPlugin.status(refresh) },
    'node-plugin:status': () => detectNode(),
    'manager-plugin:status': (id, refresh) => {
      if (refresh !== undefined && typeof refresh !== 'boolean') throw new Error('Invalid refresh flag')
      return managerPlugin(id).status(refresh)
    },
    'manager-plugin:operation': id => managerPlugin(id).operation(),
    'manager-plugin:mutate': (id, action, version, manager) => managerPlugin(id).mutate(action, version, manager),
    'opencode-plugin:status': refresh => {
      if (refresh !== undefined && typeof refresh !== 'boolean') throw new Error('Invalid refresh flag')
      return opencodePlugin.status(refresh)
    },
    'opencode-plugin:operation': () => opencodePlugin.operation(),
    'opencode-plugin:mutate': (action, version, manager) => opencodePlugin.mutate(action, version, manager),
    'pi-plugin:operation': () => piPlugin.operation(),
    'pi-plugin:mutate': (action, version, manager) => piPlugin.mutate(action, version, manager),
    'plugins:status': (refresh: boolean) => {
      if (refresh !== undefined && typeof refresh !== 'boolean') throw new Error('Invalid refresh flag')
      return plugins.status(refresh)
    },
    'plugins:router-login': password => routerLogin(password),
    'plugins:router-logout': () => routerLogout(),
    'plugins:router-auth-status': () => routerAuthStatus(),
    'plugins:router-open-oauth': async () => { await shell.openExternal('http://127.0.0.1:20128/dashboard/providers') },
    'plugins:router-edit-provider': (id, input) => catalog.edit(id, input),
    'plugins:router-custom-provider': input => catalog.custom(input),
    'plugins:router-model-enabled': (provider, model, enabled) => catalog.modelEnabled(provider, model, enabled),
    'plugins:router-providers': () => catalog.providers(),
    'plugins:router-quota': (connectionId: string) => routerQuota(connectionId),
    'plugins:router-models': () => catalog.models(),
    'plugins:router-add-provider': input => catalog.add(input),
    'plugins:router-toggle-provider': (id, active) => catalog.toggle(id, active),
    'plugins:router-remove-provider': id => catalog.remove(id),
    'plugins:router-test-provider': id => catalog.test(id),
    'plugins:router-model-alias': (model, alias) => catalog.alias(model, alias),
    'plugins:router-state': () => router.state(),
    'plugins:router-control': (action) => router.control(action),
    'plugins:router-keys': () => routerKeys(),
    'plugins:router-create-key': (name) => routerCreateKey(name),
    'plugins:health': () => routerHealth(),
    'plugins:operation': () => plugins.operation(),
    'plugins:mutate': (action: PluginAction, version?: string, manager?: PackageManager) => plugins.mutate(action, version, manager),
    'updates:status': () => updates.snapshot(),
    'updates:check': () => updates.check(),
    'updates:download': () => updates.download(),
    'updates:install': () => updates.install(),
    'sessions:list': () => {
      rendererReady = true
      setImmediate(flushFolders)
      return sessions.list()
    },
    'sessions:create': (cwd?: string, requestedAgent?: TerminalAgent) => {
      const agent = requestedAgent ?? terminalAgent!.active()
      assertCanStartSession(agent)
      if (sessions.list().length >= 32) throw new Error('MVP supports up to 32 sessions per workspace')
      const target = cwd ?? folder
      if (typeof target !== 'string' || !statSync(target).isDirectory()) throw new Error('Working directory is not a folder')
      return sessions.create(target, undefined, agent)
    },
    'sessions:snapshot': (id: string) => sessions.snapshot(id),
    'sessions:input': (id: string, data: string) => sessions.input(id, data),
    'sessions:resize': (id: string, cols: number, rows: number) => sessions.resize(id, cols, rows),
    // The renderer confirms destructive closes using the Shumora dialog.
    'sessions:close': (id: string) => {
      sessions.close(id)
      return true
    },
    'sessions:stop': (id: string) => sessions.stop(id),
    'sessions:restart': (id: string) => {
      assertCanStartSession(sessions.snapshot(id).session.agent)
      return sessions.restart(id)
    },
    'git:status': (id: string) => git.status(sessionCwd(id)),
    'git:diff': (id: string, file: string, area) => git.diff(sessionCwd(id), file, area),
    'git:stage': (id: string, file: string | string[]) => git.stage(sessionCwd(id), file),
    'git:unstage': (id: string, file: string | string[]) => git.unstage(sessionCwd(id), file),
    'git:stage-all': (id: string) => git.stageAll(sessionCwd(id)),
    'git:unstage-all': (id: string) => git.unstageAll(sessionCwd(id)),
    'git:discard': (id: string, file: string) => git.discard(sessionCwd(id), file),
    'git:commit': (id: string, message: string) => git.commit(sessionCwd(id), message),
    'git:push': (id: string, options?: GitPushOptions) => git.push(sessionCwd(id), options),
    'git:push-info': (id: string, branch?: string) => git.pushInfo(sessionCwd(id), branch),
    'git:commit-models': () => routerChatModels(),
    'git:generate-message': async (id: string, model: string) => {
      const cwd = sessionCwd(id)
      const choice = await dialog.showMessageBox(window!, {
        type: 'warning', title: 'Send staged changes to AI?',
        message: 'Generate a commit message with the selected AI provider?',
        detail: 'Staged code, file names and recent commit subjects will be sent through 9router and may leave this device. Review staged changes for secrets and confidential code. Automatic secret checks cannot detect everything.',
        buttons: ['Cancel', 'Send to AI'], defaultId: 0, cancelId: 0
      })
      if (choice.response !== 1) throw new Error('Commit message generation canceled. No staged changes were sent.')
      return generateCommitMessage(model, await git.commitContext(cwd))
    },
    'git:branches': (id: string) => git.branches(sessionCwd(id)),
    'git:askpass-reply': (response: GitAskPassResponse) => {
      askPass.submitReply(response)
    },
    'git:switch': (id: string, branch: string, options: unknown) => {
      const o = (options && typeof options === 'object' ? options : {}) as Record<string, unknown>
      return git.switchBranch(sessionCwd(id), branch, {
        create: o.create === true,
        stash: o.stash === true,
      })
    },
    'sessions:rename': (id: string, name: string) => sessions.rename(id, name),
    'workspace:folder': () => folder,
    'workspace:choose-folder': async (defaultPath?: string) => {
      if (defaultPath !== undefined && typeof defaultPath !== 'string') throw new Error('Invalid directory')
      const result = await dialog.showOpenDialog(window!, { title: 'Folder for new Pi session', defaultPath: defaultPath || folder, properties: ['openDirectory'] })
      return result.canceled ? null : result.filePaths[0] || null
    }
  }
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Untrusted IPC sender')
      return handler(...args)
    })
  }
}

function createWindow() {
  closing = false
  window = new BrowserWindow({
    width: 1360, height: 860, minWidth: 800, minHeight: 540,
    title: 'Shumora', backgroundColor: '#ffffff', autoHideMenuBar: true,
    frame: process.platform !== 'linux',
    icon: join(__dirname, '../../resources/icons', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), nodeIntegration: false, contextIsolation: true, sandbox: true }
  })
  rendererReady = false
  window.webContents.on('did-start-loading', () => { rendererReady = false })
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url)
      if (target.protocol === 'https:' && !target.username && !target.password) void shell.openExternal(target.href).catch(() => {})
    } catch { /* Invalid external URLs are never opened. */ }
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  window.on('close', (event) => {
    if (closing) return
    if (!sessions.list().some((s) => s.status === 'running')) { sessions.dispose(); return }
    event.preventDefault()
    const choice = dialog.showMessageBoxSync(window!, {
      type: 'warning', title: 'Close Shumora?', message: 'Stop all running Pi sessions and close?',
      detail: 'Your terminal tabs, folders and layout are saved automatically. Closing stops running processes; reopening starts fresh Pi processes, not previous conversations.',
      buttons: ['Keep working', 'Stop sessions and close'], defaultId: 0, cancelId: 0
    })
    if (choice === 1) { closing = true; sessions.dispose(); window?.close() }
  })
  const appWindow = window
  const sendMaximizedState = () => {
    if (!appWindow.webContents.isDestroyed()) appWindow.webContents.send('window:maximized', appWindow.isMaximized())
  }
  if (process.platform === 'linux') {
    appWindow.on('maximize', sendMaximizedState)
    appWindow.on('unmaximize', sendMaximizedState)
  }
  window.on('closed', () => { window = undefined })
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
}

if (primaryInstance) app.whenReady().then(async () => {
  nativeTheme.themeSource = 'system'
  nativeTheme.on('updated', () => {
    if (window && !window.isDestroyed()) window.webContents.send('appearance:system-theme', nativeTheme.shouldUseDarkColors)
  })
  await bridge.listen()
  askPass.setHandler(async (request) => {
    if (!window || window.isDestroyed()) return { requestId: request.requestId, canceled: true }
    window.webContents.send('git:askpass-request', request)
    return { requestId: request.requestId }
  })
  await askPass.start()
  database = openDatabase(app.getPath('userData'))
  terminalAgent = new TerminalAgentSettings(database, async agent => isTerminalAgentAvailable(agent))
  plugins = new PluginService(database, pluginHost, operation => {
    if (window && !window.isDestroyed()) window.webContents.send('plugins:operation', operation)
  })
  piPlugin = new PluginService(
    database,
    piPluginHost,
    operation => {
      if (window && !window.isDestroyed()) window.webContents.send('pi-plugin:operation', operation)
    },
    piDefinition,
    () => assertCanMutateRuntime('pi')
  )
  opencodePlugin = new PluginService(
    database,
    opencodePluginHost,
    operation => {
      if (window && !window.isDestroyed()) window.webContents.send('opencode-plugin:operation', operation)
    },
    opencodeDefinition,
    () => assertCanMutateRuntime('opencode')
  )
  for (const id of ['pnpm', 'bun', 'yarn'] as const) {
    managerPlugins.set(id, new PluginService<ManagerPluginId>(database, managerPluginHosts[id], operation => {
      if (window && !window.isDestroyed()) window.webContents.send(`manager-plugin:${id}:operation`, operation)
    }, managerDefinitions[id]))
  }
  const unsupported = !app.isPackaged ? 'Updates can only be installed in a packaged Shumora application.'
    : process.platform === 'darwin' ? 'macOS automatic updates require a signed and notarized release. Install a release manually for now.'
    : process.platform === 'linux' && !process.env.APPIMAGE ? 'Linux automatic updates are supported only for AppImage installations.'
    : !['linux', 'win32'].includes(process.platform) ? 'Automatic updates are not supported on this platform.' : undefined
  updates = new UpdateManager(autoUpdater, app.getVersion(), state => {
    if (window && !window.isDestroyed()) window.webContents.send('updates:state', state)
  }, () => {
    for (const session of sessions.list()) sessions.stop(session.id)
    closing = true
  }, unsupported)
  registerIPC()
  const requestedFolder = openFolderArgument(process.argv)
  folder = requestedFolder || folder
  terminalStatePath = join(app.getPath('userData'), 'workspace-terminals.json')
  let savedTerminals: ReturnType<typeof loadTerminals>
  try {
    savedTerminals = loadTerminals(terminalStatePath)
  } catch (error) {
    terminalStatePath = undefined
    dialog.showErrorBox('Could not restore workspace', `${String(error)}. The saved workspace was not changed.`)
    app.quit()
    return
  }

  const defaultAgent = terminalAgent.active()
  restoringTerminals = true
  try {
    if (savedTerminals !== null) {
      for (const terminal of savedTerminals) {
        sessions.create(terminal.cwd, terminal, terminal.agent ?? defaultAgent)
      }
    } else if (!requestedFolder) {
      sessions.create(folder, undefined, defaultAgent)
    }
    if (requestedFolder) {
      if (sessions.list().length < 32) {
        sessions.create(requestedFolder, undefined, defaultAgent)
      } else {
        console.warn('Workspace is full; cannot open the requested folder.')
      }
    }
  } finally {
    restoringTerminals = false
  }
  try { terminalStateWriter.save(terminalStatePath, sessions.list()) } catch (error) { console.error('Could not save workspace terminals', error) }
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('window-all-closed', () => { sessions.dispose(); app.quit() })
app.on('before-quit', (event) => {
  if (routerClosing) return
  event.preventDefault()
  void router.dispose().catch(() => {}).finally(() => { routerClosing = true; app.quit() })
})
let routerClosing = false
app.on('will-quit', () => { meetings.stop(); bridge.dispose(); askPass.dispose(); sessions.dispose(); database?.close(); database = undefined })
