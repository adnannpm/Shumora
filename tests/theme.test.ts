import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { terminalTheme, resolveTerminalAppearance } from '../src/renderer/src/theme'
it('uses the desktop Ghostty default background, foreground and ANSI palette', () => {
  expect(terminalTheme.background).toBe('#282c34')
  expect(terminalTheme.foreground).toBe('#ffffff')
  const keys = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const
  expect(keys.map(key => terminalTheme[key])).toEqual([
    '#1d1f21', '#cc6666', '#b5bd68', '#f0c674', '#81a2be', '#b294bb', '#8abeb7', '#c5c8c6',
    '#666666', '#d54e53', '#b9ca4a', '#e7c547', '#7aa6da', '#c397d8', '#70c0b1', '#eaeaea'
  ])
})
it('applies local colors and font with per-value default fallbacks', () => {
  const custom = resolveTerminalAppearance({ colors: { background: '#eeeeee', foreground: '#111111', red: '#cc0011' }, fontFamilies: ['Noto Sans Mono CJK SC'], fontSizePoints: 13.5 })
  expect(custom.fontFamily).toBe('"Noto Sans Mono CJK SC", "JetBrains Mono", monospace')
  expect(custom.fontSize).toBe(18)
  expect(custom.theme).toMatchObject({ background: '#eeeeee', foreground: '#111111', cursor: '#111111', cursorAccent: '#eeeeee', selectionBackground: '#111111', selectionForeground: '#eeeeee', red: '#cc0011', green: '#b5bd68' })
  expect(resolveTerminalAppearance().theme).toEqual(terminalTheme)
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
  expect(readFileSync('src/renderer/src/style.css', 'utf8')).toContain('color-scheme: light')
  expect(JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.windows[0].title).toBe('Shumora')
  expect(readFileSync('src/renderer/index.html', 'utf8')).toContain('<title>Shumora</title>')
})
