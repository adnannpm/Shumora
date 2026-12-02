import { contextBridge, ipcRenderer } from 'electron'
import type { WindowControlsAPI } from '../shared/window-controls'

if (process.platform === 'linux') {
  const controls: WindowControlsAPI = {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    onMaximizedChange: callback => {
      const listener = (_event: Electron.IpcRendererEvent, maximized: boolean) => callback(maximized)
      ipcRenderer.on('window:maximized', listener)
      return () => ipcRenderer.removeListener('window:maximized', listener)
    }
  }
  contextBridge.exposeInMainWorld('shumoraWindow', controls)
}
import type { TerminalAgent, TerminalAgentAPI } from '../shared/terminal-agent'
const terminalAgent: TerminalAgentAPI = {
  status: () => ipcRenderer.invoke('terminal-agent:status'),
  select: (agent: TerminalAgent) => ipcRenderer.invoke('terminal-agent:select', agent)
}
contextBridge.exposeInMainWorld('terminalAgent', terminalAgent)
import type { ToolCacheAPI } from '../shared/tool-cache'
const toolCache: ToolCacheAPI = { scan: () => ipcRenderer.invoke('tool-cache:scan'), clear: () => ipcRenderer.invoke('tool-cache:clear') }
contextBridge.exposeInMainWorld('toolCache', toolCache)
contextBridge.exposeInMainWorld('appClipboard', {
  writeText: (text: string) => ipcRenderer.invoke('clipboard:write-text', text),
  readText: () => ipcRenderer.invoke('clipboard:read-text')
})
import type { AppearanceAPI } from '../shared/appearance'
const appearance: AppearanceAPI = {
  systemDark: () => ipcRenderer.invoke('appearance:system-dark'),
  onSystemTheme: callback => {
    const listener = (_event: Electron.IpcRendererEvent, dark: boolean) => callback(dark)
    ipcRenderer.on('appearance:system-theme', listener)
    return () => ipcRenderer.removeListener('appearance:system-theme', listener)
  }
}
contextBridge.exposeInMainWorld('appearance', appearance)
import type { DiagnosticsAPI } from '../shared/diagnostics'
const diagnostics: DiagnosticsAPI = { run: () => ipcRenderer.invoke('diagnostics:run') }
contextBridge.exposeInMainWorld('diagnostics', diagnostics)
import type { MeetingsAPI, MeetingSnapshot } from '../shared/meetings'
const meetings: MeetingsAPI = {
  snapshot: () => ipcRenderer.invoke('meetings:snapshot'),
  start: input => ipcRenderer.invoke('meetings:start', input),
  pause: () => ipcRenderer.invoke('meetings:pause'),
  resume: () => ipcRenderer.invoke('meetings:resume'),
  stop: () => ipcRenderer.invoke('meetings:stop'),
  takeOver: () => ipcRenderer.invoke('meetings:take-over'),
  direction: text => ipcRenderer.invoke('meetings:direction', text),
  onChange: callback => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: MeetingSnapshot) => callback(snapshot)
    ipcRenderer.on('meetings:change', listener)
    return () => ipcRenderer.removeListener('meetings:change', listener)
  }
}
contextBridge.exposeInMainWorld('meetings', meetings)
import type { PackageAPI } from '../shared/packages'
import type { PluginsAPI, PluginOperation, PiPluginAPI, OpenCodePluginAPI, NodePluginAPI } from '../shared/plugins'
import type { UpdatesAPI, UpdateState } from '../shared/updates'
import type { WorkspaceAPI, SessionEvent, GitAskPassRequest } from '../shared/types'
const api: WorkspaceAPI = {
  skillStatus: () => ipcRenderer.invoke('skills:status'),
  onSkillsChange: callback => {
    const listener = (_event: unknown, counts: Record<string, number>) => callback(counts)
    ipcRenderer.on('skills:change', listener)
    return () => { ipcRenderer.removeListener('skills:change', listener) }
  },
  notificationsEnabled: () => ipcRenderer.invoke('agents:notifications'),
  setNotificationsEnabled: enabled => ipcRenderer.invoke('agents:set-notifications', enabled),
  list: () => ipcRenderer.invoke('sessions:list'),
  create: (cwd, agent) => ipcRenderer.invoke('sessions:create', cwd, agent),
  snapshot: (id) => ipcRenderer.invoke('sessions:snapshot', id),
  input: (id, data) => ipcRenderer.invoke('sessions:input', id, data),
  resize: (id, cols, rows) => ipcRenderer.invoke('sessions:resize', id, cols, rows),
  close: (id) => ipcRenderer.invoke('sessions:close', id),
  stop: (id) => ipcRenderer.invoke('sessions:stop', id),
  restart: (id) => ipcRenderer.invoke('sessions:restart', id),
  rename: (id, name) => ipcRenderer.invoke('sessions:rename', id, name),
  folder: () => ipcRenderer.invoke('workspace:folder'), 
  chooseFolder: (defaultPath) => ipcRenderer.invoke('workspace:choose-folder', defaultPath),
  gitStatus: (id) => ipcRenderer.invoke('git:status', id),
  gitDiff: (id, path, area) => ipcRenderer.invoke('git:diff', id, path, area),
  gitStage: (id, path) => ipcRenderer.invoke('git:stage', id, path),
  gitUnstage: (id, path) => ipcRenderer.invoke('git:unstage', id, path),
  gitStageAll: (id) => ipcRenderer.invoke('git:stage-all', id),
  gitUnstageAll: (id) => ipcRenderer.invoke('git:unstage-all', id),
  gitDiscard: (id, path) => ipcRenderer.invoke('git:discard', id, path),
  gitCommit: (id, message) => ipcRenderer.invoke('git:commit', id, message),
  gitPush: (id, options) => ipcRenderer.invoke('git:push', id, options),
  gitPushInfo: (id, branch) => ipcRenderer.invoke('git:push-info', id, branch),
  gitCommitModels: () => ipcRenderer.invoke('git:commit-models'),
  gitGenerateMessage: (id, model) => ipcRenderer.invoke('git:generate-message', id, model),
  gitBranches: (id) => ipcRenderer.invoke('git:branches', id),
  gitSwitch: (id, branch, options) => ipcRenderer.invoke('git:switch', id, branch, options),
  onGitAskPass: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, request: GitAskPassRequest) => callback(request)
    ipcRenderer.on('git:askpass-request', listener)
    return () => ipcRenderer.removeListener('git:askpass-request', listener)
  },
  gitAskPassReply: (response) => ipcRenderer.invoke('git:askpass-reply', response),
  onEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, data: SessionEvent) => callback(data)
    ipcRenderer.on('sessions:event', listener)
    return () => ipcRenderer.removeListener('sessions:event', listener)
  }
}
contextBridge.exposeInMainWorld('workspace', api)
const packages: PackageAPI = {
  updates: scope => ipcRenderer.invoke('packages:updates', scope),
  detail: name => ipcRenderer.invoke('packages:detail', name),
  status: name => ipcRenderer.invoke('packages:status', name),
  mutate: (action, name, version) => ipcRenderer.invoke('packages:mutate', action, name, version),
  catalog: query => ipcRenderer.invoke('packages:catalog', query),
  install: (name, version) => ipcRenderer.invoke('packages:install', name, version),
  operation: () => ipcRenderer.invoke('packages:operation'),
  onOperation: callback => {
    const listener = (_event: Electron.IpcRendererEvent, operation: PluginOperation) => callback(operation)
    ipcRenderer.on('packages:operation', listener)
    return () => ipcRenderer.removeListener('packages:operation', listener)
  }
}
contextBridge.exposeInMainWorld('packages', packages)
const plugins: PluginsAPI = {
  routerLogin: password => ipcRenderer.invoke('plugins:router-login', password),
  routerLogout: () => ipcRenderer.invoke('plugins:router-logout'),
  routerAuthStatus: () => ipcRenderer.invoke('plugins:router-auth-status'),
  routerOpenOAuth: () => ipcRenderer.invoke('plugins:router-open-oauth'),
  routerEditProvider: (id, input) => ipcRenderer.invoke('plugins:router-edit-provider', id, input),
  routerCustomProvider: input => ipcRenderer.invoke('plugins:router-custom-provider', input),
  routerModelEnabled: (provider, model, enabled) => ipcRenderer.invoke('plugins:router-model-enabled', provider, model, enabled),
  routerProviders: () => ipcRenderer.invoke('plugins:router-providers'),
  routerQuota: connectionId => ipcRenderer.invoke('plugins:router-quota', connectionId),
  routerModels: () => ipcRenderer.invoke('plugins:router-models'),
  routerAddProvider: input => ipcRenderer.invoke('plugins:router-add-provider', input),
  routerToggleProvider: (id, active) => ipcRenderer.invoke('plugins:router-toggle-provider', id, active),
  routerRemoveProvider: id => ipcRenderer.invoke('plugins:router-remove-provider', id),
  routerTestProvider: id => ipcRenderer.invoke('plugins:router-test-provider', id),
  routerModelAlias: (model, alias) => ipcRenderer.invoke('plugins:router-model-alias', model, alias),
  routerState: () => ipcRenderer.invoke('plugins:router-state'),
  routerControl: action => ipcRenderer.invoke('plugins:router-control', action),
  routerKeys: () => ipcRenderer.invoke('plugins:router-keys'),
  routerCreateKey: name => ipcRenderer.invoke('plugins:router-create-key', name),
  health: () => ipcRenderer.invoke('plugins:health'),
  operation: () => ipcRenderer.invoke('plugins:operation'),
  onOperation: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, operation: PluginOperation) => callback(operation)
    ipcRenderer.on('plugins:operation', listener)
    return () => ipcRenderer.removeListener('plugins:operation', listener)
  },
  status: (refresh) => ipcRenderer.invoke('plugins:status', refresh),
  mutate: (action, version, manager) => ipcRenderer.invoke('plugins:mutate', action, version, manager)
}
contextBridge.exposeInMainWorld('plugins', plugins)
const piPlugin: PiPluginAPI = {
  status: refresh => ipcRenderer.invoke('pi-plugin:status', refresh),
  mutate: (action, version, manager) => ipcRenderer.invoke('pi-plugin:mutate', action, version, manager),
  operation: () => ipcRenderer.invoke('pi-plugin:operation'),
  onOperation: callback => {
    const listener = (_event: Electron.IpcRendererEvent, operation: PluginOperation) => callback(operation)
    ipcRenderer.on('pi-plugin:operation', listener)
    return () => ipcRenderer.removeListener('pi-plugin:operation', listener)
  }
}
contextBridge.exposeInMainWorld('piPlugin', piPlugin)
const opencodePlugin: OpenCodePluginAPI = {
  status: refresh => ipcRenderer.invoke('opencode-plugin:status', refresh),
  mutate: (action, version, manager) => ipcRenderer.invoke('opencode-plugin:mutate', action, version, manager),
  operation: () => ipcRenderer.invoke('opencode-plugin:operation'),
  onOperation: callback => {
    const listener = (_event: Electron.IpcRendererEvent, operation: PluginOperation) => callback(operation)
    ipcRenderer.on('opencode-plugin:operation', listener)
    return () => ipcRenderer.removeListener('opencode-plugin:operation', listener)
  }
}
contextBridge.exposeInMainWorld('opencodePlugin', opencodePlugin)
const managerPlugins: import('../shared/plugins').ManagerPluginsAPI = {
  operation: id => ipcRenderer.invoke('manager-plugin:operation', id),
  status: (id, refresh) => ipcRenderer.invoke('manager-plugin:status', id, refresh),
  mutate: (id, action, version, manager) => ipcRenderer.invoke('manager-plugin:mutate', id, action, version, manager),
  onOperation: (id, callback) => {
    if (!['pnpm', 'bun', 'yarn'].includes(id)) throw new Error('Unknown package manager plugin')
    const channel = `manager-plugin:${id}:operation`
    const listener = (_event: Electron.IpcRendererEvent, operation: PluginOperation) => callback(operation)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
}
contextBridge.exposeInMainWorld('managerPlugins', managerPlugins)
const nodePlugin: NodePluginAPI = { status: () => ipcRenderer.invoke('node-plugin:status') }
contextBridge.exposeInMainWorld('nodePlugin', nodePlugin)
const updates: UpdatesAPI = {
  status: () => ipcRenderer.invoke('updates:status'),
  check: () => ipcRenderer.invoke('updates:check'),
  download: () => ipcRenderer.invoke('updates:download'),
  install: () => ipcRenderer.invoke('updates:install'),
  onState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: UpdateState) => callback(state)
    ipcRenderer.on('updates:state', listener)
    return () => ipcRenderer.removeListener('updates:state', listener)
  }
}
contextBridge.exposeInMainWorld('updates', updates)
