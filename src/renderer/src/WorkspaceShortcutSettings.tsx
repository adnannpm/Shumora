import { useState } from 'react'
import { Button } from '@chakra-ui/react'
import { useLanguage } from './Language'
import {
  defaultWorkspaceShortcuts, getWorkspaceShortcut, isClipboardShortcut, workspaceActions, workspaceShortcutLabels,
  type WorkspaceAction, type WorkspaceShortcuts
} from './workspace-shortcuts'

export interface WorkspaceShortcutSettingsProps {
  bindings: WorkspaceShortcuts
  onChange: (bindings: WorkspaceShortcuts) => void
}

export function WorkspaceShortcutSettings({ bindings, onChange }: WorkspaceShortcutSettingsProps) {
  const { t } = useLanguage()
  const [error, setError] = useState<{ action?: WorkspaceAction; message: string }>()
  function save(next: WorkspaceShortcuts) {
    try {
      onChange(next)
      setError(undefined)
    } catch {
      setError({ message: t('Could not save keyboard shortcuts.') })
    }
  }

  return <section className="settings-section">
    <div className="settings-row">
      <div>
        <h3>{t('Keyboard shortcuts')}</h3>
        <p id="workspace-shortcut-help">{t('Focus a shortcut field and press Ctrl or Command, Shift, and a letter, number, or navigation key. Press Backspace or Delete to clear it.')}</p>
      </div>
      <Button size="sm" variant="outline" onClick={() => save(defaultWorkspaceShortcuts)}>{t('Reset shortcuts')}</Button>
    </div>
    <div className="workspace-shortcuts">
      {workspaceActions.map(action => <label key={action}>
        <span>{t(workspaceShortcutLabels[action])}</span>
        <input type="text" readOnly value={bindings[action]?.replace('Meta+', 'Cmd+') ?? ''} placeholder={t('Unassigned')}
          aria-invalid={error?.action === action || undefined}
          aria-describedby={error?.action === action ? 'workspace-shortcut-help workspace-shortcut-error' : 'workspace-shortcut-help'}
          onKeyDown={event => {
            if (event.key === 'Tab' || event.key === 'Escape' || event.nativeEvent.isComposing) return
            if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return
            event.preventDefault()
            if (event.repeat) return
            if (['Backspace', 'Delete'].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
              save({ ...bindings, [action]: null })
              return
            }
            const shortcut = getWorkspaceShortcut(event.nativeEvent)
            const conflict = shortcut && workspaceActions.find(other => other !== action && bindings[other] === shortcut)
            if (shortcut && !isClipboardShortcut(shortcut) && !conflict) {
              save({ ...bindings, [action]: shortcut })
              return
            }
            const message = conflict ? t('Already assigned to {action}.', { action: t(workspaceShortcutLabels[conflict]) })
              : shortcut && isClipboardShortcut(shortcut) ? t('This shortcut is reserved for terminal copy and paste.')
              : t('Use Ctrl or Command and Shift with a letter, number, or navigation key.')
            setError({ action, message })
          }} />
      </label>)}
    </div>
    {error && <p id="workspace-shortcut-error" role="alert">{error.message}</p>}
  </section>
}
