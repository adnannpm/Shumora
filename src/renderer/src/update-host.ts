import type { UpdateState, UpdatesAPI } from '../../shared/updates'

export interface AvailableUpdate {
  version: string
  notes: string
  download(report: (percent: number) => void): Promise<void>
  install(): Promise<void>
  close(): Promise<void>
}

export interface UpdateDriver {
  check(): Promise<AvailableUpdate | null>
  relaunch(): Promise<void>
  stopSessions(): Promise<void>
}

const hidden = ['checking', 'downloading', 'installing']

// Tauri hands progress as byte counts; the UI only needs a bounded percentage.
export function percentFromProgress(contentLength: number | undefined, received: number) {
  if (!contentLength || contentLength <= 0) return undefined
  return Math.max(0, Math.min(100, Math.round((received / contentLength) * 100)))
}

export function createUpdateController(driver: UpdateDriver, currentVersion: string): UpdatesAPI {
  let state: UpdateState = { status: 'idle', currentVersion }
  let pending: AvailableUpdate | null = null
  const listeners = new Set<(state: UpdateState) => void>()

  const set = (change: Partial<UpdateState>) => {
    state = { ...state, ...change }
    for (const listener of listeners) listener({ ...state })
  }
  // The updater reports every non-2xx response with the same message, including
  // the window before the first updater manifest is published. Name both causes.
  const explain = (message: string) => /did not respond with a successful status code/i.test(message)
    ? 'No updater manifest is published yet, or the update service is unavailable.'
    : message
  const fail = (error: unknown) => set({ status: 'error', error: explain(error instanceof Error ? error.message : String(error)), percent: undefined })

  return {
    status: async () => ({ ...state }),
    onState(callback) {
      listeners.add(callback)
      return () => { listeners.delete(callback) }
    },
    async check() {
      if (hidden.includes(state.status)) return
      set({ status: 'checking', version: undefined, notes: undefined, error: undefined, percent: undefined })
      try {
        if (pending) { await pending.close(); pending = null }
        const update = await driver.check()
        if (!update) { set({ status: 'current' }); return }
        pending = update
        set({ status: 'available', version: update.version, notes: update.notes })
      } catch (error) {
        fail(error)
      }
    },
    async download() {
      if (state.status !== 'available' || !pending) throw new Error('Check for an available update first')
      set({ status: 'downloading', percent: 0, error: undefined })
      try {
        await pending.download(percent => set({ percent }))
        set({ status: 'downloaded', percent: 100 })
      } catch (error) {
        fail(error)
      }
    },
    async install() {
      if (state.status !== 'downloaded' || !pending) throw new Error('Download an update before installing')
      set({ status: 'installing' })
      try {
        // Managed terminals must shut down cleanly before the process restarts.
        await driver.stopSessions()
        await pending.install()
        await driver.relaunch()
      } catch (error) {
        fail(error)
      }
    }
  }
}
