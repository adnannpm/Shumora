// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Session } from '../src/shared/types'
const ghostty = vi.hoisted(() => ({ init: vi.fn(async () => {}), failOpen: false }))
const terminals = vi.hoisted(() => [] as MockTerminal[])
const fitting = vi.hoisted(() => ({ ghosttyCols: undefined as number | undefined, run: (_term: MockTerminal) => {} }))
class MockTerminal {
  options: Record<string, unknown>
  input = (_: string) => {}
  cols = 80; rows = 24
  lines: string[] = []
  buffer = { active: { baseY: 0, viewportY: 0 }, normal: {
    getLine: (row: number) => ({ translateToString: () => this.lines[row] })
  } }
  output: string[] = []
  wasmTerm?: { getScrollbackLength: () => number; getLine: (row: number) => unknown[] }
  disposed = false
  keyHandler?: (event: KeyboardEvent) => boolean
  private host?: HTMLElement
  constructor(options: Record<string, unknown>) { this.options = options; terminals.push(this) }
  loadAddon(addon: { activate: (term: MockTerminal) => void }) { addon.activate(this) }
  attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) { this.keyHandler = event => !handler(event) }
  getSelection() { return 'selected chat' }
  clearSelection() {}
  paste(data: string) { this.input(data) }
  open(host: HTMLElement) {
    this.host = host
    host.tabIndex = 0
    if (ghostty.failOpen) throw Error('canvas unavailable')
    this.focus()
  }
  write(data: string) {
    this.output.push(data)
    if (this.lines.length === 5000) { this.lines.shift(); this.lines.push(data) }
    this.buffer.active.viewportY = this.buffer.active.baseY
  }
  focus() { this.host?.focus() }
  dispose() { this.disposed = true }
  onScroll() { return { dispose() {} } }
  onResize() { return { dispose() {} } }
  onData(callback: (data: string) => void) { this.input = callback; return { dispose() {} } }
  getViewportY() { return this.buffer.active.baseY - this.buffer.active.viewportY }
  getScrollbackLength() { return this.buffer.active.baseY }
  scrollLines(amount: number) { this.buffer.active.viewportY += amount }
  resize(cols: number, rows: number) {
    const viewport = this.getViewportY()
    fitting.run(this)
    Object.assign(this, { cols, rows })
    this.buffer.active.viewportY = this.getScrollbackLength() - viewport
  }
}
vi.mock('../src/renderer/src/ghostty-instance', () => ({ createGhosttyInstance: ghostty.init }))
vi.mock('ghostty-web', () => ({
  Terminal: MockTerminal,
  FitAddon: class {
    private pane!: MockTerminal
    activate(term: MockTerminal) { this.pane = term }
    proposeDimensions() { return { cols: fitting.ghosttyCols ?? this.pane.cols, rows: this.pane.rows } }
  }
}))
const { TerminalPane } = await import('../src/renderer/src/TerminalPane')
import { Provider } from '../src/renderer/src/Provider'
import { applyLocalTerminalAppearance } from '../src/renderer/src/theme'
afterEach(() => { cleanup(); terminals.length = 0; fitting.run = () => {}; fitting.ghosttyCols = undefined; ghostty.failOpen = false; ghostty.init.mockClear(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
it('shows an error when WASM fails to load', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  ghostty.init.mockRejectedValueOnce(Error('WASM unavailable'))
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  window.workspace = { snapshot: async () => ({ session, output: 'restored', seq: 1 }), onEvent: () => () => {} } as any
  render(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
  expect((await screen.findByRole('alert')).textContent).toContain('WASM unavailable')
  expect(terminals).toHaveLength(0)
})
it('does not open a terminal after unmount during WASM loading', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  let release!: () => void
  ghostty.init.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  const unsubscribe = vi.fn()
  window.workspace = { snapshot: async () => ({ session, output: 'restored', seq: 1 }), onEvent: () => unsubscribe } as any
  const view = render(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
  await waitFor(() => expect(release).toBeTypeOf('function'))
  view.unmount()
  await act(async () => release())
  expect(terminals).toHaveLength(0)
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})
it('disposes an unsuccessfully opened terminal and reports the error', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  ghostty.failOpen = true
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  window.workspace = { snapshot: async () => ({ session, output: 'restored', seq: 1 }), onEvent: () => () => {} } as any
  const view = render(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
  expect((await screen.findByRole('alert')).textContent).toContain('canvas unavailable')
  expect(terminals[0].disposed).toBe(true)
  expect(view.container.querySelector('.ghostty-surface')).toBeNull()
})
it('keeps focus in the selected pane when another visible pane opens', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const first: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  window.workspace = { snapshot: async () => ({ session: first, output: '', seq: 0 }), onEvent: () => () => {} } as any
  const view = render(<Provider>
    <TerminalPane session={first} visible focused onFocus={() => {}} />
    <TerminalPane session={{ ...first, id: 'two', name: 'Pi 2' }} visible focused={false} onFocus={() => {}} />
  </Provider>)
  await waitFor(() => expect(view.container.querySelectorAll('.ghostty-surface')).toHaveLength(2))
  expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Pi 1 terminal' }).querySelector('.ghostty-surface'))
})
it('replays snapshot before queued newer output and ignores other generations', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  let emit!: (event: any) => void
  window.workspace = { snapshot: async () => ({ session, output: 'snapshot', seq: 2 }), onEvent: (callback: typeof emit) => { emit = callback; return () => {} } } as any
  render(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
  act(() => {
    emit({ type: 'data', id: 'one', generation: 1, seq: 2, data: 'duplicate' })
    emit({ type: 'data', id: 'one', generation: 2, seq: 3, data: 'wrong generation' })
    emit({ type: 'data', id: 'one', generation: 1, seq: 3, data: 'live' })
  })
  await waitFor(() => expect(terminals[0]?.output).toEqual(['snapshot', 'live']))
})
it.each(['[pi-9router-ext] Press any key to continue', 'Continue? [y/n]', '\r\nPi ready'])('removes the text-free spinner on initial output: %s', async output => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  let listener: (event: any) => void = () => {}
  window.workspace = { snapshot: async () => ({ session, output: '', seq: 0 }), onEvent: (callback: typeof listener) => { listener = callback; return () => {} } } as any
  render(<Provider><TerminalPane session={session} visible={true} focused={false} onFocus={() => {}} /></Provider>)
  expect(screen.getByRole('progressbar').textContent).toBe('')
  await act(async () => {})
  act(() => listener({ type: 'data', id: 'one', generation: 1, seq: 1, data: output }))
  expect(screen.queryByRole('progressbar')).toBeNull()
})
it('keeps the visible history anchored when live output evicts a line', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  let emit!: (event: any) => void
  window.workspace = { snapshot: async () => ({ session, output: 'restored', seq: 1 }), onEvent: (callback: typeof emit) => { emit = callback; return () => {} } } as any
  render(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
  await waitFor(() => expect(terminals[0]?.output).toEqual(['restored']))
  const term = terminals[0]
  term.lines = Array.from({ length: 5000 }, (_, i) => `line ${i}`)
  term.buffer.active = { baseY: 5000, viewportY: 4000 }
  act(() => emit({ type: 'data', id: 'one', generation: 1, seq: 2, data: 'new line' }))
  expect(term.lines[term.buffer.active.viewportY]).toBe('line 4000')
})
it('does not show loading over restored output or an exited session', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  window.workspace = { snapshot: async () => ({ session, output: 'Press any key to continue', seq: 1 }), onEvent: () => () => {} } as any
  const view = render(<Provider><TerminalPane session={session} visible={false} focused={false} onFocus={() => {}} /></Provider>)
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull())
  view.rerender(<Provider><TerminalPane session={{ ...session, status: 'exited' }} visible={false} focused={false} onFocus={() => {}} /></Provider>)
  expect(screen.queryByRole('progressbar')).toBeNull()
})
it('keeps exited output readable without offering process buttons or accepting input', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  const input = vi.fn(async () => {})
  window.workspace = { input, snapshot: async () => ({ session, output: 'working output', seq: 1 }), onEvent: () => () => {} } as any
  const props = { visible: true, focused: false, onFocus() {} }
  const view = render(<Provider><TerminalPane {...props} session={session} /></Provider>)
  await waitFor(() => expect(terminals[0]?.output).toEqual(['working output']))
  expect(screen.queryByRole('button', { name: /^(start|stop|restart)$/i })).toBeNull()
  expect(terminals[0].keyHandler?.(new KeyboardEvent('keydown', { key: 'a' }))).toBe(true)
  terminals[0].input('hello'); expect(input).toHaveBeenCalledTimes(1)
  for (const status of ['exited', 'error'] as const) {
    view.rerender(<Provider><TerminalPane {...props} session={{ ...session, status }} /></Provider>)
    terminals[0].input('ignored')
    expect(input).toHaveBeenCalledTimes(1)
    expect(terminals[0].options.disableStdin).toBe(true)
    expect(terminals).toHaveLength(1)
    expect(terminals[0].output).toEqual(['working output'])
    expect(screen.queryByRole('button', { name: /^(start|stop|restart)$/i })).toBeNull()
    if (status === 'exited') expect(screen.getByText('Process exited')).toBeTruthy()
  }
  view.rerender(<Provider><TerminalPane {...props} session={{ ...session, generation: 2 }} /></Provider>)
  await waitFor(() => expect(terminals).toHaveLength(2))
  terminals[1].input('again'); expect(input).toHaveBeenCalledTimes(2)
  expect(terminals[1].options.disableStdin).toBe(false)
  view.unmount()
  expect(terminals[1].disposed).toBe(true)
})

it('requests Ghostty-sized terminal text, preferring JetBrains Mono', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'shell', name: 'new CLI', cwd: '/tmp', agent: 'shell', status: 'running', generation: 1 }
  window.workspace = { snapshot: async () => ({ session, output: '', seq: 0 }), onEvent: () => () => {} } as any
  render(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
  await waitFor(() => expect(terminals).toHaveLength(1))
  expect(terminals[0].options.fontSize).toBe(16)
  expect(terminals[0].options.fontFamily).toMatch(/^"JetBrains Mono Variable"/)
})


it('imports the local text size but preserves the required terminal palette and font', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'shell', name: 'new CLI', cwd: '/tmp', agent: 'shell', status: 'running', generation: 1 }
  window.workspace = { snapshot: async () => ({ session, output: '', seq: 0 }), onEvent: () => () => {} } as any
  applyLocalTerminalAppearance({ colors: { background: '#f0f0f0', foreground: '#112233' }, fontFamilies: ['DejaVu Sans Mono'], fontSizePoints: 15 })
  try {
    render(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
    await waitFor(() => expect(terminals[0]?.options).toMatchObject({ theme: { background: '#1a1b26', foreground: '#c0caf5' }, fontSize: 20 }))
    expect(terminals[0].options.fontFamily).toMatch(/^"JetBrains Mono Variable"/)
    expect(document.documentElement.style.getPropertyValue('--terminal-background')).toBe('#1a1b26')
  } finally {
    applyLocalTerminalAppearance({ colors: {}, fontFamilies: [] })
    document.documentElement.style.removeProperty('--terminal-background')
  }
})

it.each([true, false])('preserves reading position on split resize (at bottom: %s)', async atBottom => {
  let resize = () => {}
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {} disconnect() {}
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  const session: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  const resizePty = vi.fn(async () => {})
  window.workspace = { resize: resizePty, snapshot: async () => ({ session, output: 'long chat history', seq: 1 }), onEvent: () => () => {} } as any
  render(<Provider><TerminalPane session={session} visible={false} focused={false} onFocus={() => {}} /></Provider>)
  await act(async () => {})
  const term = terminals[0]
  resizePty.mockClear()
  term.buffer.active = { baseY: 1000, viewportY: atBottom ? 1000 : 400 }
  fitting.ghosttyCols = 40
  fitting.run = terminal => {
    terminal.cols = 40
    terminal.buffer.active.baseY = 2000
    // Reflow expands scrollback but leaves the viewport above the new bottom.
  }
  act(() => resize())
  expect(term.buffer.active.viewportY).toBe(atBottom ? 2000 : 400)
  expect(resizePty).toHaveBeenCalledWith('one', 40, 24)
  // Focus/observer notifications at unchanged dimensions must not redraw the PTY.
  act(() => resize())
  expect(resizePty).toHaveBeenCalledTimes(1)
})

it('finds and navigates pane history, updates on output, and returns keyboard focus', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'one', name: 'Shell', cwd: '/', agent: 'shell', status: 'running', generation: 1 }
  const input = vi.fn()
  let emit!: (event: any) => void
  window.workspace = { input, snapshot: async () => ({ session, output: '', seq: 0 }),
    onEvent: (callback: typeof emit) => { emit = callback; return () => {} } } as any
  const view = render(<Provider><TerminalPane session={session} visible focused onFocus={() => {}} /></Provider>)
  await waitFor(() => expect(terminals).toHaveLength(1))
  const term = terminals[0]
  term.lines = Array.from({ length: 5000 }, (_, i) => i === 50 || i === 4900 ? 'match' : 'line')
  Object.assign(term.buffer.active, {
    length: 5000, baseY: 4976, viewportY: 4976,
    getLine: (row: number) => ({ length: term.lines[row].length,
      getCell: (col: number) => ({ getChars: () => term.lines[row][col], getWidth: () => 1 }) })
  })
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Find output' }).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: 'Find output' }))
  const field = screen.getByRole('textbox', { name: 'Find in terminal output' })
  expect(document.activeElement).toBe(field)
  fireEvent.change(field, { target: { value: 'match' } })
  expect(screen.getByRole('status').textContent).toBe('1/2')
  expect(term.buffer.active.viewportY).toBe(50)
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(term.buffer.active.viewportY).toBe(4900)
  fireEvent.click(screen.getByRole('button', { name: 'Previous match' }))
  expect(term.buffer.active.viewportY).toBe(50)
  fireEvent.change(field, { target: { value: 'live' } })
  expect(screen.getByRole('status').textContent).toBe('No matches')
  act(() => emit({ type: 'data', id: 'one', generation: 1, seq: 1, data: 'live' }))
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('1/1'))
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(screen.queryByRole('search')).toBeNull()
  expect(document.activeElement).toBe(view.container.querySelector('.ghostty-surface'))
  expect(input).not.toHaveBeenCalled()
})

it('copies multiline output in the active pane without sending input to the process', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'one', name: 'Copy fixture', cwd: '/', agent: 'shell', status: 'running', generation: 1 }
  const input = vi.fn(async () => {})
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('appClipboard', { writeText })
  let emit!: (event: any) => void
  window.workspace = { input, snapshot: async () => ({ session, output: '', seq: 0 }),
    onEvent: (callback: typeof emit) => { emit = callback; return () => {} } } as any
  const view = render(<Provider><TerminalPane session={session} visible focused onFocus={() => {}} /></Provider>)
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Copy mode' }).disabled).toBe(false))
  const surface = view.container.querySelector('.ghostty-surface')!
  terminals[0].wasmTerm = {
    getScrollbackLength: () => 0,
    getLine: row => Array.from(['alpha', 'beta'][row] ?? '', char => ({ codepoint: char.codePointAt(0), grapheme_len: 0, width: 1 }))
  }
  expect(fireEvent.keyDown(surface, { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true })).toBe(false)
  expect(screen.getByRole('status').textContent).toBe('Copy mode active')
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Terminal output selection' })
  expect(document.activeElement).toBe(field)
  expect(field.value).toBe('alpha\nbeta')
  act(() => {
    emit({ type: 'data', id: 'one', generation: 1, seq: 1, data: 'background output' })
    terminals[0].input('navigation should not reach PTY')
  })
  expect(terminals[0].output).toEqual(['background output'])
  expect(input).not.toHaveBeenCalled()
  field.setSelectionRange(2, field.value.length)
  fireEvent.keyDown(field, { key: 'c', ctrlKey: true })
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
  expect(writeText).toHaveBeenCalledExactlyOnceWith('pha\nbeta')
  expect(document.activeElement).toBe(surface)
})

it('exits copy mode without copying when cancelled or when the pane loses focus', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'one', name: 'Copy fixture', cwd: '/', agent: 'shell', status: 'running', generation: 1 }
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('appClipboard', { writeText })
  window.workspace = { snapshot: async () => ({ session, output: '', seq: 0 }), onEvent: () => () => {} } as any
  const view = render(<Provider><TerminalPane session={session} visible focused onFocus={() => {}} /></Provider>)
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Copy mode' })
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
  expect(button.getAttribute('aria-pressed')).toBe('true')
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Terminal output selection' }), { key: 'Escape' })
  expect(button.getAttribute('aria-pressed')).toBe('false')
  expect(document.activeElement).toBe(view.container.querySelector('.ghostty-surface'))
  fireEvent.click(button)
  view.rerender(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(writeText).not.toHaveBeenCalled()
})

it('refits both live panes after a font size change and preserves focus and output', async () => {
  const { setTerminalPreferences, terminalDefaults } = await import('../src/renderer/src/theme')
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(350)
  const resize = vi.fn(async () => {})
  const session: Session = { id: 'one', name: 'Shell', cwd: '/', agent: 'shell', status: 'running', generation: 1 }
  window.workspace = { resize, snapshot: async (id: string) => ({ session: { ...session, id }, output: `history ${id}`, seq: 1 }), onEvent: () => () => {} } as any
  render(<Provider><button>Settings</button>{['one', 'two'].map(id =>
    <TerminalPane key={id} session={{ ...session, id }} visible focused={false} onFocus={() => {}} />
  )}</Provider>)
  await waitFor(() => expect(terminals.map(term => term.output)).toEqual([['history one'], ['history two']]))
  const button = screen.getByRole('button', { name: 'Settings' })
  button.focus()
  try {
    fitting.ghosttyCols = 41
    act(() => setTerminalPreferences({ ...terminalDefaults, size: 24 }))
    for (const id of ['one', 'two']) expect(resize).toHaveBeenCalledWith(id, 41, 24)
    expect(terminals.map(term => [term.options.fontSize, term.disposed, term.output])).toEqual([
      [24, false, ['history one']], [24, false, ['history two']]
    ])
    expect(document.activeElement).toBe(button)
  } finally { act(() => setTerminalPreferences(terminalDefaults)) }
})

it('resumes only on explicit request and offers a regular shell if the saved conversation is unavailable', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'saved', name: 'Claude Code 1', cwd: '/project', agent: 'shell',
    status: 'exited', generation: 0, resume: { agent: 'claude', sessionId: '550e8400-e29b-41d4-a716-446655440000' } }
  const resumeClaude = vi.fn(async () => { throw Error('The original working directory is unavailable.') })
  const openRegularShell = vi.fn(async () => ({ ...session, resume: undefined }))
  window.workspace = { resumeClaude, openRegularShell, snapshot: async () => ({ session, output: '', seq: 0 }), onEvent: () => () => {} } as any
  const props = { visible: true, focused: true, onFocus() {} }
  const view = render(<Provider><TerminalPane {...props} session={session} /></Provider>)
  await waitFor(() => expect(terminals).toHaveLength(1))
  expect(resumeClaude).not.toHaveBeenCalled()
  expect(openRegularShell).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Resume Claude Code' }))
  expect((await screen.findByRole('alert')).textContent).toContain('original working directory is unavailable')
  expect(resumeClaude).toHaveBeenCalledExactlyOnceWith('saved')
  fireEvent.click(screen.getByRole('button', { name: 'Open regular shell' }))
  await waitFor(() => expect(openRegularShell).toHaveBeenCalledExactlyOnceWith('saved'))
  view.rerender(<Provider><TerminalPane {...props} session={{ ...session, generation: 1, status: 'running', resume: undefined }} /></Provider>)
  expect(screen.queryByRole('button', { name: 'Resume Claude Code' })).toBeNull()
})

it('does not offer Claude Code resume for another agent’s saved conversation', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const session: Session = { id: 'other', name: 'Other tab', cwd: '/project', agent: 'shell',
    status: 'exited', generation: 0, resume: { agent: 'codex', sessionId: '550e8400-e29b-41d4-a716-446655440000' } }
  window.workspace = { resumeClaude: vi.fn(), openRegularShell: vi.fn(), snapshot: async () => ({ session, output: '', seq: 0 }), onEvent: () => () => {} } as any
  render(<Provider><TerminalPane session={session} visible focused={false} onFocus={() => {}} /></Provider>)
  expect(screen.queryByRole('button', { name: 'Resume Claude Code' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Open regular shell' })).toBeTruthy()
})

it('shows previous output as read-only only in its pane, without writing it to the terminal', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const first: Session = { id: 'one', name: 'Pi 1', cwd: '/tmp', agent: 'pi', status: 'running', generation: 1 }
  const second = { ...first, id: 'two', name: 'Pi 2' }
  window.workspace = {
    snapshot: async (id: string) => ({ session: id === first.id ? first : second, output: 'live', seq: 1 }),
    previousTerminalOutput: async (id: string) => id === first.id ? 'previous from pane one' : null,
    onEvent: () => () => {}
  } as any
  render(<Provider>
    <TerminalPane session={first} visible focused onFocus={() => {}} />
    <TerminalPane session={second} visible focused={false} onFocus={() => {}} />
  </Provider>)
  const button = await screen.findByRole('button', { name: 'Previous output' })
  expect(button.closest('section')?.getAttribute('aria-label')).toBe('Pi 1 terminal')
  fireEvent.click(button)
  const field = await screen.findByRole('textbox', { name: 'Scrollback text' }) as HTMLTextAreaElement
  expect(field.value).toBe('previous from pane one')
  expect(field.readOnly).toBe(true)
  expect(screen.getByText('Previous run · Read-only text, separate from the live terminal')).toBeTruthy()
  await waitFor(() => expect(terminals.map(terminal => terminal.output)).toEqual([['live'], ['live']]))
})
