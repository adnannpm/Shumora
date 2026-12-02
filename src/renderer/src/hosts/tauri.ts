import { invoke, Channel } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { SessionEvent, WorkspaceAPI } from '../../../shared/types'

const unavailable = async (): Promise<never> => { throw new Error('This feature is not available in the Tauri preview.') }

export function createTauriWorkspace(call: typeof invoke) {
  const listeners = new Set<(event: SessionEvent) => void>()
  const workspace: WorkspaceAPI = {
    list: () => call('session_list'),
    create: (cwd, agent) => call('session_create', { cwd, agent }),
    snapshot: id => call('session_snapshot', { id }),
    input: (id, data) => call('session_input', { id, data }),
    resize: (id, cols, rows) => call('session_resize', { id, cols, rows }),
    close: id => call('session_close', { id }),
    stop: id => call('session_stop', { id }),
    restart: id => call('session_restart', { id }),
    rename: (id, name) => call('session_rename', { id, name }),
    folder: () => call('workspace_folder'),
    chooseFolder: defaultPath => call('choose_folder', { defaultPath }),
    onEvent: callback => { listeners.add(callback); return () => { listeners.delete(callback) } },
    gitStatus: unavailable, gitDiff: unavailable, gitStage: unavailable, gitUnstage: unavailable,
    gitStageAll: unavailable, gitUnstageAll: unavailable, gitDiscard: unavailable, gitCommit: unavailable,
    gitPush: unavailable, gitPushInfo: unavailable, gitCommitModels: unavailable, gitGenerateMessage: unavailable,
    gitBranches: unavailable, gitSwitch: unavailable
  }
  return { workspace, dispatch: (event: SessionEvent) => { for (const listener of listeners) listener(event) } }
}

export async function installTauriHost() {
  const { workspace, dispatch } = createTauriWorkspace(invoke)
  const channel = new Channel<SessionEvent>(dispatch)
  await invoke('session_subscribe', { channel })
  window.workspace = workspace
  window.terminalAgent = { status: () => invoke('agent_status'), select: unavailable }
  window.appClipboard = {
    readText: () => invoke('read_clipboard'),
    writeText: text => invoke('write_clipboard', { text })
  }
  window.shumoraWindow = {
    minimize: () => invoke('window_minimize'),
    toggleMaximize: () => invoke('window_toggle_maximize'),
    isMaximized: () => invoke('window_is_maximized'),
    startDragging: () => invoke('window_drag'),
    close: () => invoke('window_close'),
    onMaximizedChange: callback => {
      let active = true
      const subscription = listen<boolean>('shumora-maximized', event => {
        if (active) callback(event.payload)
      })
      void subscription.catch(error => console.warn('Window state events unavailable:', error))
      return () => { active = false; void subscription.then(unlisten => unlisten()).catch(() => {}) }
    }
  }
}
