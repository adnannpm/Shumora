import { expect, it, vi } from 'vitest'
import { createTauriLauncherProfiles, createTauriThemes, createTauriWorkspace } from '../src/renderer/src/hosts/tauri'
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
  await host.workspace.gitDiff('my-session', 'file.txt', 'staged')
  expect(invoke).toHaveBeenCalledWith('git_diff', { id: 'my-session', path: 'file.txt', area: 'staged' })
  await host.workspace.gitStage('my-session', 'file.txt')
  expect(invoke).toHaveBeenCalledWith('git_stage', { id: 'my-session', path: 'file.txt' })
  await host.workspace.gitPush('my-session', { branch: 'topic' })
  expect(invoke).toHaveBeenCalledWith('git_push', { id: 'my-session', options: { branch: 'topic' } })
  await host.workspace.gitGenerateMessage('my-session', 'provider/model')
  expect(invoke).toHaveBeenCalledWith('git_generate_message', { id: 'my-session', model: 'provider/model' })
})

it('uses separate Tauri commands for profile management and explicit launch', async () => {
  const invoke = vi.fn(async () => undefined)
  const profiles = createTauriLauncherProfiles(invoke as never)
  const profile = { name: 'Tool', executable: '/opt/local tool', args: ['a b', ''] }
  await profiles.list()
  await profiles.save(profile)
  await profiles.save(profile, 'saved')
  await profiles.remove('obsolete')
  expect(invoke.mock.calls).toEqual([
    ['launcher_profiles'],
    ['save_launcher_profile', { profile, id: undefined }],
    ['save_launcher_profile', { profile, id: 'saved' }],
    ['delete_launcher_profile', { id: 'obsolete' }]
  ])
  await profiles.launch('saved', '/project folder')
  expect(invoke).toHaveBeenLastCalledWith('session_launch_profile', { id: 'saved', cwd: '/project folder' })
})

it('maps theme extension commands to Tauri IPC handlers', async () => {
  const invoke = vi.fn(async () => undefined)
  const themes = createTauriThemes(invoke as never)
  await themes.catalog()
  await themes.list()
  await themes.install('cherry-blossom-dark')
  await themes.importJson('{"schema":"shumora-theme/v1"}')
  await themes.remove('cherry-blossom-dark')
  expect(invoke.mock.calls).toEqual([
    ['theme_catalog'],
    ['theme_list'],
    ['theme_install', { spec: 'cherry-blossom-dark' }],
    ['theme_import_json', { raw: '{"schema":"shumora-theme/v1"}' }],
    ['theme_remove', { id: 'cherry-blossom-dark' }]
  ])
})
