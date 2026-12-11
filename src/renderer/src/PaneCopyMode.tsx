import { Copy, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { ScrollbackSnapshot } from './terminal-engine'
import { useLanguage } from './Language'
import { getTerminalAppearance } from './theme'

function lineStart(text: string, offset: number) {
  return offset === 0 ? 0 : text.lastIndexOf('\n', offset - 1) + 1
}

function lineEnd(text: string, offset: number) {
  const end = text.indexOf('\n', offset)
  return end === -1 ? text.length : end
}

function moveSelection(field: HTMLTextAreaElement, key: string, extend: boolean) {
  const { value, selectionDirection, selectionStart, selectionEnd } = field
  const backward = selectionDirection === 'backward'
  const anchor = backward ? selectionEnd : selectionStart
  const caret = backward ? selectionStart : selectionEnd
  const start = lineStart(value, caret)
  const end = lineEnd(value, caret)
  let next = caret
  switch (key) {
    case 'Home': next = start; break
    case 'End': next = end; break
    case 'ArrowLeft': {
      const low = value.charCodeAt(caret - 1)
      next = !extend && selectionStart !== selectionEnd ? selectionStart : Math.max(0, caret - (low >= 0xdc00 && low <= 0xdfff ? 2 : 1))
      break
    }
    case 'ArrowRight':
      next = !extend && selectionStart !== selectionEnd ? selectionEnd : Math.min(value.length, caret + ((value.codePointAt(caret) ?? 0) > 0xffff ? 2 : 1))
      break
    case 'ArrowUp':
    case 'ArrowDown': {
      const up = key === 'ArrowUp'
      if (up ? start === 0 : end === value.length) {
        next = up ? 0 : value.length
        break
      }
      const adjacent = up ? lineStart(value, start - 1) : end + 1
      const column = Array.from(value.slice(start, caret)).length
      next = adjacent + Array.from(value.slice(adjacent, lineEnd(value, adjacent))).slice(0, column).join('').length
      break
    }
    default: return false
  }
  field.setSelectionRange(extend ? Math.min(anchor, next) : next, extend ? Math.max(anchor, next) : next, next < anchor ? 'backward' : 'forward')
  const height = Number.parseFloat(getComputedStyle(field).lineHeight)
  if (Number.isFinite(height)) {
    const top = (value.slice(0, next).match(/\n/g)?.length ?? 0) * height
    if (top < field.scrollTop) field.scrollTop = top
    else if (top + height > field.scrollTop + field.clientHeight) field.scrollTop = top + height - field.clientHeight
  }
  return true
}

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
    // focus is on a copy-mode button.
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    const textarea = field.current
    if (!textarea || event.target !== textarea) return
    // Chromium does not move the caret with arrow keys in a read-only textarea.
    if (!event.ctrlKey && !event.metaKey && !event.altKey && moveSelection(textarea, event.key, event.shiftKey)) {
      event.preventDefault()
      return
    }
    const key = event.key.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'c') {
      event.preventDefault()
      if (!event.repeat) void copySelection()
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && key === 'v') {
      event.preventDefault()
      const caret = textarea.selectionDirection === 'backward' ? textarea.selectionStart : textarea.selectionEnd
      textarea.setSelectionRange(lineStart(textarea.value, caret), lineEnd(textarea.value, caret))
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
