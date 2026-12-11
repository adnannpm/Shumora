// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Provider } from '../src/renderer/src/Provider'
import { PackageDetails } from '../src/renderer/src/PackageDetails'
import type { PiPackage, PackageInstallation } from '../src/shared/packages'
afterEach(cleanup)
const item: PiPackage = { name: 'demo-tools', description: 'Tools', author: 'Demo', types: ['extension'], downloads: 10, version: '1.2.3' }
function setup() {
  window.packages = { status: vi.fn(async () => ({ configured: false, installed: false })) } as any
}
it.each([false, true])('keeps package details read-only (installed: %s)', async installed => {
  setup()
  window.packages.status = vi.fn(async () => ({ configured: installed, installed, installedVersion: '1.0.0' }))
  render(<Provider><PackageDetails item={item} onBack={() => {}} /></Provider>)
  const toolbar = screen.getByRole('banner')
  expect(within(toolbar).getByRole('button', { name: 'Back to packages' })).toBeTruthy()
  expect(within(toolbar).getByRole('heading', { name: item.name })).toBeTruthy()
  expect(screen.getByText('DE')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'npm' }).getAttribute('rel')).toContain('noopener')
  const footer = screen.getByRole('contentinfo', { name: 'Package actions' })
  await within(footer).findByText(installed ? 'Installed · 1.0.0 · Personal Pi scope' : 'Not installed · Personal Pi scope')
  expect(screen.queryByRole('button', { name: /^(Install for Pi|Copy install command|Update|Repair installation|Uninstall)$/ })).toBeNull()
  expect(screen.queryByRole('log')).toBeNull()
  fireEvent.click(within(toolbar).getByRole('button', { name: 'Refresh installation status' }))
  await waitFor(() => expect(window.packages.status).toHaveBeenCalledTimes(2))
})
it('retains the preview slot when detail media fails', async () => {
  setup()
  render(<Provider><PackageDetails item={{ ...item, thumbnail: 'https://images.example.com/demo.png' }} onBack={() => {}} /></Provider>)
  fireEvent.error(screen.getByRole('img', { name: `${item.name} preview` }))
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText('DE').parentElement?.className).toContain('package-preview-detail')
})
it('ignores stale installation responses when changing package identity', async () => {
  setup()
  let resolveOld!: (value: PackageInstallation) => void
  window.packages.status = vi.fn((name: string) => name === item.name ? new Promise<PackageInstallation>(resolve => { resolveOld = resolve }) : Promise.resolve({ configured: false, installed: false }))
  const view = render(<Provider><PackageDetails item={item} onBack={() => {}} /></Provider>)
  view.rerender(<Provider><PackageDetails item={{ ...item, name: 'other-package' }} onBack={() => {}} /></Provider>)
  await screen.findByText('Not installed · Personal Pi scope')
  await act(async () => resolveOld({ configured: true, installed: true, installedVersion: '0.0.1' }))
  expect(screen.getByText('Not installed · Personal Pi scope')).toBeTruthy()
})
