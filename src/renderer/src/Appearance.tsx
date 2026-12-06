import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
export type AppTheme = 'light' | 'dark' | 'default-terminal' | 'auto'
const AppearanceContext = createContext<{ theme: AppTheme; setTheme: (theme: AppTheme) => void } | null>(null)
function isAppTheme(value: string | null): value is AppTheme {
  return value === 'light' || value === 'dark' || value === 'default-terminal' || value === 'auto'
}
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<AppTheme>(() => {
    try {
      const saved = window.localStorage.getItem('shumora.theme')
      return isAppTheme(saved) ? saved : 'light'
    } catch { return 'light' }
  })
  useEffect(() => {
    const root = document.documentElement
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
  }, [theme])
  return <AppearanceContext.Provider value={{ theme, setTheme }}>{children}</AppearanceContext.Provider>
}
export function useAppearance() {
  const value = useContext(AppearanceContext)
  if (!value) throw new Error('AppearanceProvider is required')
  return value
}
