import { Button, Dialog, Portal } from '@chakra-ui/react'
import { createPortal } from 'react-dom'
import { PaneCopyMode } from './PaneCopyMode'
import { savedOutputChanged } from './saved-terminal-output'
import { PaneOutputSearch } from './PaneOutputSearch'
import { getTerminalAppearance, subscribeTerminalAppearance } from './theme'
import { useLanguage } from './Language'
import { useEffect, useRef, useState } from 'react'
import { createTerminalEngine, type ScrollbackSnapshot } from './terminal-engine'
import { terminalClipboardHandler } from './terminal-clipboard'
import type { Session, SessionEvent } from '../../shared/types'

export function TerminalPane({ session, visible, focused, zoomed = false, autoFocusBlocked = false, onFocus }: { session: Session; visible: boolean; focused: boolean; zoomed?: boolean; autoFocusBlocked?: boolean; onFocus: () => void }) {
  const { t } = useLanguage()
  const [replay, setReplay] = useState<{ id: string; generation: number; truncated: boolean }>()
  const [scrollback, setScrollback] = useState<ScrollbackSnapshot & { previous?: true }>()
  const [previous, setPrevious] = useState<{ id: string; text: string }>()
  const [searchOpen, setSearchOpen] = useState(false)
  const [copyMode, setCopyMode] = useState<ScrollbackSnapshot>()
  const copyModeActive = useRef(false)
  const searchField = useRef<HTMLInputElement>(null)
  const outputChanged = useRef<(() => void) | undefined>(undefined)
  const snapshotField = useRef<HTMLTextAreaElement>(null)
  const shouldFocus = useRef(false)
  shouldFocus.current = visible && focused && !autoFocusBlocked && !scrollback && !searchOpen && !copyMode
  const host = useRef<HTMLDivElement>(null)
  const engineRef = useRef<Awaited<ReturnType<typeof createTerminalEngine>>>(undefined)
  const fit = useRef<(() => void) | null>(null)
  const [error, setError] = useState('')
  const [resumeError, setResumeError] = useState('')
  const [resumeBusy, setResumeBusy] = useState(false)
  const [waitingForOutput, setWaitingForOutput] = useState(true)
  const waitingForChoice = !!session.resume && session.status !== 'running'
  async function launchSavedSession(mode: 'resume' | 'shell') {
    if (resumeBusy || !waitingForChoice) return
    const action = mode === 'resume' ? window.workspace.resumeClaude : window.workspace.openRegularShell
    if (!action) return
    setResumeBusy(true)
    setResumeError('')
    try {
      await action(session.id)
    } catch (error) {
      setResumeError(String(error))
    } finally {
      setResumeBusy(false)
    }
  }
  const running = useRef(session.status === 'running')
  useEffect(() => {
    running.current = session.status === 'running'
    if (engineRef.current) engineRef.current.terminal.options.disableStdin = !running.current
  }, [session.status])
  useEffect(() => {
    setWaitingForOutput(true); setError('')
    setReplay(undefined); setScrollback(undefined); setSearchOpen(false)
    copyModeActive.current = false; setCopyMode(undefined)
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
      write = data => {
        engine.write(data)
        outputChanged.current?.()
      }
      engineRef.current = engine
      term.options.disableStdin = !running.current
      const handleClipboard = terminalClipboardHandler(term, {
        copy: copyTerminalText,
        read: () => window.appClipboard?.readText ? window.appClipboard.readText() : navigator.clipboard.readText(),
        canPaste: () => running.current && !disposed && !copyModeActive.current,
        report
      })
      engine.handleKey(event => {
        if (!copyModeActive.current) return handleClipboard(event)
        event.preventDefault()
        return false
      })
      const input = term.onData(data => {
        if (!running.current || disposed || copyModeActive.current) return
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
      const applyAppearance = () => {
        const { fontSize, fontFamily } = getTerminalAppearance()
        if (term.options.fontFamily !== fontFamily) {
          const applyFont = () => {
            if (disposed || getTerminalAppearance().fontFamily !== fontFamily) return
            term.options.fontFamily = fontFamily
            resize()
            outputChanged.current?.()
          }
          if (document.fonts) void document.fonts.load(`${fontSize}px ${fontFamily}`).then(applyFont, applyFont)
          else applyFont()
        }
        if (term.options.fontSize !== fontSize) term.options.fontSize = fontSize
        resize()
        outputChanged.current?.()
      }
      const unsubscribeAppearance = subscribeTerminalAppearance(applyAppearance)
      applyAppearance()
      const observer = new ResizeObserver(resize)
      teardown = () => { unsubscribeAppearance(); observer.disconnect(); input.dispose(); engine.dispose() }
      observer.observe(element)
      if (shouldFocus.current) term.focus()
      const initial = await snapshot
      if (disposed) return
      const currentSnapshot = initial?.session.id === session.id && initial.session.generation === session.generation ? initial : undefined
      if (currentSnapshot) {
        if (currentSnapshot.output.length) { write(currentSnapshot.output); setWaitingForOutput(false) }
        seq = currentSnapshot.seq
      }
      ready = true
      pending.forEach(apply); pending.length = 0
      resize()
      setReplay({ id: session.id, generation: session.generation, truncated: currentSnapshot?.truncated === true })
    }).catch(error => {
      unsubscribe?.(); unsubscribe = undefined; pending.length = 0
      report(error)
    })
    return () => {
      disposed = true; unsubscribe?.(); pending.length = 0
      fit.current = null; engineRef.current = undefined; teardown?.()
    }
  }, [session.id, session.generation])
  useEffect(() => {
    if (!visible) return
    const frame = requestAnimationFrame(() => { fit.current?.(); if (shouldFocus.current) engineRef.current?.terminal.focus() })
    return () => cancelAnimationFrame(frame)
  }, [visible, focused, zoomed])
  useEffect(() => { if (!visible) setScrollback(undefined) }, [visible])
  useEffect(() => {
    if (!visible || !window.workspace.previousTerminalOutput) { setPrevious(undefined); return }
    let request = 0
    const refresh = () => {
      const latest = ++request
      setPrevious(undefined)
      setScrollback(value => value?.previous ? undefined : value)
      void window.workspace.previousTerminalOutput?.(session.id).then(text => {
        if (request === latest && text) setPrevious({ id: session.id, text })
      }).catch(() => { /* Saved output must not block this terminal. */ })
    }
    refresh()
    window.addEventListener(savedOutputChanged, refresh)
    return () => { request++; window.removeEventListener(savedOutputChanged, refresh) }
  }, [session.id, visible])
  const canOpenScrollback = replay?.id === session.id && replay.generation === session.generation
  useEffect(() => { if (!visible || !focused) setSearchOpen(false) }, [visible, focused])
  useEffect(() => {
    if (!visible || !focused || autoFocusBlocked) {
      copyModeActive.current = false
      setCopyMode(undefined)
    }
  }, [visible, focused, autoFocusBlocked])
  const snapshotOpen = !!scrollback && visible && (scrollback.previous || canOpenScrollback)
  const searchTerminal = canOpenScrollback && visible && focused && !snapshotOpen ? engineRef.current?.terminal : undefined
  function exitCopyMode(refocus = true) {
    copyModeActive.current = false
    setCopyMode(undefined)
    if (refocus && visible && focused && !autoFocusBlocked) engineRef.current?.terminal.focus()
  }
  function enterCopyMode() {
    if (!engineRef.current || !canOpenScrollback || !visible || !focused || autoFocusBlocked) return
    setSearchOpen(false)
    engineRef.current.terminal.clearSelection()
    copyModeActive.current = true
    setCopyMode(engineRef.current.captureScrollback(replay.truncated))
  }
  return <><section className={`terminal-pane dark ${focused ? 'focused' : ''}`} style={{ display: visible ? 'flex' : 'none' }} onPointerDown={onFocus} onKeyDownCapture={event => {
    if (searchTerminal && !autoFocusBlocked && !event.nativeEvent.isComposing &&
        event.shiftKey && event.ctrlKey !== event.metaKey && !event.altKey && (event.code === 'Space' || event.key === ' ') &&
        (event.target instanceof Element && event.target.closest('.ghostty-surface, .pane-copy-mode'))) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) {
        if (copyModeActive.current) exitCopyMode()
        else enterCopyMode()
      }
      return
    }
    if (!searchTerminal || autoFocusBlocked || event.altKey || event.nativeEvent.isComposing ||
        (!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'f') return
    event.preventDefault()
    event.stopPropagation()
    exitCopyMode(false)
    setSearchOpen(true)
    searchField.current?.focus()
  }} aria-label={`${session.name} terminal`}>
    <div className="pane-header">
      <div><span className={`status-dot ${session.status}`} /><strong>{session.name}</strong><span className="pane-state">{session.status === 'running' ? t("Running") : session.status === 'error' ? t("Failed") : t("Exited")}</span><span className="pane-cwd" title={session.cwd}>{session.cwd}</span></div>
      <div className="pane-header-actions">
        {focused && <button type="button" className="pane-find-button" disabled={!searchTerminal} onClick={() => {
          exitCopyMode(false)
          setSearchOpen(true)
          searchField.current?.focus()
        }}>{t('Find output')}</button>}
        {focused && <button type="button" className="pane-find-button" disabled={!searchTerminal || autoFocusBlocked}
          aria-pressed={!!copyMode} aria-keyshortcuts="Control+Shift+Space Meta+Shift+Space"
          title={t('Terminal copy mode (Ctrl/Cmd + Shift + Space)')}
          onClick={() => copyMode ? exitCopyMode() : enterCopyMode()}>{t('Copy mode')}</button>}
        {previous?.id === session.id && <button type="button" className="pane-scrollback-button" aria-haspopup="dialog" onClick={() => {
          if (!focused) onFocus()
          setSearchOpen(false)
          exitCopyMode(false)
          setScrollback({ text: previous.text, alternate: false, truncated: false, previous: true })
        }}>{t('Previous output')}</button>}
        <button type="button" className="pane-scrollback-button" title={t('Open scrollback as text')} aria-haspopup="dialog" disabled={!canOpenScrollback} onClick={() => {
          if (!engineRef.current || !canOpenScrollback) return
          if (!focused) onFocus()
          exitCopyMode(false)
          setSearchOpen(false)
          setScrollback(engineRef.current.captureScrollback(replay.truncated))
        }}>{t('Open scrollback as text')}</button>
      </div>
    </div>
    {searchOpen && searchTerminal && host.current && <PaneOutputSearch searchField={searchField} outputChanged={outputChanged} term={searchTerminal}
      host={host.current} close={() => {
        setSearchOpen(false)
        if (!autoFocusBlocked) searchTerminal.focus()
      }} />}
    {waitingForChoice && <div className="exit-note">
      <p>{session.resume?.agent === 'claude'
        ? t('This tab has a saved Claude Code conversation.')
        : t('This tab’s saved conversation is not supported.')}</p>
      <div className="flex flex-wrap gap-2">
        {session.resume?.agent === 'claude' && window.workspace.resumeClaude && <Button size="sm" variant="outline"
          disabled={resumeBusy} onClick={() => void launchSavedSession('resume')}>{t('Resume Claude Code')}</Button>}
        {window.workspace.openRegularShell && <Button size="sm" variant="outline"
          disabled={resumeBusy} onClick={() => void launchSavedSession('shell')}>{t('Open regular shell')}</Button>}
      </div>
      {resumeError && <p role="alert">{resumeError}</p>}
    </div>}
    {(session.error || error) && <div className="terminal-error" role="alert"><strong>{t("Session needs attention")}</strong><p>{session.error || error}</p></div>}
    {session.status === 'exited' && !waitingForChoice && <div className="exit-note">{t("Process exited")}{session.exitCode !== undefined ? ` (code ${session.exitCode})` : ''}</div>}
    <div className="terminal-host" ref={host} />
    {copyMode && canOpenScrollback && visible && focused && !snapshotOpen && !autoFocusBlocked && host.current &&
      createPortal(<PaneCopyMode snapshot={copyMode} close={exitCopyMode} copy={copyTerminalText} />, host.current)}
    {waitingForOutput && session.status === 'running' && !session.error && !error && <div className="terminal-startup-loading"><span className="terminal-loading-spinner" role="progressbar" aria-label={t('Loading terminal')} /></div>}
  </section>
  <Dialog.Root open={snapshotOpen} onOpenChange={({ open }) => { if (!open) setScrollback(undefined) }}
    onExitComplete={() => { if (shouldFocus.current) engineRef.current?.terminal.focus() }}
    initialFocusEl={() => snapshotField.current} restoreFocus={false} lazyMount unmountOnExit placement="center" size="xl">
    <Portal><Dialog.Backdrop /><Dialog.Positioner><Dialog.Content>
      <Dialog.Header>
        <Dialog.Title>{t(scrollback?.previous ? 'Previous output for {name}' : 'Scrollback for {name}', { name: session.name })}</Dialog.Title>
      </Dialog.Header>
      <Dialog.Body>
        <Dialog.Description className="pane-scrollback-description">
          {t(scrollback?.previous ? 'Previous run · Read-only text, separate from the live terminal' : 'Read-only snapshot')}{scrollback?.alternate && ' · ' + t('Alternate screen only')}
          {scrollback?.truncated && <span>{t('Some older output may be missing.')}</span>}
        </Dialog.Description>
        <textarea ref={snapshotField} className="pane-scrollback-text" aria-label={t('Scrollback text')} readOnly wrap="off"
          value={scrollback?.text ?? ''} placeholder={t('No terminal text available.')} />
      </Dialog.Body>
      <Dialog.Footer><Dialog.CloseTrigger asChild><Button variant="outline">{t('Close')}</Button></Dialog.CloseTrigger></Dialog.Footer>
    </Dialog.Content></Dialog.Positioner></Portal>
  </Dialog.Root></>
}

function copyTerminalText(text: string) {
  return window.appClipboard ? window.appClipboard.writeText(text) : navigator.clipboard.writeText(text)
}
