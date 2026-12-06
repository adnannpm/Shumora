// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
beforeEach(() => {
  const storage = new JSDOM('', { url: 'https://shumora.test' }).window.localStorage
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })
})
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from '../src/renderer/src/Provider'
import { Settings } from '../src/renderer/src/Settings'
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); document.documentElement.classList.remove('dark', 'light') })
it('switches and persists app theme, restores it on remount, and keeps terminal preference separate', () => {
  const view = render(<Provider><Settings /></Provider>)
  expect(screen.getByRole('radio', { name: 'Catppuccin' }).getAttribute('aria-checked')).toBe('true')
  expect(document.documentElement.dataset.webtuiTheme).toBe('catppuccin-latte')
  fireEvent.click(screen.getByRole('radio', { name: 'Tokyo Night' }))
  expect(document.documentElement.dataset.webtuiTheme).toBe('tokyo-night')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(window.localStorage.getItem('shumora.theme')).toBe('dark')
  view.unmount(); render(<Provider><Settings /></Provider>)
  expect(screen.getByRole('radio', { name: 'Tokyo Night' }).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Workspace' }))
  expect(screen.getByText('Tokyo Night', { selector: 'dd' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'About & Updates' }))
  expect(screen.getByRole('heading', { name: 'About & Updates' })).toBeTruthy()
})
it('shows supported Tauri settings without offering unported notifications or updates', () => {
  render(<Provider><Settings tauriPreview /></Provider>)
  expect(screen.getByRole('radio', { name: 'Tokyo Night' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Workspace' }))
  expect(screen.getByRole('button', { name: 'Check now' })).toBeTruthy()
  expect(screen.queryByRole('checkbox', { name: 'Agent notifications' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Storage' }))
  expect(screen.getByRole('heading', { name: 'Safe-to-clean cache' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'About & Updates' }))
  expect(screen.getByText('Automatic updates are not available yet.')).toBeTruthy()
})
it('groups settings into consistent pages including Storage with troubleshooting inside Workspace', () => {
  const view = render(<Provider><Settings /></Provider>)
  const nav = screen.getByRole('navigation', { name: 'Settings sections' })
  expect([...nav.querySelectorAll('button')].map(button => button.textContent)).toEqual(['General', 'Workspace', 'Storage', 'About & Updates'])
  const content = view.container.querySelector('.settings-content')!
  for (const name of ['General', 'Workspace', 'About & Updates']) {
    fireEvent.click(screen.getByRole('button', { name }))
    expect(content.classList.contains('settings-content-wide')).toBe(true)
    expect(content.querySelectorAll('h2')).toHaveLength(1)
  }
  fireEvent.click(screen.getByRole('button', { name: 'Workspace' }))
  expect(screen.getByRole('button', { name: 'Check now' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Check terminal' })).toBeTruthy()
})
it('links to the GitHub repository and official website from About', () => {
  render(<Provider><Settings /></Provider>)
  fireEvent.click(screen.getByRole('button', { name: 'About & Updates' }))
  const repo = screen.getByRole('link', { name: 'Repository' })
  const website = screen.getByRole('link', { name: 'Website' })
  expect(repo.getAttribute('href')).toBe('https://github.com/adnannpm/Shumora')
  expect(website.getAttribute('href')).toBe('https://www.shumora.my.id/')
  for (const link of [repo, website]) {
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(link.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
  }
})
function mockSystemTheme(dark: boolean) {
  const changes = new EventTarget()
  const media = Object.assign(changes, { matches: dark, media: '(prefers-color-scheme: dark)' })
  vi.stubGlobal('matchMedia', (query: string) => {
    expect(query).toBe('(prefers-color-scheme: dark)')
    return media
  })
  return (matches: boolean) => act(() => {
    media.matches = matches
    media.dispatchEvent(Object.assign(new Event('change'), { matches }))
  })
}
it('auto follows OS changes, persists the preference, and restores it on remount', () => {
  const changeSystemTheme = mockSystemTheme(true)
  const view = render(<Provider><Settings /></Provider>)
  fireEvent.click(screen.getByRole('radio', { name: 'Auto' }))
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(document.documentElement.style.colorScheme).toBe('dark')
  expect(window.localStorage.getItem('shumora.theme')).toBe('auto')
  changeSystemTheme(false)
  expect(document.documentElement.classList.contains('light')).toBe(true)
  expect(document.documentElement.classList.contains('dark')).toBe(false)
  expect(document.documentElement.style.colorScheme).toBe('light')
  expect(screen.getByRole('radio', { name: 'Auto' }).getAttribute('aria-checked')).toBe('true')
  view.unmount()
  changeSystemTheme(true)
  render(<Provider><Settings /></Provider>)
  expect(screen.getByRole('radio', { name: 'Auto' }).getAttribute('aria-checked')).toBe('true')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
})
it('manual themes ignore OS changes after leaving auto', () => {
  const changeSystemTheme = mockSystemTheme(true)
  render(<Provider><Settings /></Provider>)
  fireEvent.click(screen.getByRole('radio', { name: 'Auto' }))
  fireEvent.click(screen.getByRole('radio', { name: 'Catppuccin' }))
  changeSystemTheme(false)
  changeSystemTheme(true)
  expect(document.documentElement.classList.contains('light')).toBe(true)
  fireEvent.click(screen.getByRole('radio', { name: 'Tokyo Night' }))
  changeSystemTheme(false)
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(window.localStorage.getItem('shumora.theme')).toBe('dark')
  fireEvent.click(screen.getByRole('radio', { name: 'Default Terminal' }))
  changeSystemTheme(false)
  changeSystemTheme(true)
  expect(document.documentElement.dataset.webtuiTheme).toBe('default-terminal')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(document.documentElement.classList.contains('light')).toBe(false)
  expect(document.documentElement.style.colorScheme).toBe('dark')
  expect(window.localStorage.getItem('shumora.theme')).toBe('default-terminal')
})
it('persists and restores the Default Terminal theme with its swatch', () => {
  const view = render(<Provider><Settings /></Provider>)
  const terminalRadio = screen.getByRole('radio', { name: 'Default Terminal' })
  expect(terminalRadio.querySelector('.theme-swatch')?.getAttribute('data-webtui-theme')).toBe('default-terminal')
  fireEvent.click(terminalRadio)
  expect(document.documentElement.dataset.webtuiTheme).toBe('default-terminal')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(document.documentElement.style.colorScheme).toBe('dark')
  expect(window.localStorage.getItem('shumora.theme')).toBe('default-terminal')
  view.unmount()
  render(<Provider><Settings /></Provider>)
  expect(screen.getByRole('radio', { name: 'Default Terminal' }).getAttribute('aria-checked')).toBe('true')
  expect(document.documentElement.dataset.webtuiTheme).toBe('default-terminal')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
})
it('navigates all four theme options with arrow keys and Home/End', () => {
  mockSystemTheme(false)
  render(<Provider><Settings /></Provider>)
  const light = screen.getByRole('radio', { name: 'Catppuccin' })
  const dark = screen.getByRole('radio', { name: 'Tokyo Night' })
  const terminal = screen.getByRole('radio', { name: 'Default Terminal' })
  const auto = screen.getByRole('radio', { name: 'Auto' })
  for (const [from, key, to] of [
    [light, 'ArrowRight', dark],
    [dark, 'ArrowRight', terminal],
    [terminal, 'ArrowDown', auto],
    [auto, 'ArrowRight', light],
    [light, 'ArrowLeft', auto],
    [auto, 'ArrowUp', terminal],
    [terminal, 'ArrowLeft', dark],
    [dark, 'End', auto],
    [auto, 'Home', light]
  ] as const) {
    fireEvent.keyDown(from, { key })
    expect(document.activeElement).toBe(to)
    expect(to.getAttribute('aria-checked')).toBe('true')
    expect(to.tabIndex).toBe(0)
  }
})
it('falls back to light for invalid stored theme', () => {
  window.localStorage.setItem('shumora.theme', 'unknown')
  render(<Provider><Settings /></Provider>)
  expect(screen.getByRole('radio', { name: 'Catppuccin' }).getAttribute('aria-checked')).toBe('true')
})

it('saves terminal typography independently and resets to project defaults', async () => {
  const { readTerminalPreferences, terminalDefaults } = await import('../src/renderer/src/theme')
  render(<Provider><Settings /></Provider>)
  fireEvent.click(screen.getByRole('button', { name: 'Workspace' }))
  const font = screen.getByRole('combobox', { name: 'Font family' })
  fireEvent.click(font)
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['JetBrains Mono', 'Geist Mono'])
  fireEvent.click(screen.getByRole('option', { name: 'Geist Mono' }))
  fireEvent.click(screen.getByRole('combobox', { name: 'Font size' }))
  fireEvent.click(screen.getByRole('option', { name: '24 px' }))
  expect(readTerminalPreferences()).toEqual({ font: 'Geist Mono', size: 24 })
  expect(screen.getByLabelText('Terminal preview').style.fontFamily).toMatch(/Geist Mono.*monospace/)
  expect(window.localStorage.getItem('shumora.theme')).toBe('light')
  fireEvent.click(screen.getByRole('button', { name: 'Reset terminal appearance' }))
  expect(readTerminalPreferences()).toEqual(terminalDefaults)
})
