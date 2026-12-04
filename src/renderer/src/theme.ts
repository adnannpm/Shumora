import type { ITheme } from 'ghostty-web'

// The terminal keeps Tokyo Night even when the surrounding chrome is Catppuccin.
// Ghostty Web 0.4 cannot repaint the WASM ANSI palette at runtime.
export const terminalTheme = {
  background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', cursorAccent: '#1a1b26',
  selectionBackground: '#283457', selectionForeground: '#c0caf5',
  black: '#15161e', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68',
  blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
  brightBlack: '#414868', brightRed: '#f7768e', brightGreen: '#9ece6a', brightYellow: '#e0af68',
  brightBlue: '#7aa2f7', brightMagenta: '#bb9af7', brightCyan: '#7dcfff', brightWhite: '#c0caf5'
} satisfies ITheme

export interface LocalTerminalAppearance {
  colors: Partial<ITheme>
  fontFamilies: string[]
  fontSizePoints?: number | null
}

export const terminalFonts = ['JetBrains Mono', 'Geist Mono'] as const
export const terminalSizes = [10, 12, 14, 16, 18, 20, 24] as const
export interface TerminalPreferences {
  font: typeof terminalFonts[number]
  size: number
}
export const terminalDefaults: TerminalPreferences = { font: terminalFonts[0], size: 0 }
const storageKey = 'shumora.terminal-appearance'

export function resolveTerminalAppearance(local?: LocalTerminalAppearance, preferences = terminalDefaults) {
  return {
    theme: terminalTheme,
    // Ghostty uses points; Ghostty Web expects CSS pixels.
    fontSize: preferences.size || Math.round((local?.fontSizePoints ?? 12) * 96 / 72),
    fontFamily: `"${preferences.font} Variable", "Shumora Nerd Symbols", monospace`
  }
}

function normalizePreferences(saved?: { font?: unknown; size?: unknown } | null): TerminalPreferences {
  return {
    font: terminalFonts.find(font => font === saved?.font) ?? terminalDefaults.font,
    size: terminalSizes.find(size => size === saved?.size) ?? terminalDefaults.size
  }
}

export function readTerminalPreferences(): TerminalPreferences {
  try { return normalizePreferences(JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')) }
  catch { return terminalDefaults }
}

let preferences = readTerminalPreferences()
let localAppearance: LocalTerminalAppearance | undefined
let appearance = resolveTerminalAppearance(localAppearance, preferences)
const listeners = new Set<() => void>()
export const getTerminalAppearance = () => appearance
export const getTerminalPreferences = () => preferences
export function subscribeTerminalAppearance(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function publish() {
  appearance = resolveTerminalAppearance(localAppearance, preferences)
  document.documentElement.style.setProperty('--terminal-background', terminalTheme.background)
  listeners.forEach(listener => listener())
}
export function setTerminalPreferences(next: TerminalPreferences) {
  preferences = normalizePreferences(next)
  try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)) } catch { /* Keep session preferences. */ }
  publish()
}
export function applyLocalTerminalAppearance(local: LocalTerminalAppearance) {
  localAppearance = local
  publish()
}
