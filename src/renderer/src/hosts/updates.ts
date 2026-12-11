import { getVersion } from '@tauri-apps/api/app'
import type { UpdatesAPI } from '../../../shared/updates'
import type { WorkspaceAPI } from '../../../shared/types'
import { createUpdateController, percentFromProgress, type AvailableUpdate } from '../update-host'

// The updater and process plugins stay out of the eager bundle: browser-only
// smoke pages never load them, and a missing plugin surfaces as a clear error.
async function loadUpdate(): Promise<AvailableUpdate | null> {
  const { check } = await import('@tauri-apps/plugin-updater')
  const update = await check()
  if (!update) return null
  let received = 0
  let contentLength: number | undefined
  return {
    version: update.version,
    notes: update.body ?? '',
    async download(report) {
      let last = -1
      await update.download(event => {
        if (event.event === 'Started') {
          received = 0
          contentLength = event.data.contentLength
          return
        }
        if (event.event !== 'Progress') return
        received += event.data.chunkLength
        const percent = percentFromProgress(contentLength, received)
        if (percent === undefined || percent === last) return
        last = percent
        report(percent)
      })
      report(100)
    },
    install: () => update.install(),
    close: async () => { await update.close() }
  }
}

export function createTauriUpdates(workspace: WorkspaceAPI, version: string): UpdatesAPI {
  // macOS updates need a Developer ID signature for Gatekeeper to accept the
  // replaced bundle, so offer a clear manual path instead of a broken install.
  if (/Mac/i.test(navigator.platform || navigator.userAgent)) {
    return {
      status: async () => ({ status: 'unsupported', currentVersion: version, reason: 'Automatic installation on macOS requires a signed release. Download new versions manually.' }),
      onState: () => () => {},
      check: async () => { throw new Error('Automatic installation on macOS requires a signed release. Download new versions manually.') },
      download: async () => { throw new Error('Automatic installation on macOS requires a signed release. Download new versions manually.') },
      install: async () => { throw new Error('Automatic installation on macOS requires a signed release. Download new versions manually.') }
    }
  }
  return createUpdateController({
    check: loadUpdate,
    async relaunch() {
      const { relaunch } = await import('@tauri-apps/plugin-process')
      await relaunch()
    },
    async stopSessions() {
      const sessions = await workspace.list()
      for (const session of sessions) {
        if (session.status === 'running') await workspace.stop(session.id)
      }
    }
  }, version)
}

export async function installedVersion() {
  try {
    return await getVersion()
  } catch {
    return (await import('../release-data')).releaseVersion
  }
}
