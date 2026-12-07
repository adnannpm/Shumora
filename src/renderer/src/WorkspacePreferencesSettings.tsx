import { useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@chakra-ui/react'
import { Download, Upload } from 'lucide-react'
import { useAppearance, type AppTheme } from './Appearance'
import { useLanguage, type Language } from './Language'
import { getTerminalPreferences, setTerminalPreferences, subscribeTerminalAppearance } from './theme'
import { workspaceActions, workspaceShortcutLabels } from './workspace-shortcuts'
import type { WorkspaceShortcutSettingsProps } from './WorkspaceShortcutSettings'
import { maxWorkspacePreferencesBytes, PreferencesFileError, readWorkspacePreferences, writeWorkspacePreferences, type WorkspacePreferences } from './workspace-preferences'

const languages: Record<Language, string> = { en: 'English', id: 'Bahasa Indonesia', zh: '中文（简体）' }
const themeLabels: Record<AppTheme, string> = { light: 'Catppuccin', dark: 'Tokyo Night', 'default-terminal': 'Default Terminal', auto: 'Auto' }
const fileErrors = {
  'invalid': 'This file is not a valid Shumora workspace preference file.',
  'unsupported': 'This version of the workspace preference file is not supported.',
  'too-large': 'The workspace preference file exceeds the 16 KiB limit.'
} as const

export function WorkspacePreferencesSettings({ bindings, onChange }: WorkspaceShortcutSettingsProps) {
  const { language, setLanguage, t } = useLanguage()
  const { theme, setTheme, activeCustomThemeId } = useAppearance()
  const terminal = useSyncExternalStore(subscribeTerminalAppearance, getTerminalPreferences)
  const fileInput = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<WorkspacePreferences>()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const showShortcut = (value: string | null) => value?.replace('Meta+', 'Cmd+') ?? t('Unassigned')
  const showSize = (size: number) => size ? `${size} px` : t('Default')

  const changes: { label: string; from: string; to: string }[] = []
  if (pending) {
    if (pending.language !== language) changes.push({ label: t('Language'), from: languages[language], to: languages[pending.language] })
    if (pending.theme !== theme || activeCustomThemeId) {
      changes.push({ label: t('Application theme'), from: t(activeCustomThemeId ? 'Installed theme extension' : themeLabels[theme]), to: t(themeLabels[pending.theme]) })
    }
    if (pending.terminal.font !== terminal.font) changes.push({ label: t('Font family'), from: terminal.font, to: pending.terminal.font })
    if (pending.terminal.size !== terminal.size) changes.push({ label: t('Font size'), from: showSize(terminal.size), to: showSize(pending.terminal.size) })
    for (const action of workspaceActions) {
      if (pending.shortcuts[action] !== bindings[action]) changes.push({
        label: t(workspaceShortcutLabels[action]), from: showShortcut(bindings[action]), to: showShortcut(pending.shortcuts[action])
      })
    }
  }

  async function preview(file: File) {
    setBusy(true)
    setPending(undefined)
    setFeedback(undefined)
    try {
      if (file.size > maxWorkspacePreferencesBytes) throw new PreferencesFileError('too-large')
      setPending(readWorkspacePreferences(await file.text()))
    } catch (error) {
      setFeedback({ text: error instanceof PreferencesFileError ? fileErrors[error.reason] : 'Could not read the workspace preference file.', error: true })
    } finally { setBusy(false) }
  }

  function apply() {
    if (!pending || !changes.length) return
    try {
      // The shortcut setter can report storage failure; do not change other preferences first.
      onChange(pending.shortcuts)
      if (pending.theme !== theme || activeCustomThemeId) setTheme(pending.theme)
      if (pending.language !== language) setLanguage(pending.language)
      if (pending.terminal.font !== terminal.font || pending.terminal.size !== terminal.size) setTerminalPreferences(pending.terminal)
      setFeedback({ text: 'Workspace preferences imported.' })
      dismissPreview()
    } catch {
      setFeedback({ text: 'Could not save workspace preferences.', error: true })
    }
  }

  function dismissPreview() {
    setPending(undefined)
    document.getElementById('workspace-preferences-import')?.focus()
  }

  async function exportFile() {
    setBusy(true)
    setFeedback(undefined)
    try {
      const json = writeWorkspacePreferences({ language, theme, terminal, shortcuts: bindings })
      const nativeExport = window.workspace?.exportWorkspacePreferences
      if (nativeExport) {
        if (!await nativeExport(json)) return
      } else {
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
        const link = document.createElement('a')
        link.href = url
        link.download = 'shumora-preferences.json'
        document.body.appendChild(link)
        try { link.click() }
        finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 10_000) }
      }
      setFeedback({ text: 'Workspace preferences exported.' })
    } catch {
      setFeedback({ text: 'Could not export workspace preferences.', error: true })
    } finally { setBusy(false) }
  }

  return <section className="settings-section">
    <h3>{t('Portable workspace preferences')}</h3>
    <p>{t('Include the language, built-in theme, terminal font and size, and keyboard shortcuts. Excludes sessions, folders, terminal output, credentials, custom themes, and launcher profiles.')}</p>
    <div className="my-3 flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void exportFile()}>
        <Download size={14} aria-hidden="true" /> {t('Export preferences')}
      </Button>
      <Button id="workspace-preferences-import" size="sm" variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>
        <Upload size={14} aria-hidden="true" /> {t('Import preferences')}
      </Button>
      <input ref={fileInput} type="file" accept="application/json,.json" hidden aria-label={t('Workspace preference file')} onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void preview(file)
      }} />
    </div>
    {pending && <div className="space-y-3 rounded border border-[var(--line)] p-3" aria-label={t('Import preview')}>
      <h4 className="font-semibold">{t('Import preview')}</h4>
      {!changes.length ? <p>{t('The file matches your current preferences.')}</p> : <>
        <p>{t('Applying this file replaces the current values below. Other settings are unchanged.')}</p>
        <dl className="settings-details">{changes.map(({ label, from, to }) => <div key={label}>
          <dt>{label}</dt>
          <dd>{t('{current} → {incoming}', { current: from, incoming: to })}</dd>
        </div>)}</dl>
      </>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={dismissPreview}>{t('Cancel')}</Button>
        <Button size="sm" colorPalette="brand" disabled={!changes.length || busy} onClick={apply}>{t('Apply preferences')}</Button>
      </div>
    </div>}
    {feedback && <p className="mt-2" role={feedback.error ? 'alert' : 'status'}>{t(feedback.text)}</p>}
  </section>
}
