// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from '../src/renderer/src/Provider'
import { Library } from '../src/renderer/src/Library'
import { Settings } from '../src/renderer/src/Settings'
import type { ThemeManifest, ThemeRegistry } from '../src/shared/themes'

const cherryDark: ThemeManifest = {
  schema: 'shumora-theme/v1',
  id: 'cherry-blossom-dark',
  name: 'Cherry Blossom Dark',
  version: '1.0.0',
  author: 'nescryo',
  description: 'Soft Yozakura twilight plum palette.',
  mode: 'dark',
  colors: {
    surface: '#1d161b',
    sidebar: '#161015',
    canvas: '#271e25',
    line: '#433340',
    text: '#f6ecf0',
    muted: '#bfa8b4',
    accent: '#f29cb8',
    accentContrast: '#1d161b',
    focus: '#f7b7cd',
    selected: '#3a2835',
    selectedText: '#fceef3',
    danger: '#f2798f',
    success: '#8fd1a6',
    warning: '#f0c47a'
  }
}

const cherryLight: ThemeManifest = {
  schema: 'shumora-theme/v1',
  id: 'cherry-blossom-light',
  name: 'Cherry Blossom Light',
  version: '1.0.0',
  author: 'nescryo',
  description: 'Warm Hanami blossom paper palette.',
  mode: 'light',
  colors: {
    surface: '#fdf7f9',
    sidebar: '#f6ebf0',
    canvas: '#f0e0e7',
    line: '#d6bac6',
    text: '#2f1f28',
    muted: '#6c515f',
    accent: '#be3c6b',
    accentContrast: '#fdf7f9',
    focus: '#9d2d57',
    selected: '#ebd1dc',
    selectedText: '#2f1f28',
    danger: '#c1304b',
    success: '#2c7852',
    warning: '#996012'
  }
}

const sampleRegistry: ThemeRegistry = {
  schema: 'shumora-theme-registry/v1',
  themes: [
    {
      id: cherryDark.id,
      name: cherryDark.name,
      version: cherryDark.version,
      author: cherryDark.author,
      mode: 'dark',
      description: cherryDark.description,
      repository: 'nescryo/shumora-theme-cherry-blossom',
      ref: 'v1.0.0',
      manifest: 'themes/cherry-blossom-dark.toml',
      tags: ['sakura', 'cherry-blossom', 'dark'],
      preview: {
        surface: cherryDark.colors.surface,
        sidebar: cherryDark.colors.sidebar,
        canvas: cherryDark.colors.canvas,
        accent: cherryDark.colors.accent,
        text: cherryDark.colors.text
      },
      installed: false
    },
    {
      id: cherryLight.id,
      name: cherryLight.name,
      version: cherryLight.version,
      author: cherryLight.author,
      mode: 'light',
      description: cherryLight.description,
      repository: 'nescryo/shumora-theme-cherry-blossom',
      ref: 'v1.0.0',
      manifest: 'themes/cherry-blossom-light.toml',
      tags: ['sakura', 'cherry-blossom', 'light'],
      preview: {
        surface: cherryLight.colors.surface,
        sidebar: cherryLight.colors.sidebar,
        canvas: cherryLight.colors.canvas,
        accent: cherryLight.colors.accent,
        text: cherryLight.colors.text
      },
      installed: false
    }
  ]
}

beforeEach(() => {
  const storage = new JSDOM('', { url: 'https://shumora.test' }).window.localStorage
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete window.themes
  window.localStorage.clear()
  document.documentElement.removeAttribute('style')
  document.documentElement.classList.remove('dark', 'light')
  delete document.documentElement.dataset.customTheme
})

it('browses registry, installs without applying globally, activates, and rolls back on removal', async () => {
  let installed: ThemeManifest[] = []
  window.themes = {
    catalog: vi.fn(async () => ({
      ...sampleRegistry,
      themes: sampleRegistry.themes.map(entry => ({
        ...entry,
        installed: installed.some(item => item.id === entry.id)
      }))
    })),
    list: vi.fn(async () => [...installed]),
    install: vi.fn(async (spec: string) => {
      const target = spec === cherryLight.id ? cherryLight : cherryDark
      installed = [...installed.filter(item => item.id !== target.id), target]
      return target
    }),
    importToml: vi.fn(async () => cherryDark),
    remove: vi.fn(async (id: string) => {
      installed = installed.filter(item => item.id !== id)
      return true
    })
  }

  render(<Provider><Library /></Provider>)
  fireEvent.click(screen.getByRole('tab', { name: 'Themes' }))

  expect(await screen.findByText('Cherry Blossom Dark')).toBeTruthy()
  expect(screen.getByText('Cherry Blossom Light')).toBeTruthy()

  // Search by tag "sakura" and filter by mode
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search themes' }), { target: { value: 'sakura' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Theme mode' }), { target: { value: 'dark' } })
  expect(screen.getByText('Cherry Blossom Dark')).toBeTruthy()
  expect(screen.queryByText('Cherry Blossom Light')).toBeNull()

  // Install from catalog — must NOT apply globally until explicitly activated
  const catalogCard = screen.getByRole('region', { name: 'Theme catalog' })
  fireEvent.click(catalogCard.querySelector('button')!)
  await waitFor(() => expect(window.themes?.install).toHaveBeenCalledWith('cherry-blossom-dark'))
  expect(document.documentElement.dataset.customTheme).toBeUndefined()
  expect(document.documentElement.style.getPropertyValue('--surface')).toBe('')

  // Explicitly activate from Installed themes
  const installedSection = await screen.findByRole('region', { name: 'Installed themes' })
  const activateBtn = Array.from(installedSection.querySelectorAll('button')).find(btn => btn.textContent?.includes('Activate'))!
  fireEvent.click(activateBtn)

  await waitFor(() => expect(document.documentElement.dataset.customTheme).toBe('cherry-blossom-dark'))
  expect(document.documentElement.style.getPropertyValue('--surface')).toBe('#1d161b')
  expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#f29cb8')
  expect(document.documentElement.classList.contains('dark')).toBe(true)

  // Removing active custom theme rolls back all inline overrides cleanly
  const removeBtn = Array.from(installedSection.querySelectorAll('button')).find(btn => btn.textContent?.includes('Remove'))!
  fireEvent.click(removeBtn)
  await waitFor(() => expect(document.documentElement.dataset.customTheme).toBeUndefined())
  expect(document.documentElement.style.getPropertyValue('--surface')).toBe('')
  expect(document.documentElement.style.getPropertyValue('--accent')).toBe('')
})

it('imports only TOML files from the theme picker', async () => {
  const importTheme = vi.fn(async (_raw: string) => cherryDark)
  window.themes = {
    catalog: vi.fn(async () => ({ ...sampleRegistry, themes: [] })),
    list: vi.fn(async () => []),
    install: vi.fn(async () => cherryDark),
    importToml: importTheme,
    remove: vi.fn(async () => true)
  }
  render(<Provider><Library /></Provider>)
  fireEvent.click(screen.getByRole('tab', { name: 'Themes' }))
  const picker = await screen.findByLabelText<HTMLInputElement>('Import theme TOML')
  expect(picker.accept).toBe('.toml')
  const raw = 'schema = "shumora-theme/v1"'
  const read = vi.fn(async () => raw)
  fireEvent.change(picker, { target: { files: [{ name: 'legacy.json', size: raw.length, text: read }] } })
  expect(await screen.findByText('Choose a .toml theme file.')).toBeTruthy()
  expect(read).not.toHaveBeenCalled()
  expect(importTheme).not.toHaveBeenCalled()
  fireEvent.change(picker, { target: { files: [{ name: 'custom.toml', size: raw.length, text: read }] } })
  expect(await screen.findByText(/Imported theme: Cherry Blossom Dark/)).toBeTruthy()
  expect(importTheme).toHaveBeenCalledWith(raw)
  expect(document.documentElement.dataset.customTheme).toBeUndefined()
})

it('shows installed theme extensions in Settings and clears overrides when choosing built-in theme', async () => {
  window.themes = {
    catalog: vi.fn(async () => sampleRegistry),
    list: vi.fn(async () => [cherryLight]),
    install: vi.fn(async () => cherryLight),
    importToml: vi.fn(async () => cherryLight),
    remove: vi.fn(async () => true)
  }

  render(<Provider><Settings /></Provider>)
  const customRadio = await screen.findByRole('radio', { name: 'Cherry Blossom Light' })
  fireEvent.click(customRadio)

  await waitFor(() => expect(document.documentElement.dataset.customTheme).toBe('cherry-blossom-light'))
  expect(document.documentElement.style.getPropertyValue('--surface')).toBe('#fdf7f9')
  expect(customRadio.getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('radio', { name: 'Catppuccin' }).getAttribute('aria-checked')).toBe('false')

  // Switching back to built-in Tokyo Night clears custom overrides
  fireEvent.click(screen.getByRole('radio', { name: 'Tokyo Night' }))
  await waitFor(() => expect(document.documentElement.dataset.customTheme).toBeUndefined())
  expect(document.documentElement.style.getPropertyValue('--surface')).toBe('')
  expect(document.documentElement.dataset.webtuiTheme).toBe('tokyo-night')
})
