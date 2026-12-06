import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { PaneTerminal } from './terminal-engine'
import { useLanguage } from './Language'

type Match = { row: number; start: number; end: number }

function findMatches(term: PaneTerminal, query: string) {
  const matches: Match[] = []
  if (!query) return matches
  const buffer = term.buffer.active
  const length = buffer.length
  for (let row = 0; row < length; row++) {
    const line = buffer.getLine(row)
    if (!line) continue
    let text = ''
    const columns: number[] = []
    const ends: number[] = []
    for (let col = 0; col < line.length; col++) {
      const cell = line.getCell(col)
      if (!cell || !cell.getWidth()) continue
      const chars = cell.getChars() || ' '
      text += chars
      for (let i = 0; i < chars.length; i++) {
        columns.push(col)
        ends.push(col + cell.getWidth())
      }
    }
    text = text.trimEnd()
    for (let index = text.indexOf(query); index >= 0; index = text.indexOf(query, index + query.length)) {
      matches.push({ row, start: columns[index], end: ends[index + query.length - 1] })
    }
  }
  return matches
}

export function PaneOutputSearch({ term, host, close, outputChanged, searchField }: { outputChanged: RefObject<(() => void) | undefined>; searchField: RefObject<HTMLInputElement | null>; term: PaneTerminal; host: HTMLDivElement; close: () => void }) {
  const { t } = useLanguage()
  const [query, setQuery] = useState('')
  const [revision, setRevision] = useState(0)
  const [position, setPosition] = useState(0)
  const matches = useMemo(() => findMatches(term, query), [term, query, revision])
  const index = Math.min(position, matches.length - 1)
  const activeRow = matches[index]?.row
  const overlay = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    function invalidate() {
      if (timer !== undefined) return
      timer = setTimeout(() => { timer = undefined; setRevision(value => value + 1) }, 150)
    }
    outputChanged.current = invalidate
    const resize = term.onResize(invalidate)
    return () => { clearTimeout(timer); outputChanged.current = undefined; resize.dispose() }
  }, [outputChanged, term])
  useLayoutEffect(() => {
    if (activeRow === undefined) return
    const top = term.getScrollbackLength() - Math.floor(term.getViewportY())
    if (activeRow < top || activeRow >= top + term.rows) term.scrollLines(activeRow - top)
  }, [term, activeRow])
  useLayoutEffect(() => {
    function draw() {
      const canvas = overlay.current
      const surface = host.querySelector('.ghostty-surface canvas')
      if (!canvas || !surface) return
      const width = surface.clientWidth, height = surface.clientHeight
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = getComputedStyle(canvas).color
      const top = term.getScrollbackLength() - Math.floor(term.getViewportY())
      const cw = width / term.cols, ch = height / term.rows
      for (let i = 0; i < matches.length; i++) {
        const m = matches[i]
        if (m.row >= top + term.rows) break
        if (m.row < top) continue
        const x = m.start * cw
        const y = (m.row - top) * ch
        const matchWidth = (m.end - m.start) * cw
        ctx.globalAlpha = 0.22
        ctx.fillRect(x, y, matchWidth, ch)
        if (i === index) {
          ctx.globalAlpha = 1
          ctx.fillRect(x, y + ch - 2, matchWidth, 2)
        }
      }
    }
    draw()
    const scroll = term.onScroll(draw)
    return () => scroll.dispose()
  }, [host, term, matches, index])
  function move(step: number) {
    if (matches.length) setPosition((index + step + matches.length) % matches.length)
  }
  return <div className="pane-output-search" role="search" aria-label={t('Find in terminal output')} onKeyDown={event => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); close() }
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); move(event.shiftKey ? -1 : 1) }
  }}>
    <input ref={searchField} autoFocus aria-label={t('Find in terminal output')} placeholder={t('Find in terminal output')} value={query}
      onChange={event => { setQuery(event.target.value); setPosition(0) }} />
    <span role="status">{query && (matches.length ? `${index + 1}/${matches.length}` : t('No matches'))}</span>
    <button type="button" disabled={!matches.length} aria-label={t('Previous match')} onClick={() => move(-1)}><ChevronUp size={16} aria-hidden="true" /></button>
    <button type="button" disabled={!matches.length} aria-label={t('Next match')} onClick={() => move(1)}><ChevronDown size={16} aria-hidden="true" /></button>
    <button type="button" aria-label={t('Close output search')} onClick={close}><X size={16} aria-hidden="true" /></button>
    {createPortal(<canvas aria-hidden="true" ref={overlay} className="pane-output-highlights" />, host)}
  </div>
}
