import { invoke, Channel } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { applyLocalTerminalAppearance, type LocalTerminalAppearance } from '../theme'
import { createTauriUpdates, installedVersion } from './updates'
import type { GitAskPassRequest, SessionEvent, WorkspaceAPI } from '../../../shared/types'
import type { LauncherProfilesAPI } from '../../../shared/launcher-profiles'
import type { ThemeExtensionsAPI } from '../../../shared/themes'

export function createTauriThemes(call: typeof invoke): ThemeExtensionsAPI {
  return {
    catalog: () => call('theme_catalog'),
    list: () => call('theme_list'),
    install: spec => call('theme_install', { spec }),
    importToml: raw => call('theme_import_toml', { raw }),
    remove: id => call('theme_remove', { id })
  }
}

export function createTauriLauncherProfiles(call: typeof invoke): LauncherProfilesAPI {
  return {
    list: () => call('launcher_profiles'),
    save: (profile, id) => call('save_launcher_profile', { id, profile }),
    remove: id => call('delete_launcher_profile', { id }),
    launch: (id, cwd) => call('session_launch_profile', { id, cwd })
  }
}

export function createTauriWorkspace(call: typeof invoke, supportsSavedOutput = true) {
  const listeners = new Set<(event: SessionEvent) => void>()
  const workspace: WorkspaceAPI = {
    list: () => call('session_list'),
    ...(supportsSavedOutput ? {
      terminalOutputSettings: () => call('terminal_output_settings'),
      configureTerminalOutput: settings => call('configure_terminal_output', { settings }),
      clearSavedTerminalOutput: () => call('clear_saved_terminal_output'),
      previousTerminalOutput: id => call('previous_terminal_output', { id }),
    } : {}),
    openWorkspace: (legacyInvalid, choice) => call('workspace_open', { legacyInvalid, choice }),
    saveWorkspaceLayout: layout => call('workspace_save_layout', { layout }),
    exportWorkspacePreferences: json => call('export_workspace_preferences', { json }),
    importElectronTabs: () => call('import_electron_tabs'),
    creationFolder: id => call('session_creation_folder', { id }),
    create: (cwd, agent) => call('session_create', { cwd, agent }),
    snapshot: id => call('session_snapshot', { id }),
    input: (id, data) => call('session_input', { id, data }),
    resize: (id, cols, rows) => call('session_resize', { id, cols, rows }),
    close: id => call('session_close', { id }),
    stop: id => call('session_stop', { id }),
    restart: id => call('session_restart', { id }),
    resumeClaude: id => call('session_resume_claude', { id }),
    openRegularShell: id => call('session_open_regular_shell', { id }),
    rename: (id, name) => call('session_rename', { id, name }),
    folder: () => call('workspace_folder'),
    chooseFolder: defaultPath => call('choose_folder', { defaultPath }),
    notifyAgentWaiting: (id, generation, language) => call('notify_agent_waiting', { id, generation, language }),
    onEvent: callback => { listeners.add(callback); return () => { listeners.delete(callback) } },
    gitStatus: id => call('git_status', { id }),
    gitDiff: (id, path, area) => call('git_diff', { id, path, area }),
    gitStage: (id, path) => call('git_stage', { id, path }),
    gitUnstage: (id, path) => call('git_unstage', { id, path }),
    gitStageAll: id => call('git_stage_all', { id }),
    gitUnstageAll: id => call('git_unstage_all', { id }),
    gitCommit: (id, message) => call('git_commit', { id, message }),
    gitDiscard: (id, path) => call('git_discard', { id, path }),
    gitPush: (id, options) => call('git_push', { id, options }),
    gitPushInfo: (id, branch) => call('git_push_info', { id, branch }),
    gitCommitModels: () => call('git_commit_models'),
    gitGenerateMessage: (id, model) => call('git_generate_message', { id, model }),
    routerAuth: {
      routerAuthStatus: () => call('router_auth_status'),
      routerLogin: password => call('router_login', { password }),
      routerLogout: () => call('router_logout')
    },
    gitAskPassReply: response => call('git_askpass_reply', { response }),
    gitBranches: id => call('git_branches', { id }),
    gitCreateWorktree: (id, repository, branch, base, destination) => call('git_create_worktree', { id, repository, branch, base, destination }),
    gitSwitch: (id, branch, options) => call('git_switch', { id, branch, options })
  }
  return { workspace, dispatch: (event: SessionEvent) => { for (const listener of listeners) listener(event) } }
}

export async function installTauriHost() {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  await invoke<LocalTerminalAppearance>('local_terminal_appearance', { dark })
    .then(applyLocalTerminalAppearance).catch(() => { /* Keep the default appearance. */ })
  const supportsSavedOutput = await invoke<boolean>('supports_saved_terminal_output')
  const { workspace, dispatch } = createTauriWorkspace(invoke, supportsSavedOutput)
  const channel = new Channel<SessionEvent>(dispatch)
  await invoke('session_subscribe', { channel })
  const prompts = new Set<(request: GitAskPassRequest) => void>()
  await listen<GitAskPassRequest>('shumora-askpass', event => { for (const callback of prompts) callback(event.payload) })
  workspace.onAgentNotificationFocus = callback => {
    let active = true
    const subscription = listen<{ id: string; generation: number }>('shumora-agent-notification-focus', event => {
      if (active) callback(event.payload)
    })
    void subscription.catch(() => {})
    return () => { active = false; void subscription.then(unlisten => unlisten()).catch(() => {}) }
  }
  workspace.onGitAskPass = callback => { prompts.add(callback); return () => { prompts.delete(callback) } }
  window.workspace = workspace
  window.updates = createTauriUpdates(workspace, await installedVersion())
  window.launcherProfiles = createTauriLauncherProfiles(invoke)
  window.themes = createTauriThemes(invoke)
  window.packages = {
    catalog: query => invoke('package_catalog', { query }),
    detail: name => invoke('package_detail', { name }),
    status: name => invoke('package_status', { name }),
    updates: async () => { throw new Error('Package update checks are not available yet.') }
  }
  window.terminalAgent = { status: () => invoke('agent_status'), select: agent => invoke('agent_select', { agent }) }
  window.diagnostics = { run: () => invoke('workspace_diagnostics') }
  window.toolCache = { scan: () => invoke('scan_tool_cache'), clear: () => invoke('clear_tool_cache') }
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
