import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { GhosttyTerminal } from 'ghostty-web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGhosttyInstance } from '../src/renderer/src/ghostty-instance'

const require = createRequire(import.meta.url)
const body = Uint8Array.from(readFileSync(require.resolve('ghostty-web/ghostty-vt.wasm'))).buffer
const textAt = (terminal: GhosttyTerminal, row: number) => {
  terminal.update()
  return (terminal.getLine(row) ?? []).map(cell => cell.codepoint ? String.fromCodePoint(cell.codepoint) : ' ').join('').trimEnd()
}

afterEach(() => vi.unstubAllGlobals())

describe('Ghostty terminal isolation', () => {
  it('retries a failed asset load and shares only compiled code across terminal sessions', async () => {
    const fetchWasm = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(body))
    vi.stubGlobal('window', { location: { href: 'http://localhost/' } })
    vi.stubGlobal('fetch', fetchWasm)

    await expect(createGhosttyInstance()).rejects.toThrow('503')
    const [first, another] = await Promise.all([createGhosttyInstance(), createGhosttyInstance()])
    const old = first.createTerminal(80, 24, { scrollbackLimit: 5000 })
    const live = another.createTerminal(80, 24, { scrollbackLimit: 5000 })
    try {
      old.write('Synthetic first session\r\n')
      live.write('Independent live session')
      expect(textAt(old, 0)).toBe('Synthetic first session')
      expect(textAt(live, 0)).toBe('Independent live session')
    } finally {
      old.free()
    }

    const reopened = (await createGhosttyInstance()).createTerminal(80, 24, { scrollbackLimit: 5000 })
    try {
      expect(Array.from({ length: 24 }, (_, row) => textAt(reopened, row))).toEqual(Array(24).fill(''))
      expect(reopened.getScrollbackLength()).toBe(0)
      reopened.write('New session')
      expect(textAt(reopened, 0)).toBe('New session')
      expect(textAt(live, 0)).toBe('Independent live session')
      expect(fetchWasm).toHaveBeenCalledTimes(2)
    } finally {
      reopened.free()
      live.free()
    }
  })
})
