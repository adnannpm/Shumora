import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { ThemeManifest } from '../../shared/themes'

export type AppTheme = 'light' | 'dark' | 'default-terminal' | 'auto'

export function isAppTheme(value: unknown): value is AppTheme {
  return value === 'light' || value === 'dark' || value === 'default-terminal' || value === 'auto'
}

const CUSTOM_THEME_KEY = 'shumora.custom-theme'
const CUSTOM_CSS_VARS = [
  '--background0', '--background1', '--background2', '--background3',
  '--foreground0', '--foreground1', '--foreground2',
  '--surface', '--sidebar', '--canvas', '--line', '--text', '--muted',
  '--accent', '--accent-contrast', '--focus', '--focus-bg',
  '--selected', '--selected-text', '--danger', '--success', '--warning'
] as const

interface AppearanceContextValue {
  theme: AppTheme
  setTheme: (theme: AppTheme) => void
  installedThemes: ThemeManifest[]
  activeCustomThemeId: string | null
  selectCustomTheme: (id: string | null) => void
  refreshThemes: () => Promise<ThemeManifest[]>
  installTheme: (spec: string) => Promise<ThemeManifest>
  importThemeJson: (raw: string) => Promise<ThemeManifest>
  removeTheme: (id: string) => Promise<void>
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null)

function clearCustomThemeVars(root: HTMLElement) {
  for (const name of CUSTOM_CSS_VARS) root.style.removeProperty(name)
  delete root.dataset.customTheme
}

function applyCustomThemeVars(root: HTMLElement, custom: ThemeManifest) {
  const { colors } = custom
  const isDark = custom.mode === 'dark'
  root.classList.toggle('dark', isDark)
  root.classList.toggle('light', !isDark)
  root.dataset.webtuiTheme = isDark ? 'tokyo-night' : 'catppuccin-latte'
  root.dataset.customTheme = custom.id
  root.style.colorScheme = custom.mode
  root.style.setProperty('--background0', colors.surface)
  root.style.setProperty('--background1', colors.sidebar)
  root.style.setProperty('--background2', colors.canvas)
  root.style.setProperty('--background3', colors.line)
  root.style.setProperty('--foreground0', colors.text)
  root.style.setProperty('--foreground1', colors.text)
  root.style.setProperty('--foreground2', colors.muted)
  root.style.setProperty('--surface', colors.surface)
  root.style.setProperty('--sidebar', colors.sidebar)
  root.style.setProperty('--canvas', colors.canvas)
  root.style.setProperty('--line', colors.line)
  root.style.setProperty('--text', colors.text)
  root.style.setProperty('--muted', colors.muted)
  root.style.setProperty('--accent', colors.accent)
  root.style.setProperty('--accent-contrast', colors.accentContrast)
  root.style.setProperty('--focus', colors.focus)
  root.style.setProperty('--focus-bg', `color-mix(in srgb, ${colors.focus} 15%, ${colors.surface})`)
  root.style.setProperty('--selected', colors.selected)
  root.style.setProperty('--selected-text', colors.selectedText)
  root.style.setProperty('--danger', colors.danger)
  root.style.setProperty('--success', colors.success)
  root.style.setProperty('--warning', colors.warning)
}
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [theme, setBuiltInTheme] = useState<AppTheme>(() => {
    try {
      const saved = window.localStorage.getItem('shumora.theme')
      return isAppTheme(saved) ? saved : 'light'
    } catch { return 'light' }
  })
  const [activeCustomThemeId, setActiveCustomThemeId] = useState<string | null>(() => {
    try {
      const saved = window.localStorage.getItem(CUSTOM_THEME_KEY)
      return saved && saved.trim() ? saved.trim() : null
    } catch { return null }
  })
  const [installedThemes, setInstalledThemes] = useState<ThemeManifest[]>([])

  const persistCustomId = useCallback((id: string | null) => {
    try {
      if (id) window.localStorage.setItem(CUSTOM_THEME_KEY, id)
      else window.localStorage.removeItem(CUSTOM_THEME_KEY)
    } catch { /* Theme remains usable if storage is unavailable. */ }
  }, [])

  const setTheme = useCallback((next: AppTheme) => {
    setBuiltInTheme(next)
    setActiveCustomThemeId(null)
    persistCustomId(null)
  }, [persistCustomId])

  const selectCustomTheme = useCallback((id: string | null) => {
    setActiveCustomThemeId(id)
    persistCustomId(id)
  }, [persistCustomId])

  const refreshThemes = useCallback(async () => {
    if (!window.themes) return []
    try {
      const list = await window.themes.list()
      setInstalledThemes(list)
      setActiveCustomThemeId(current => {
        if (current && !list.some(item => item.id === current)) {
          persistCustomId(null)
          return null
        }
        return current
      })
      return list
    } catch {
      return []
    }
  }, [persistCustomId])

  const installTheme = useCallback(async (spec: string) => {
    if (!window.themes) throw new Error('Theme extensions are not available in this environment.')
    const installed = await window.themes.install(spec)
    await refreshThemes()
    return installed
  }, [refreshThemes])

  const importThemeJson = useCallback(async (raw: string) => {
    if (!window.themes) throw new Error('Theme extensions are not available in this environment.')
    const installed = await window.themes.importJson(raw)
    await refreshThemes()
    return installed
  }, [refreshThemes])

  const removeTheme = useCallback(async (id: string) => {
    if (!window.themes) throw new Error('Theme extensions are not available in this environment.')
    await window.themes.remove(id)
    setActiveCustomThemeId(current => {
      if (current === id) {
        persistCustomId(null)
        return null
      }
      return current
    })
    await refreshThemes()
  }, [persistCustomId, refreshThemes])

  useEffect(() => {
    void refreshThemes()
  }, [refreshThemes])

  const activeCustomTheme = activeCustomThemeId
    ? installedThemes.find(item => item.id === activeCustomThemeId) ?? null
    : null

  useEffect(() => {
    const root = document.documentElement
    if (activeCustomTheme) {
      applyCustomThemeVars(root, activeCustomTheme)
      return () => { clearCustomThemeVars(root) }
    }

    clearCustomThemeVars(root)
    const media = theme === 'auto' ? window.matchMedia?.('(prefers-color-scheme: dark)') : null
    let nativeDark: boolean | undefined
    let alive = true, changed = false
    const applyTheme = () => {
      const resolved = theme === 'auto' ? ((nativeDark ?? media?.matches) ? 'dark' : 'light') : theme
      const isDark = resolved === 'dark' || resolved === 'default-terminal'
      root.classList.toggle('dark', isDark); root.classList.toggle('light', !isDark)
      root.dataset.webtuiTheme = resolved === 'default-terminal' ? 'default-terminal' : resolved === 'dark' ? 'tokyo-night' : 'catppuccin-latte'
      root.style.colorScheme = isDark ? 'dark' : 'light'
    }
    applyTheme()
    media?.addEventListener('change', applyTheme)
    const native = theme === 'auto' ? window.appearance : undefined
    const unsubscribe = native?.onSystemTheme(dark => {
      if (!alive) return
      changed = true; nativeDark = dark; applyTheme()
    })
    void native?.systemDark().then(dark => {
      if (alive && !changed) { nativeDark = dark; applyTheme() }
    }).catch(() => { /* Media query remains the fallback for older bridges. */ })
    try { window.localStorage.setItem('shumora.theme', theme) } catch { /* Theme remains usable if storage is unavailable. */ }
    return () => { alive = false; unsubscribe?.(); media?.removeEventListener('change', applyTheme) }
  }, [theme, activeCustomTheme])

  return (
    <AppearanceContext.Provider
      value={{
        theme,
        setTheme,
        installedThemes,
        activeCustomThemeId: activeCustomTheme?.id ?? null,
        selectCustomTheme,
        refreshThemes,
        installTheme,
        importThemeJson,
        removeTheme
      }}
    >
      {children}
    </AppearanceContext.Provider>
  )
}

export function useAppearance() {
  const value = useContext(AppearanceContext)
  if (!value) throw new Error('AppearanceProvider is required')
  return value
}
