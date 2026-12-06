import { FitAddon, Ghostty, Terminal } from 'ghostty-web'
import wasmUrl from 'ghostty-web/ghostty-vt.wasm?url'
import { getTerminalAppearance } from './theme'

export type PaneTerminal = Terminal
export type ScrollbackSnapshot = { text: string; truncated: boolean; alternate: boolean }
const SCROLLBACK = 5000
const MAX_SNAPSHOT_LENGTH = 1_000_000
const SCROLLBACK_SAMPLE_SIZE = 256

function captureScrollback(term: PaneTerminal, truncated: boolean): ScrollbackSnapshot {
  const alternate = term.buffer.active.type === 'alternate'
  const wasm = term.wasmTerm
  if (!wasm) return { text: '', truncated, alternate }
  const historyLength = alternate ? 0 : wasm.getScrollbackLength()
  const rows: string[] = []
  let length = 0
  for (let row = term.rows - 1; row >= -historyLength; row--) {
    const cells = row < 0 ? wasm.getScrollbackLine(historyLength + row) : wasm.getLine(row)
    if (!cells) continue

    let text = ''
    let previousEnd = 0
    for (let column = 0; column < cells.length; column++) {
      const { codepoint, grapheme_len, width } = cells[column]
      if (!codepoint) continue
      let chars: string
      if (grapheme_len) {
        chars = row < 0 ? wasm.getScrollbackGraphemeString(historyLength + row, column) : wasm.getGraphemeString(row, column)
      } else {
        chars = codepoint <= 0x10ffff ? String.fromCodePoint(codepoint) : '\ufffd'
      }
      chars = chars.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
      if (!chars) continue
      text += ' '.repeat(Math.max(0, column - previousEnd)) + chars
      previousEnd = column + Math.max(1, width)
    }
    text = text.replace(/ +$/, '')
    if (!rows.length && !text) continue
    length += text.length + (rows.length ? 1 : 0)
    if (length > MAX_SNAPSHOT_LENGTH) {
      truncated = true
      break
    }
    rows.push(text)
  }
  return { text: rows.reverse().join('\n'), truncated, alternate }
}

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
  let scrollbackTruncated = false
  const line = (row: number) => term.buffer.normal.getLine(row)?.translateToString(true)
  function writeWithTruncationCheck(data: string) {
    // Ghostty's byte limit evicts whole pages and can do so below 5,000 rows.
    // Sample bulk writes before they can evict multiple pages between checks.
    let start = 0
    while (!scrollbackTruncated && start < data.length) {
      let end = Math.min(start + SCROLLBACK_SAMPLE_SIZE, data.length)
      const last = data.charCodeAt(end - 1)
      if (end < data.length && last >= 0xd800 && last <= 0xdbff) end--
      const length = term.getScrollbackLength()
      const oldest = length && term.buffer.active.type === 'normal' ? line(0) : undefined
      term.write(data.slice(start, end))
      if (oldest !== undefined && term.buffer.active.type === 'normal') {
        scrollbackTruncated = term.getScrollbackLength() < length || line(0) !== oldest
      }
      start = end
    }
    if (start < data.length) term.write(data.slice(start))
  }
  return {
    terminal: term,
    captureScrollback: (replayTruncated: boolean) => captureScrollback(term, replayTruncated || scrollbackTruncated),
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
      const anchor = offset > 0 && (scrollbackTruncated || previousLength >= SCROLLBACK) ? line(top) : undefined
      const next = anchor ? line(top + 1) : undefined
      writeWithTruncationCheck(data)
      const length = term.getScrollbackLength()
      if (offset <= 0) return
      let restoredTop = top
      if (anchor && (line(top) !== anchor || line(top + 1) !== next)) {
        // The history length can't reveal evictions at the cap. Look nearby
        // for the old top two lines without scanning on every streamed write.
        for (let row = top - 1; row >= Math.max(0, top - 64); row--) {
          if (line(row) === anchor && line(row + 1) === next) { restoredTop = row; break }
        }
      }
      term.scrollLines(restoredTop - length)
    },
    handleKey: (handler: (event: KeyboardEvent) => boolean) => term.attachCustomKeyEventHandler(event => !handler(event))
  }
}
