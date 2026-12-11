import { ToolCacheSettings } from './ToolCacheSettings'
import { SavedTerminalOutputSettings } from './SavedTerminalOutputSettings'
import { TerminalAppearanceSettings } from './TerminalAppearanceSettings'
import { AppCheckbox } from './AppCheckbox'
import { AppSelect } from './AppSelect'
import { isLanguage, useLanguage } from './Language'
import { useEffect, useState } from 'react'
import { Button } from '@chakra-ui/react'
import { Check, Circle } from 'lucide-react'
import { useReleaseNotes } from './ReleaseNotes'
import { useAppearance } from './Appearance'
import { Updates } from './Updates'
import { Diagnostics } from './Diagnostics'
import { agentNotificationsEnabled, notificationPreferenceKey } from './agent-notification-policy'
import { WorkspacePreferencesSettings } from './WorkspacePreferencesSettings'
import { WorkspaceShortcutSettings, type WorkspaceShortcutSettingsProps } from './WorkspaceShortcutSettings'

const themes = ['light', 'dark', 'default-terminal', 'auto'] as const
const themeLabels = { light: 'Catppuccin', dark: 'Tokyo Night', 'default-terminal': 'Default Terminal', auto: 'Auto' }
const themeSwatches = {
  light: ['catppuccin-latte'],
  dark: ['tokyo-night'],
  'default-terminal': ['default-terminal'],
  auto: ['catppuccin-latte', 'tokyo-night']
} as const
const languageOptions = [
  { value: 'en', label: 'English' },
  { value: 'id', label: 'Bahasa Indonesia' },
  { value: 'zh', label: '中文（简体）' }
] as const
type Section = 'general' | 'workspace' | 'storage' | 'about'
const sections = { general: 'General', workspace: 'Workspace', storage: 'Storage', about: 'About & Updates' } as const
export function Settings({ updatesRequest = 0, tauriPreview = false, embedded = false, workspaceShortcuts }: { updatesRequest?: number; tauriPreview?: boolean; embedded?: boolean; workspaceShortcuts?: WorkspaceShortcutSettingsProps }) {
  const { t, language, setLanguage } = useLanguage()
  const [section, setSection] = useState<Section>(updatesRequest ? 'about' : 'general')
  useEffect(() => { if (updatesRequest) setSection('about') }, [updatesRequest])
  const [notifications, setNotifications] = useState(agentNotificationsEnabled)
  const [notificationError, setNotificationError] = useState(false)
  const [importStatus, setImportStatus] = useState<{ busy?: boolean; message?: string; error?: boolean }>({})
  async function importTabs() {
    setImportStatus({ busy: true })
    try {
      const count = await window.workspace.importElectronTabs?.()
      setImportStatus({ message: count ? `Imported ${count} tabs. Reopen Shumora to start fresh sessions in those folders.` : undefined })
    } catch (error) { setImportStatus({ message: String(error), error: true }) }
  }
  useEffect(() => {
    void window.workspace?.setNotificationsEnabled?.(agentNotificationsEnabled()).catch(() => setNotificationError(true))
  }, [])
  async function changeNotifications(enabled: boolean) {
    try {
      await window.workspace.setNotificationsEnabled?.(enabled)
      window.localStorage.setItem(notificationPreferenceKey, String(enabled))
      setNotifications(enabled); setNotificationError(false)
    } catch { setNotificationError(true) }
  }
  const { show } = useReleaseNotes()
  const { theme, setTheme, installedThemes, activeCustomThemeId, selectCustomTheme } = useAppearance()
  return <div className="settings-page flex min-w-0 flex-1 flex-col">
    {!embedded && <header className="toolbar"><h1>{t("Settings")}</h1></header>}
    <div className="settings-layout">
      <nav className="settings-nav" aria-label={t("Settings sections")}>
        {(Object.keys(sections) as Section[]).map(id => <button key={id} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>{t(sections[id])}</button>)}
      </nav>
      <section className="settings-content settings-content-wide">
        {section === 'general' && <>
          <h2>{t("General")}</h2><p>{t("Language and appearance for this device.")}</p>
          <section className="settings-section"><div className="settings-row"><div><h3 id="language-label">{t('Language')}</h3><p>{t('Choose the language used by Shumora. Terminal output and AI replies are not translated.')}</p></div><AppSelect aria-labelledby="language-label" aria-label={t('Language')} value={language} options={languageOptions} onChange={value => setLanguage(isLanguage(value) ? value : 'en')} /></div></section>
          <section className="settings-section"><h3 id="theme-label">{t("Application theme")}</h3>
          <div className="theme-choices" role="radiogroup" aria-labelledby="theme-label">
            {themes.map(value => {
              const checked = !activeCustomThemeId && theme === value
              return <button key={value} role="radio" aria-label={t(themeLabels[value])} aria-checked={checked} tabIndex={checked || (!activeCustomThemeId && theme === value) || (activeCustomThemeId && value === 'light') ? 0 : -1} onClick={() => setTheme(value)} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
              const next = event.key === 'Home' ? themes[0] : event.key === 'End' ? themes[themes.length - 1] : themes[(themes.indexOf(value) + direction + themes.length) % themes.length]
              setTheme(next); (event.currentTarget.parentElement?.querySelector(`[aria-label="${t(themeLabels[next])}"]`) as HTMLButtonElement)?.focus()
            }} className="theme-choice">
              <span className="theme-preview" aria-hidden="true">
                {themeSwatches[value].map(swatch =>
                  <span key={swatch} className="theme-swatch" data-webtui-theme={swatch}><span /><span><i /><i /><i /></span></span>
                )}
              </span>
              <span className="theme-choice-label">{t(themeLabels[value])}{checked ? <Check size={15} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}</span>
            </button>
            })}
          </div>
          <p className="settings-note">{t("Auto uses Catppuccin in light mode and Tokyo Night in dark mode.")}</p>
          {installedThemes.length > 0 && <div className="mt-5">
            <h4 id="installed-themes-label" className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">{t('Installed theme extensions')}</h4>
            <div className="theme-choices" role="radiogroup" aria-labelledby="installed-themes-label">
              {installedThemes.map(custom => {
                const checked = activeCustomThemeId === custom.id
                return <button
                  key={custom.id}
                  role="radio"
                  aria-label={custom.name}
                  aria-checked={checked}
                  onClick={() => selectCustomTheme(custom.id)}
                  className="theme-choice"
                >
                  <span className="theme-preview" aria-hidden="true">
                    <span
                      className="theme-swatch"
                      style={{
                        ['--surface' as string]: custom.colors.surface,
                        ['--sidebar' as string]: custom.colors.sidebar,
                        ['--canvas' as string]: custom.colors.canvas,
                        ['--line' as string]: custom.colors.line,
                        ['--accent' as string]: custom.colors.accent,
                        ['--text' as string]: custom.colors.text
                      }}
                    ><span /><span><i /><i /><i /></span></span>
                  </span>
                  <span className="theme-choice-label">{custom.name}{checked ? <Check size={15} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}</span>
                </button>
              })}
            </div>
          </div>}</section>
        </>}
        {section === 'workspace' && <>
          <h2>{t('Workspace')}</h2><p>{t('Terminal behavior and tools for troubleshooting Pi.')}</p>
          <section className="settings-section"><h3>{t('Terminal')}</h3><dl className="settings-details"><div><dt>{t('Runtime')}</dt><dd>{t('System shell')}</dd></div><div><dt>{t('Session behavior')}</dt><dd>{t('Hidden sessions keep running')}</dd></div></dl><TerminalAppearanceSettings /></section>
          {workspaceShortcuts && <>
            <WorkspaceShortcutSettings {...workspaceShortcuts} />
            <WorkspacePreferencesSettings {...workspaceShortcuts} />
          </>}
          {window.workspace?.terminalOutputSettings && <SavedTerminalOutputSettings />}
          {(!tauriPreview || !!window.workspace?.notifyAgentWaiting) && <section className="settings-section"><div className="settings-row"><div><h3>{t('Agent notifications')}</h3><p>{t('Notify when an agent starts waiting for input and its terminal is not being viewed.')}</p></div><AppCheckbox aria-label={t('Agent notifications')} checked={notifications} onCheckedChange={checked => void changeNotifications(checked)} /></div>{notificationError && <p role="alert">{t('Could not save notification preference.')}</p>}</section>}
          {tauriPreview && <section className="settings-section">
            <h3>Import Electron tabs</h3>
            <p>Choose a copy of workspace-terminals.json. Close all Tauri tabs before importing. Only tab names and folders are imported; reopening starts fresh shells.</p>
            <Button variant="outline" loading={importStatus.busy} onClick={() => void importTabs()}>Choose tab backup</Button>
            {importStatus.message && <p role={importStatus.error ? 'alert' : 'status'}>{importStatus.message}</p>}
          </section>}
          <section className="settings-section"><Diagnostics embedded /></section>
        </>}
        {section === 'storage' && <ToolCacheSettings />}
        {section === 'about' && <>
          <h2>{t('About & Updates')}</h2><p>{t('A desktop workspace for independent Pi Coding Agent sessions.')}</p>
          <section className="settings-section">{tauriPreview ? <p>Automatic updates are not available yet.</p> : <Updates embedded />}</section>
          <section className="settings-section"><div className="settings-row"><div><h3>{t('About Shumora')}</h3><p>{t('Shumora does not install Pi automatically. Model access and credentials are configured in Pi.')}</p></div><Button size="sm" variant="outline" onClick={show}>{t('Release notes')}</Button></div><div className="settings-links"><a href="https://github.com/adnannpm/Shumora" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M12 .75a11.25 11.25 0 0 0-3.56 21.92c.56.1.77-.24.77-.54v-2.1c-3.13.68-3.79-1.33-3.79-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.69.08-.69 1.13.08 1.73 1.16 1.73 1.16 1 1.72 2.64 1.22 3.28.93.1-.73.39-1.22.71-1.5-2.5-.28-5.13-1.25-5.13-5.57 0-1.23.44-2.23 1.16-3.02-.12-.28-.5-1.43.11-2.98 0 0 .95-.3 3.1 1.15a10.8 10.8 0 0 1 5.63 0c2.15-1.46 3.1-1.15 3.1-1.15.61 1.55.23 2.7.11 2.98.72.79 1.16 1.79 1.16 3.02 0 4.33-2.64 5.28-5.15 5.56.4.35.76 1.03.76 2.08v3.11c0 .3.2.65.78.54A11.25 11.25 0 0 0 12 .75Z" /></svg>{t('Repository')}</a><a href="https://www.shumora.my.id/" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 4 6 4 9s-1 6-4 9c-3-3-4-6-4-9s1-6 4-9Z" /></svg>{t('Website')}</a></div></section>
        </>}
      </section>
    </div>
  </div>
}
