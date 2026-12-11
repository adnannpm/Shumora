// Run from the repository root after npm ci. This verifies the current
// unsupported behavior using the real renderer, WASM and canvas, with a mock PTY.
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'
import { readFile } from 'node:fs/promises'

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

const magenta = [239, 19, 197]
const raw = Buffer.from(Array.from({ length: 16 * 16 }, () => magenta).flat()).toString('base64')
const png = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGUlEQVR4nGN8L3yUgRTARJLqUQ2jGoaUBgCiZwHnOLx3nAAAAABJRU5ErkJggg=='
const apc = (control, data) => '\x1b_G' + control + ';' + data + '\x1b\\'

const frames = {
  png: apc('a=T,t=d,f=100,q=2,c=4,r=2', png),
  rgb: apc('a=T,t=d,f=24,s=16,v=16,q=2,c=4,r=2', raw),
}

const fixture = process.argv[2]
if (fixture === '--emit-png' || fixture === '--emit-rgb') {
  process.stdout.write('BEFORE' + (fixture === '--emit-png' ? frames.png : frames.rgb) + '-AFTER\r\n')
} else if (fixture) {
  console.error('Usage: node scripts/kitty-graphics-spike.mjs [--emit-png|--emit-rgb]')
  process.exitCode = 2
} else {
  await probeBrowser()
}

async function probeBrowser() {
  const server = await createServer({
    configFile: 'vite.tauri.config.ts',
    server: { host: '127.0.0.1', port: 0 },
  })
  let browser
  try {
    await server.listen()
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
    const page = await browser.newPage({ viewport: { width: 1360, height: 860 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(version => {
      localStorage.setItem('shumora.seenRelease', version)
      const sessions = ['Left', 'Right', 'Alternate tab'].map((name, i) => ({
        id: String(i + 1), name, cwd: '/project', agent: 'shell', status: 'running', generation: 1,
      }))
      localStorage.setItem('shumora.terminal-layout', JSON.stringify({
        groups: [{ active: '1', ids: ['1', '3'] }, { active: '2', ids: ['2'] }],
        focused: 0, orientation: 'right', tree: { orientation: 'right', ratio: 50, first: 0, second: 1 },
      }))
      const listeners = new Set()
      const seq = new Map()
      window.fixtureInput = []
      window.sendOutput = (id, data) => {
        const n = (seq.get(id) ?? 0) + 1
        seq.set(id, n)
        for (const listener of listeners) listener({ type: 'data', id, generation: 1, seq: n, data })
      }
      window.workspace = {
        list: async () => sessions,
        folder: async () => '/project',
        snapshot: async id => ({ session: sessions.find(s => s.id === id), seq: 0, output: '' }),
        onEvent: listener => { listeners.add(listener); return () => listeners.delete(listener) },
        resize: async () => {},
        input: async (id, data) => window.fixtureInput.push([id, data]),
        gitStatus: async () => ({ isRepo: false, changes: [] }),
      }
    }, version)
    await page.goto(server.resolvedUrls.local[0])
    const pane = name => page.getByRole('region', { name: name + ' terminal', exact: true })
    const write = (id, data) => page.evaluate(([id, data]) => window.sendOutput(id, data), [id, data])
    const imagePixels = terminal => terminal.locator('.ghostty-surface canvas').first().evaluate((canvas, target) => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let found = 0
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] === target[0] && pixels[i + 1] === target[1] && pixels[i + 2] === target[2]) found++
      return found
    }, magenta)
    const hasNoImage = async terminal => expect(await imagePixels(terminal)).toBe(0)
    const assertText = async (terminal, expected) => {
      await terminal.getByRole('button', { name: 'Open scrollback as text' }).click()
      const field = page.getByRole('textbox', { name: 'Scrollback text', exact: true })
      await expect(field).toHaveValue(expected)
      await page.keyboard.press('Escape')
      await expect(field).toHaveCount(0)
    }

    const left = pane('Left'), right = pane('Right')
    await expect(left.getByRole('button', { name: 'Open scrollback as text' })).toBeEnabled()
    await expect(right.getByRole('button', { name: 'Open scrollback as text' })).toBeEnabled()
    // Positive control: normal truecolour styling lights up the same pixel probe.
    await write('1', '\x1b[48;2;239;19;197m    \x1b[0m')
    await expect.poll(() => imagePixels(left)).toBeGreaterThan(0)
    await write('1', '\x1b[2J\x1b[H')
    await expect.poll(() => imagePixels(left)).toBe(0)

    await write('1', 'LEFT' + frames.png + '-AFTER')
    await write('2', 'RIGHT' + frames.rgb + '-AFTER')
    await assertText(left, 'LEFT-AFTER')
    await assertText(right, 'RIGHT-AFTER')
    await hasNoImage(left)
    await hasNoImage(right)

    await page.getByRole('tab', { name: 'Alternate tab', exact: true }).click()
    const tab = pane('Alternate tab')
    await expect(tab.getByRole('button', { name: 'Open scrollback as text' })).toBeEnabled()
    const query = apc('a=q,i=31,t=d,f=24,s=1,v=1', 'AAAA')
    const terminalImage = frames.png
    await write('3', 'TAB' + query + terminalImage.slice(0, 32))
    await write('3', terminalImage.slice(32) + '-AFTER')
    await assertText(tab, 'TAB-AFTER')
    await hasNoImage(tab)
    await hasNoImage(right)
    expect(await page.evaluate(() => window.fixtureInput)).toEqual([])
    expect(errors).toEqual([])
    console.log('PASS: direct PNG/RGB and fragmented PNG produced no image or query response; plain text remained in its own split/tab.')
  } finally {
    await browser?.close()
    await server.close()
  }
}
