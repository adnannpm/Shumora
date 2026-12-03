import type { ITheme } from 'ghostty-web'

// Match the native Ghostty defaults, independent of the application theme.
export const terminalTheme = {
  background: '#282c34', foreground: '#ffffff', cursor: '#ffffff', cursorAccent: '#282c34',
  selectionBackground: '#ffffff', selectionForeground: '#282c34',
  black: '#1d1f21', red: '#cc6666', green: '#b5bd68', yellow: '#f0c674',
  blue: '#81a2be', magenta: '#b294bb', cyan: '#8abeb7', white: '#c5c8c6',
  brightBlack: '#666666', brightRed: '#d54e53', brightGreen: '#b9ca4a', brightYellow: '#e7c547',
  brightBlue: '#7aa6da', brightMagenta: '#c397d8', brightCyan: '#70c0b1', brightWhite: '#eaeaea'
} satisfies ITheme

export interface LocalTerminalAppearance {
  colors: Partial<ITheme>
  fontFamilies: string[]
  fontSizePoints?: number | null
}

export function resolveTerminalAppearance(local?: LocalTerminalAppearance) {
  const colors = local?.colors
  const background = colors?.background ?? terminalTheme.background
  const foreground = colors?.foreground ?? terminalTheme.foreground
  // Ghostty uses points; Ghostty Web expects CSS pixels.
  return {
    theme: {
      ...terminalTheme, cursor: foreground, cursorAccent: background,
      selectionBackground: foreground, selectionForeground: background, ...colors
    },
    fontSize: Math.round((local?.fontSizePoints ?? 12) * 96 / 72),
    fontFamily: [...(local?.fontFamilies ?? []), 'JetBrains Mono'].map(name => `"${name}"`).concat('monospace').join(', ')
  }
}

export const terminalFonts = ['JetBrains Mono', 'DejaVu Sans Mono', 'Menlo', 'Consolas'] as const
export const terminalSizes = [10, 12, 14, 16, 18, 20, 24] as const
// Apply display palettes to the entire canvas, including true-color applications.
// Ghostty Web 0.4 resolves cell colors inside WASM when the terminal is created.
export const displayPalettes = {
  'Follow local Ghostty': 'none',
  'Grayscale': 'grayscale(1)',
  'Amber': 'grayscale(1) sepia(1) saturate(4)'
} as const
export interface TerminalPreferences {
  font: string
  size: number
  palette: keyof typeof displayPalettes
}
export const terminalDefaults: TerminalPreferences = { font: '', size: 0, palette: 'Follow local Ghostty' }
const storageKey = 'shumora.terminal-appearance'

export function readTerminalPreferences(): TerminalPreferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    return {
      font: terminalFonts.some(font => font === saved?.font) ? saved.font : '',
      size: terminalSizes.some(size => size === saved?.size) ? saved.size : 0,
      palette: Object.hasOwn(displayPalettes, saved?.palette) ? saved.palette : terminalDefaults.palette
    }
  } catch { return terminalDefaults }
}

let preferences = readTerminalPreferences()
let localAppearance: LocalTerminalAppearance | undefined
function resolve() {
  const base = resolveTerminalAppearance(localAppearance)
  return {
    ...base,
    fontFamily: preferences.font ? `"${preferences.font}", ${base.fontFamily}` : base.fontFamily,
    fontSize: preferences.size || base.fontSize,
    filter: displayPalettes[preferences.palette]
  }
}
let appearance = resolve()
const listeners = new Set<() => void>()
export const getTerminalAppearance = () => appearance
export const getTerminalPreferences = () => preferences
export function subscribeTerminalAppearance(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function publish() {
  appearance = resolve()
  document.documentElement.style.setProperty('--terminal-background', appearance.theme.background)
  listeners.forEach(listener => listener())
}
export function setTerminalPreferences(next: TerminalPreferences) {
  preferences = next
  try { window.localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Keep session preferences. */ }
  publish()
}
export function applyLocalTerminalAppearance(local: LocalTerminalAppearance) {
  localAppearance = local
  publish()
}
