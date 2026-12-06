import { useRef, useState } from 'react'
import { Button, Dialog, Portal } from '@chakra-ui/react'
import { useLanguage } from './Language'
import type { SplitTree } from './layout'
import { capturePreset, hasPresetName, layoutPresetsKey, presetNameLimit, restorePresets, type LayoutPreset } from './layout-presets'

export function LayoutPresets({ tree, hasTabs, busy, onApply }: {
  tree: SplitTree
  hasTabs: boolean
  busy: boolean
  onApply: (tree: SplitTree) => void
}) {
  const { t } = useLanguage()
  const [presets, setPresets] = useState(() => {
    try { return restorePresets(JSON.parse(window.localStorage.getItem(layoutPresetsKey) ?? '[]')) }
    catch { return [] }
  })
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [storageError, setStorageError] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const trimmedName = name.trim()
  const duplicate = hasPresetName(presets, trimmedName)

  function save(next: LayoutPreset[]) {
    try { window.localStorage.setItem(layoutPresetsKey, JSON.stringify(next)) }
    catch { setStorageError(true); return false }
    setStorageError(false)
    setPresets(next)
    return true
  }

  return <Dialog.Root open={open} onOpenChange={({ open }) => {
    if (open) { setName(''); setStorageError(false) }
    setOpen(open)
  }} initialFocusEl={() => input.current} placement="center" size="md">
    <Dialog.Trigger asChild>
      <button type="button" className="layout-icon-button" aria-label={t('Layout presets')} title={t('Layout presets')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <rect x="6" y="3" width="15" height="14" rx="2" /><path d="M17 21H5a2 2 0 0 1-2-2V8m9-5v14" />
        </svg>
      </button>
    </Dialog.Trigger>
    <Portal>
      <Dialog.Backdrop />
      <Dialog.Positioner>
        <Dialog.Content>
          <Dialog.Header><Dialog.Title>{t('Layout presets')}</Dialog.Title></Dialog.Header>
          <Dialog.Body className="layout-presets-body">
            <Dialog.Description>{t('Applying a preset keeps existing tabs in pane order. Extra groups join the last pane. Extra panes use background tabs when available. Unfilled panes are skipped.')}</Dialog.Description>
            <form className="layout-preset-row" onSubmit={event => {
              event.preventDefault()
              if (trimmedName && !duplicate && save([...presets, { name: trimmedName, tree: capturePreset(tree) }])) setName('')
            }}>
              <input className="terminal-search-input" ref={input} aria-label={t('Preset name')} placeholder={t('Preset name')} maxLength={presetNameLimit} value={name} onChange={event => setName(event.target.value)} />
              <Button type="submit" colorPalette="brand" size="sm" disabled={!trimmedName || duplicate}>{t('Save current layout')}</Button>
            </form>
            {duplicate && <p role="status">{t('A preset already uses this name.')}</p>}
            {storageError && <p role="alert">{t('Could not save layout presets.')}</p>}
            {!hasTabs && presets.length > 0 && <p>{t('Open a terminal in this Space to apply a preset.')}</p>}
            {presets.length > 0 && <ul className="layout-presets-list">
              {presets.map(preset => <li key={preset.name} className="layout-preset-row">
                <span className="layout-preset-name">{preset.name}</span>
                <Button size="sm" variant="outline" aria-label={t('Apply preset {name}', { name: preset.name })} disabled={!hasTabs || busy} onClick={() => {
                  onApply(preset.tree)
                  setOpen(false)
                }}>{t('Apply')}</Button>
                <Button size="sm" variant="ghost" aria-label={t('Delete preset {name}', { name: preset.name })} onClick={() => {
                  if (save(presets.filter(item => item.name !== preset.name))) input.current?.focus()
                }}>{t('Delete')}</Button>
              </li>)}
            </ul>}
          </Dialog.Body>
          <Dialog.Footer><Dialog.CloseTrigger asChild><Button variant="outline">{t('Close')}</Button></Dialog.CloseTrigger></Dialog.Footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Portal>
  </Dialog.Root>
}
