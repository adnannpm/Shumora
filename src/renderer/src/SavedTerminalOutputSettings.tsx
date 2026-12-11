import { useEffect, useState } from 'react'
import { Button } from '@chakra-ui/react'
import { AppCheckbox } from './AppCheckbox'
import { AppSelect } from './AppSelect'
import { useLanguage } from './Language'
import { savedOutputChanged } from './saved-terminal-output'
import type { TerminalOutputSettings } from '../../shared/types'

const limits = [32, 64, 128].map(limit => ({ value: String(limit), label: limit + ' KiB' }))
const fallback: TerminalOutputSettings = { enabled: false, limitKib: 64 }

export function SavedTerminalOutputSettings() {
  const { t } = useLanguage()
  const [settings, setSettings] = useState(fallback)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [status, setStatus] = useState<{ message: string; error?: boolean }>()
  useEffect(() => {
    let active = true
    void window.workspace.terminalOutputSettings?.().then(value => {
      if (active) { setSettings(value); setReady(true) }
    }).catch(error => { if (active) setStatus({ message: String(error).startsWith('Quit and stop terminals,')
      ? 'Quit and stop terminals, then reopen Shumora to enable saved output.'
      : 'Could not read terminal history settings.', error: true }) })
    return () => { active = false }
  }, [])

  async function configure(next: TerminalOutputSettings) {
    setBusy(true)
    setStatus(undefined)
    try {
      await window.workspace.configureTerminalOutput?.(next)
      setSettings(next)
      if (!next.enabled && settings.enabled) setStatus({ message: 'Saving is off and saved output was cleared.' })
    } catch {
      try {
        const actual = await window.workspace.terminalOutputSettings?.()
        if (actual) setSettings(actual)
      } catch { /* Keep existing state and report the failure. */ }
      setStatus({ message: 'Could not update terminal history settings.', error: true })
    } finally {
      window.dispatchEvent(new Event(savedOutputChanged))
      setBusy(false)
    }
  }

  async function clear() {
    setBusy(true)
    setConfirmClear(false)
    setStatus(undefined)
    try {
      await window.workspace.clearSavedTerminalOutput?.()
      setStatus({ message: 'Saved terminal output cleared.' })
    } catch {
      setStatus({ message: 'Could not clear saved terminal output.', error: true })
    } finally {
      window.dispatchEvent(new Event(savedOutputChanged))
      setBusy(false)
    }
  }

  return <section className="settings-section">
    <div className="settings-row">
      <div><h3>{t('Save terminal output')}</h3>
        <p id="saved-output-warning">{t('Off by default. Output can contain secrets and is not encrypted. Recent plain text is saved on this device only and shown separately after restarting. Turning this off deletes saved output.')}</p>
      </div>
      <AppCheckbox aria-label={t('Save terminal output')} aria-describedby="saved-output-warning" disabled={!ready || busy}
        checked={settings.enabled} onCheckedChange={enabled => void configure({ ...settings, enabled })} />
    </div>
    <div className="settings-row">
      <label id="saved-output-limit">{t('Size limit per terminal')}</label>
      <AppSelect aria-label={t('Size limit per terminal')} aria-labelledby="saved-output-limit" disabled={!ready || busy}
        value={String(settings.limitKib)} options={limits}
        onChange={value => void configure({ ...settings, limitKib: Number(value) })} />
    </div>
    {confirmClear ? <div className="space-y-2">
      <p>{t('Delete saved output for all terminals? Live output is unaffected. New output can still be saved while enabled.')}</p>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => setConfirmClear(false)}>{t('Cancel')}</Button>
        <Button size="sm" variant="outline" onClick={() => void clear()}>{t('Delete saved output')}</Button>
      </div>
    </div> : <Button size="sm" variant="outline" disabled={!ready || busy} onClick={() => setConfirmClear(true)}>{t('Clear saved output')}</Button>}
    {status && <p role={status.error ? 'alert' : 'status'}>{t(status.message)}</p>}
  </section>
}
