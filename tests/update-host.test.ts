import { expect, it } from 'vitest'
import { createUpdateController, percentFromProgress, type AvailableUpdate, type UpdateDriver } from '../src/renderer/src/update-host'
import type { UpdateState } from '../src/shared/updates'

function driver(update: AvailableUpdate | null, calls: string[] = []): UpdateDriver {
  return {
    check: async () => { calls.push('check'); return update },
    relaunch: async () => { calls.push('relaunch') },
    stopSessions: async () => { calls.push('stopSessions') }
  }
}

function fakeUpdate(calls: string[], failDownload = false): AvailableUpdate {
  return {
    version: '2.1.0',
    notes: 'Fixes.',
    download: async report => {
      calls.push('download')
      if (failDownload) throw new Error('network down')
      report(40)
      report(100)
    },
    install: async () => { calls.push('install') },
    close: async () => { calls.push('close') }
  }
}

it('reports the installed version when no update is available', async () => {
  const calls: string[] = []
  const api = createUpdateController(driver(null, calls), '2.0.0')
  const seen: UpdateState[] = []
  api.onState(state => seen.push(state))
  await api.check()
  expect(await api.status()).toEqual({ status: 'current', currentVersion: '2.0.0' })
  expect(seen.map(state => state.status)).toEqual(['checking', 'current'])
  expect(calls).toEqual(['check'])
})

it('downloads with progress and installs only after the download finishes', async () => {
  const calls: string[] = []
  const api = createUpdateController(driver(fakeUpdate(calls), calls), '2.0.0')
  await api.check()
  expect(await api.status()).toMatchObject({ status: 'available', version: '2.1.0', notes: 'Fixes.' })
  await expect(api.install()).rejects.toThrow(/Download an update/)
  const seen: number[] = []
  api.onState(state => { if (state.percent !== undefined) seen.push(state.percent) })
  await api.download()
  expect(seen).toEqual(expect.arrayContaining([0, 40, 100]))
  expect(await api.status()).toMatchObject({ status: 'downloaded', percent: 100 })
  await api.install()
  expect(calls).toEqual(['check', 'download', 'stopSessions', 'install', 'relaunch'])
})

it('surfaces download failures without leaving the state stuck', async () => {
  const calls: string[] = []
  const api = createUpdateController(driver(fakeUpdate(calls, true), calls), '2.0.0')
  await api.check()
  await api.download()
  expect(await api.status()).toMatchObject({ status: 'error', error: 'network down' })
  expect((await api.status()).percent).toBeUndefined()
  await expect(api.install()).rejects.toThrow()
})

it('explains a missing updater manifest instead of repeating the transport error', async () => {
  const api = createUpdateController({
    check: async () => { throw new Error('update endpoint did not respond with a successful status code') },
    relaunch: async () => {},
    stopSessions: async () => {}
  }, '2.0.0')
  await api.check()
  expect(await api.status()).toMatchObject({ status: 'error', error: 'No updater manifest is published yet, or the update service is unavailable.' })
})

it('ignores a second check while one is running', async () => {
  let resolved = 0
  const slow: UpdateDriver = {
    check: async () => { resolved++; await new Promise(resolve => setTimeout(resolve, 5)); return null },
    relaunch: async () => {},
    stopSessions: async () => {}
  }
  const api = createUpdateController(slow, '2.0.0')
  await Promise.all([api.check(), api.check(), api.check()])
  expect(resolved).toBe(1)
})

it('keeps progress percentages bounded and skips unknown totals', () => {
  expect(percentFromProgress(undefined, 10)).toBeUndefined()
  expect(percentFromProgress(0, 10)).toBeUndefined()
  expect(percentFromProgress(1000, 250)).toBe(25)
  expect(percentFromProgress(1000, 2000)).toBe(100)
  expect(percentFromProgress(1000, -5)).toBe(0)
})
