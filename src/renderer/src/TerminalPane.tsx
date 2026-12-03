import { PaneOutputSearch } from './PaneOutputSearch'
import { useLanguage } from './Language'
import { useEffect, useRef, useState } from 'react'
import { createTerminalEngine, type PaneTerminal } from './terminal-engine'
import { terminalClipboardHandler } from './terminal-clipboard'
import type { Session, SessionEvent } from '../../shared/types'

export function TerminalPane({ session, visible, focused, autoFocusBlocked = false, onFocus }: { session: Session; visible: boolean; focused: boolean; autoFocusBlocked?: boolean; onFocus: () => void }) {
  const { t } = useLanguage()
  const [searchOpen, setSearchOpen] = useState(false)
  const [readyTerminal, setReadyTerminal] = useState<PaneTerminal | null>(null)
  useEffect(() => { if (!visible || !focused) setSearchOpen(false) }, [visible, focused])
  const outputChanged = useRef<(() => void) | undefined>(undefined)
  const shouldFocus = useRef(false)
  shouldFocus.current = visible && focused && !autoFocusBlocked && !searchOpen
  const host = useRef<HTMLDivElement>(null)
  const terminal = useRef<PaneTerminal | null>(null)
  const fit = useRef<(() => void) | null>(null)
  const [error, setError] = useState('')
  const [waitingForOutput, setWaitingForOutput] = useState(true)
  const running = useRef(session.status === 'running')
  useEffect(() => {
    running.current = session.status === 'running'
    if (terminal.current) terminal.current.options.disableStdin = !running.current
  }, [session.status])
  useEffect(() => {
    setSearchOpen(false); setReadyTerminal(null)
    setWaitingForOutput(true); setError('')
    const element = host.current!
    let disposed = false, ready = false, seq = 0
    let write: ((data: string) => void) | undefined
    let teardown: (() => void) | undefined
    type DataEvent = Extract<SessionEvent, { type: 'data' }>
    const pending: DataEvent[] = []
    function apply(event: DataEvent) {
      if (event.seq <= seq) return
      seq = event.seq; write?.(event.data)
      if (event.data.length) setWaitingForOutput(false)
    }
    let unsubscribe: (() => void) | undefined = window.workspace.onEvent(event => {
      if (disposed || event.type !== 'data' || event.id !== session.id || event.generation !== session.generation) return
      if (ready) apply(event)
      else pending.push(event)
    })
    const report = (e: unknown) => { if (!disposed) setError(String(e)) }
    const snapshot = window.workspace.snapshot(session.id).catch(error => { report(error); return undefined })
    void createTerminalEngine(element, () => disposed).then(async engine => {
      if (!engine) return
      if (disposed) { engine.dispose(); return }
      const term = engine.terminal
      setReadyTerminal(term)
      write = data => { engine.write(data); outputChanged.current?.() }
      terminal.current = term
      term.options.disableStdin = !running.current
      engine.handleKey(terminalClipboardHandler(term, {
        copy: text => window.appClipboard ? window.appClipboard.writeText(text) : navigator.clipboard.writeText(text),
        read: () => window.appClipboard?.readText ? window.appClipboard.readText() : navigator.clipboard.readText(),
        canPaste: () => running.current && !disposed,
        report
      }))
      const input = term.onData(data => {
        if (!running.current || disposed) return
        void window.workspace.input(session.id, data).catch(report)
      })
      let reportedCols = 0, reportedRows = 0
      const resize = () => {
        if (disposed || element.clientWidth < 20 || element.clientHeight < 20) return
        engine.fit()
        const nextCols = Math.min(1000, term.cols), nextRows = Math.min(1000, term.rows)
        // Focus and the observer can request the same fit; don't redraw the PTY twice.
        if (nextCols === reportedCols && nextRows === reportedRows) return
        reportedCols = nextCols; reportedRows = nextRows
        void window.workspace.resize(session.id, nextCols, nextRows).catch(report)
      }
      fit.current = resize
      const observer = new ResizeObserver(resize)
      teardown = () => { observer.disconnect(); input.dispose(); engine.dispose() }
      observer.observe(element)
      if (shouldFocus.current) term.focus()
      const initial = await snapshot
      if (disposed) return
      if (initial?.session.generation === session.generation) {
        if (initial.output.length) { write(initial.output); setWaitingForOutput(false) }
        seq = initial.seq
      }
      ready = true
      pending.forEach(apply); pending.length = 0
      resize()
    }).catch(error => {
      unsubscribe?.(); unsubscribe = undefined; pending.length = 0
      report(error)
    })
    return () => {
      disposed = true; unsubscribe?.(); pending.length = 0
      fit.current = null; terminal.current = null; teardown?.()
    }
  }, [session.id, session.generation])
  useEffect(() => {
    if (!visible) return
    const frame = requestAnimationFrame(() => { fit.current?.(); if (shouldFocus.current) terminal.current?.focus() })
    return () => cancelAnimationFrame(frame)
  }, [visible, focused])
  return <section className={`terminal-pane dark ${focused ? 'focused' : ''}`} style={{ display: visible ? 'flex' : 'none' }} onKeyDownCapture={event => {
    if (focused && readyTerminal && !autoFocusBlocked && !event.altKey && !event.nativeEvent.isComposing &&
        (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault(); event.stopPropagation(); setSearchOpen(true)
      event.currentTarget.querySelector<HTMLInputElement>('.pane-output-search input')?.focus()
    }
  }} onPointerDown={onFocus} aria-label={`${session.name} terminal`}>
    <div className="pane-header">
      <div><span className={`status-dot ${session.status}`} /><strong>{session.name}</strong><span className="pane-state">{session.status === 'running' ? t("Running") : session.status === 'error' ? t("Failed") : t("Exited")}</span><span className="pane-cwd" title={session.cwd}>{session.cwd}</span></div>
      {focused && <button className="pane-find-button" disabled={!readyTerminal} onClick={() => setSearchOpen(true)}>{t('Find output')}</button>}
    </div>
    {searchOpen && focused && visible && readyTerminal && host.current && <PaneOutputSearch outputChanged={outputChanged} term={readyTerminal} host={host.current} close={() => { setSearchOpen(false); readyTerminal.focus() }} />}
    {(session.error || error) && <div className="terminal-error" role="alert"><strong>{t("Session needs attention")}</strong><p>{session.error || error}</p></div>}
    {session.status === 'exited' && <div className="exit-note">{t("Process exited")}{session.exitCode !== undefined ? ` (code ${session.exitCode})` : ''}</div>}
    <div className="terminal-host" ref={host} />
    {waitingForOutput && session.status === 'running' && !session.error && !error && <div className="terminal-startup-loading"><span className="terminal-loading-spinner" role="progressbar" aria-label={t('Loading terminal')} /></div>}
  </section>
}
