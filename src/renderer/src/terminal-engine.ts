import { FitAddon, Ghostty, Terminal } from 'ghostty-web'
import wasmUrl from 'ghostty-web/ghostty-vt.wasm?url'
import { getTerminalAppearance } from './theme'

export type PaneTerminal = Terminal
const SCROLLBACK = 5000

let ghostty: Promise<Ghostty> | undefined
function loadGhostty() {
  // Resolve the bundled asset against the page, including in the file:// build.
  return ghostty ??= Ghostty.load(new URL(wasmUrl, window.location.href).href).catch(error => {
    ghostty = undefined
    throw error
  })
}

export async function createTerminalEngine(host: HTMLDivElement, cancelled: () => boolean) {
  const appearance = getTerminalAppearance()
  const [instance] = await Promise.all([
    loadGhostty(),
    document.fonts?.load(`${appearance.fontSize}px ${appearance.fontFamily}`).catch(() => { /* Use monospace fallback. */ })
  ])
  if (cancelled()) return
  const term = new Terminal({
    theme: appearance.theme, fontFamily: appearance.fontFamily, fontSize: appearance.fontSize,
    cursorBlink: true, scrollback: SCROLLBACK, ghostty: instance
  })
  const surface = document.createElement('div')
  surface.className = 'ghostty-surface'
  const addon = new FitAddon()
  const dispose = () => { try { term.dispose() } finally { surface.remove() } }
  let opened = false
  // Ghostty calls focus() in open() and again on a timer. Focus only when
  // Shumora selects this pane; don't let a background pane grab the keyboard.
  term.focus = () => { if (opened) surface.focus() }
  // Enter is CR in a PTY; preserve line boundaries in both paste paths.
  const paste = term.paste.bind(term)
  term.paste = data => paste(data.replace(/\r?\n/g, '\r'))
  host.appendChild(surface)
  try {
    term.loadAddon(addon)
    term.open(surface)
    opened = true
  } catch (error) {
    dispose()
    throw error
  }
  return {
    terminal: term,
    dispose,
    fit: () => {
      // fit() drops calls during its cooldown; the pane owns resize scheduling.
      const size = addon.proposeDimensions()
      if (!size) return
      const { cols, rows } = size
      if (cols === term.cols && rows === term.rows) return
      const readingHistory = term.getViewportY() > 0
      const previousLength = readingHistory ? term.getScrollbackLength() : 0
      term.resize(cols, rows)
      if (readingHistory) term.scrollLines(previousLength - term.getScrollbackLength())
    },
    write: (data: string) => {
      // Ghostty measures scrollback from the bottom and jumps there on write.
      const offset = term.getViewportY()
      const previousLength = offset > 0 ? term.getScrollbackLength() : 0
      const top = previousLength - offset
      const line = (row: number) => term.buffer.normal.getLine(row)?.translateToString(true)
      const anchor = previousLength >= SCROLLBACK ? line(top) : undefined
      const next = anchor ? line(top + 1) : undefined
      term.write(data)
      if (offset <= 0) return
      let restoredTop = top
      if (anchor && (line(top) !== anchor || line(top + 1) !== next)) {
        // The history length can't reveal evictions at the cap. Look nearby
        // for the old top two lines without scanning on every streamed write.
        for (let row = top - 1; row >= Math.max(0, top - 64); row--) {
          if (line(row) === anchor && line(row + 1) === next) { restoredTop = row; break }
        }
      }
      term.scrollLines(restoredTop - term.getScrollbackLength())
    },
    handleKey: (handler: (event: KeyboardEvent) => boolean) => term.attachCustomKeyEventHandler(event => !handler(event))
  }
}
