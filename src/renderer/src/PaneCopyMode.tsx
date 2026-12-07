import { Copy, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { ScrollbackSnapshot } from './terminal-engine'
import { useLanguage } from './Language'
import { getTerminalAppearance } from './theme'

export function PaneCopyMode({ snapshot, close, copy }: {
  snapshot: ScrollbackSnapshot
  close: () => void
  copy: (text: string) => Promise<void>
}) {
  const { t } = useLanguage()
  const field = useRef<HTMLTextAreaElement>(null)
  const instructionsId = useId()
  const [copyFailed, setCopyFailed] = useState(false)
  const appearance = getTerminalAppearance()

  useLayoutEffect(() => {
    const textarea = field.current
    if (!textarea) return
    textarea.focus({ preventScroll: true })
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    textarea.scrollTop = textarea.scrollHeight
  }, [])

  async function copySelection() {
    const textarea = field.current
    if (!textarea) return
    const text = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)
    if (!text) {
      textarea.focus({ preventScroll: true })
      return
    }
    try {
      await copy(text)
      if (textarea.isConnected) close()
    } catch {
      if (!textarea.isConnected) return
      setCopyFailed(true)
      textarea.focus({ preventScroll: true })
    }
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    // Never let read-only navigation reach the terminal, including Escape when
    // focus is on a copy-mode button. Native text movement/selection still runs.
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    const textarea = field.current
    if (!textarea || event.target !== textarea) return
    const key = event.key.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'c') {
      event.preventDefault()
      if (!event.repeat) void copySelection()
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && key === 'v') {
      event.preventDefault()
      const caret = textarea.selectionDirection === 'backward' ? textarea.selectionStart : textarea.selectionEnd
      const start = caret === 0 ? 0 : textarea.value.lastIndexOf('\n', caret - 1) + 1
      const end = textarea.value.indexOf('\n', caret)
      textarea.setSelectionRange(start, end === -1 ? textarea.value.length : end)
    }
  }

  return <div className="pane-copy-mode" role="group" aria-label={t('Terminal copy mode')} onKeyDown={handleKey}>
    <div className="pane-copy-mode-toolbar">
      <strong role="status">{t('Copy mode active')}</strong>
      <div className="pane-copy-mode-actions">
        <button type="button" title={t('Copy selection')} aria-label={t('Copy selection')} onClick={() => void copySelection()}>
          <Copy size={14} aria-hidden="true" />
        </button>
        <button type="button" title={t('Exit copy mode')} aria-label={t('Exit copy mode')} onClick={close}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <p id={instructionsId}>
        {t('Arrows to move · Shift + arrows to select · V to select a line · Ctrl/Cmd + C to copy · Esc to exit')}
        {snapshot.truncated && ' ' + t('Some older output may be missing.')}
      </p>
    </div>
    {copyFailed && <p role="alert" className="pane-copy-mode-error">{t('Could not copy terminal output. Try again.')}</p>}
    <textarea ref={field} className="pane-copy-mode-text" aria-label={t('Terminal output selection')} aria-describedby={instructionsId}
      readOnly wrap="off" spellCheck={false} value={snapshot.text}
      style={{ color: appearance.theme.foreground, fontFamily: appearance.fontFamily, fontSize: appearance.fontSize }} />
  </div>
}
