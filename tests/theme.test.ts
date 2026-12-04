import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { terminalTheme, resolveTerminalAppearance } from '../src/renderer/src/theme'
it('keeps the terminal on Tokyo Night and JetBrains Mono while respecting the configured text size', () => {
  const custom = resolveTerminalAppearance({ colors: { background: '#eeeeee', foreground: '#111111' }, fontFamilies: ['DejaVu Sans Mono'], fontSizePoints: 13.5 })
  expect(custom.fontFamily).toBe('"JetBrains Mono Variable", "Shumora Nerd Symbols", monospace')
  expect(custom.fontSize).toBe(18)
  expect(custom.theme).toBe(terminalTheme)
  expect(terminalTheme).toMatchObject({ background: '#1a1b26', foreground: '#c0caf5', red: '#f7768e', green: '#9ece6a' })
  expect(resolveTerminalAppearance().fontSize).toBe(16)
})

it('uses application theme colors for 9router button and tab hover states', () => {
  const css = readFileSync('src/renderer/src/style.css', 'utf8')
  expect(css).toContain('.router-dashboard button:hover:not(:disabled)')
  expect(css).toContain('.router-dashboard button[data-selected]')
  const hover = css.match(/\.router-dashboard button:hover:not\(:disabled\)\s*\{([^}]+)\}/)?.[1]
  expect(hover).toContain('background: var(--selected)')
  expect(hover).toContain('color: var(--selected-text)')
})
it('fills the service logs panel and wraps long output without horizontal scrolling', () => {
  const css = readFileSync('src/renderer/src/style.css', 'utf8')
  expect(css).toContain('.router-dashboard .router-logs-panel[data-state=open]')
  const log = css.match(/\.router-logs-panel \.plugin-output-log\s*\{([^}]+)\}/)?.[1]
  expect(log).toContain('flex: 1')
  expect(log).toContain('height: auto')
  expect(log).toContain('overflow-x: hidden')
  expect(log).toContain('white-space: pre-wrap')
})
it('defaults the desktop and renderer to light mode with Shumora branding', () => {
  expect(readFileSync('src/renderer/src/design-system.css', 'utf8')).toContain('color-scheme: light')
  expect(JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.windows[0].title).toBe('Shumora')
  expect(readFileSync('src/renderer/index.html', 'utf8')).toContain('<title>Shumora</title>')
})
